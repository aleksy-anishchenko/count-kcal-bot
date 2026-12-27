// API Роскачества (rskrf.ru/about/dev). Условие — активная ссылка на портал рядом с их данными.
// КБЖУ лежит текстом в карточке, и не у всех товаров, — достаём регулярками.
// Защита от ботов: первый запрос отвечает 302 с cookie (живёт 30 мин), с ним — 200.

import { parseMeasure, type Quantity } from '../../nutrition/portion.ts';
import { scale } from '../../nutrition/scale.ts';
import { nutrientValue } from '../../nutrition/values.ts';
import { networkSignal } from '../../utils/deadline.ts';
import { toTrimmedString } from '../../utils/text.ts';
import type { Product } from '../product.ts';
import { USER_AGENT } from './user-agent.ts';

const API_URL = 'https://rskrf.ru/rest/1/search/barcode?barcode=';

let protectionCookie: string | null = null;

async function fetchWithCookie(url: string): Promise<Response> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await fetch(url, {
      redirect: 'manual', // сам fetch пошёл бы по редиректу без cookie — и так по кругу
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
        ...(protectionCookie ? { Cookie: protectionCookie } : {}),
      },
      signal: networkSignal(10_000),
    });
    if (res.status !== 302) return res;
    const setCookie = res.headers.get('set-cookie');
    if (!setCookie) break;
    protectionCookie = setCookie.split(';')[0]; // «__hash_=…» без атрибутов
  }
  throw new Error('Роскачество: не удалось пройти cookie-защиту');
}

/** null — товара нет; сетевые ошибки и прочие HTTP-статусы пробрасывает. */
export async function lookupRoskachestvo(barcode: string): Promise<Product | null> {
  const res = await fetchWithCookie(`${API_URL}${encodeURIComponent(barcode)}`);
  if (!res.ok) throw new Error(`Роскачество HTTP ${res.status}`);
  return parseRoskachestvoCard(barcode, await res.json());
}

type InfoRow = { name?: unknown; info?: unknown };

/** null — товара нет: {"response":{}}. */
export function parseRoskachestvoCard(barcode: string, data: unknown): Product | null {
  const response = (data as { response?: unknown } | null)?.response;
  if (!response || typeof response !== 'object') return null;
  const card = response as { title?: unknown; product_link?: unknown; product_info?: unknown };

  const name = typeof card.title === 'string' ? card.title.replace(/\s+/g, ' ').trim() : '';
  if (!name) return null;

  const rows = Array.isArray(card.product_info)
    ? card.product_info.filter((row): row is InfoRow => row !== null && typeof row === 'object')
    : [];
  const findInfo = (label: RegExp): string | null => {
    const row = rows.find((r) => typeof r.name === 'string' && label.test(r.name));
    return toTrimmedString(row?.info);
  };
  // Основа и числа должны принадлежать одной строке карточки. Склеивание
  // всех полей могло дать калории за порцию и БЖУ за 100 г.
  let nutrition: Nutrition | null = null;
  for (const row of rows) {
    if (typeof row.info !== 'string') continue;
    const label = toTrimmedString(row.name);
    nutrition = parseNutritionText(label ? label + ': ' + row.info : row.info);
    if (nutrition) break;
  }

  return {
    barcode,
    name,
    quantity: findInfo(/^(вес|масса)/i),
    composition: findInfo(/^состав$/i),
    ...(nutrition && { basisUnit: nutrition.basisUnit }),
    kcal100: nutrition?.kcal ?? null,
    protein100: nutrition?.protein ?? null,
    fat100: nutrition?.fat ?? null,
    carbs100: nutrition?.carbs ?? null,
    ...(nutrition?.fiber != null && { fiber100: nutrition.fiber }),
    nutritionEstimated: false,
    origin: 'rskrf',
    link: typeof card.product_link === 'string' ? card.product_link : null,
  };
}

type Nutrition = {
  basisUnit: Quantity['unit'];
  kcal: number;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
  fiber?: number;
};

// «На 100 г», «в порции 250 г», «пищевая ценность (средние значения) 100 г».
// Не берём произвольный вес из текста: это могут быть граммы белка или масса упаковки.
const BASIS = /(?<!\p{L})(?:на|в|порци[яию]|ценность|калорийность)(?:\s*\([^)]*\))?\s*[:–—(-]?\s*(\d+(?:[.,]\d{1,3})?\s*(?:грамм(?:ов|а)?|гр|к?г|литр(?:а|ов)?|м?л|k?g|m?l))(?!\p{L})/giu;

function nutritionBasis(text: string): Quantity | null {
  // Если осталась ещё одна основа («на порцию», «в 1 упаковке 500 г»),
  // относить калории или БЖУ к найденным 100 г нельзя.
  const rest = text.replace(BASIS, '');
  if (/(?<!\p{L})(?:порци|упаковк|пачк|банк[аеиу]|бутылк|штук|шт\.?(?!\p{L}))/iu.test(rest)) return null;
  let basis: Quantity | null = null;
  for (const match of text.matchAll(BASIS)) {
    const amount = parseMeasure(match[1]);
    if (!amount || (basis && (amount.unit !== basis.unit || amount.value !== basis.value))) return null;
    basis = amount;
  }
  return basis;
}

function macro(text: string, label: RegExp): number | null {
  const match = label.exec(text);
  if (!match) return null;
  // Проверка конца поля защищает от «мг» и от чтения одной части дроби.
  const rest = text.slice(match.index + match[0].length);
  if (label.test(rest)) return null;
  const value = /^\s*[-–—:]?\s*(\d+(?:[.,]\d+)?)(?![.,]\d)(?:\s*(?:грамм(?:ов|а)?|гр|г|g))?(?=\s*(?:[.,;()/]|бел|жир|углевод|клетчатк|пищев|калори|энергет|$))/i.exec(rest);
  return nutrientValue(value?.[1], 'g');
}

/** Нормализуем одну явно заданную порцию до 100 г или 100 мл без округления. */
export function parseNutritionText(text: string): Nutrition | null {
  const basis = nutritionBasis(text);
  if (!basis || /\d\s*(?:[–—-]|до)\s*\d/i.test(text)) return null;
  const protein = macro(text, /(?<!\p{L})бел(?:ок|к(?:и|а|ов))(?!\p{L})/iu);
  const fat = macro(text, /(?<!\p{L})жир(?:ы|а|ов)?(?!\p{L})/iu);
  const carbs = macro(text, /(?<!\p{L})углевод(?:ы|а|ов)?(?!\p{L})/iu);
  const fiber = macro(text, /(?<!\p{L})(?:клетчатк[аиу]|пищев(?:ые\s+волокна|ых\s+волокон))(?!\p{L})/iu);
  // «630 кДж/150 ккал» и «354 ккал/1480 кДж» — берём число перед «ккал».
  const mentions = text.match(/ккал(?!\p{L})/giu);
  let kcal: number | null;
  if (mentions) {
    if (mentions.length !== 1) return null;
    const energy = /(?<![-\d.,])(\d+(?:[., \u00a0\u202f]\d+)*)\s*ккал(?!\p{L})/iu.exec(text);
    kcal = nutrientValue(energy?.[1], 'kcal');
    if (kcal === null) return null;
  } else {
    if (protein === null || fat === null || carbs === null) return null;
    kcal = 4 * protein + 9 * fat + 4 * carbs;
  }
  return {
    basisUnit: basis.unit,
    kcal: scale(kcal, 100, basis.value),
    protein: scale(protein, 100, basis.value),
    fat: scale(fat, 100, basis.value),
    carbs: scale(carbs, 100, basis.value),
    ...(fiber !== null && fiber <= basis.value && { fiber: scale(fiber, 100, basis.value) }),
  };
}
