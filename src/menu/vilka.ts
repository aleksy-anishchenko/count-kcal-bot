import { channel } from 'node:diagnostics_channel';
import { parse, type HTMLElement } from 'node-html-parser';
import { parseMeasure } from '../nutrition/portion.ts';
import { nutrientValue } from '../nutrition/values.ts';
import { USER_AGENT } from '../products/sources/user-agent.ts';
import { currentDeadline, networkSignal } from '../utils/deadline.ts';
import type { MenuCard, MenuIndex, MenuItem } from './types.ts';

const SITE = 'https://vilka-lozhka.ru';
const CATALOG = SITE + '/catalog/';
const PARALLEL = 2;

// Один лимит и на обновление каталога, и на карточки разных пользователей.
let busy = 0;
const queues = { card: new Set<() => void>(), catalog: new Set<() => void>() };
const timings = channel('menu.load');

function waitForSlot(kind: keyof typeof queues, signal?: AbortSignal): Promise<void> {
  const queue = queues[kind];
  return new Promise((resolve, reject) => {
    function resume() {
      queue.delete(resume);
      signal?.removeEventListener('abort', cancel);
      resolve();
    }
    function cancel() {
      queue.delete(resume);
      const reason: unknown = signal?.reason;
      reject(reason instanceof Error ? reason : new DOMException('Запрос отменён', 'AbortError'));
    }
    queue.add(resume);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

async function load(url: string, kind: keyof typeof queues = 'catalog'): Promise<string> {
  const queued = performance.now();
  let started: number | undefined;
  try {
    const deadline = currentDeadline();
    deadline?.throwIfAborted();
    if (busy === PARALLEL) await waitForSlot(kind, deadline);
    else busy++;
    started = performance.now();
    const signal = networkSignal(10_000);
    signal.throwIfAborted();
    const response = await fetch(url, {
      headers: { Cookie: 'vl_city=barnaul', Accept: 'text/html', 'User-Agent': USER_AGENT },
      redirect: 'error',
      signal,
    });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
      await response.body?.cancel();
      throw new Error(`Вилка Ложка: нет страницы меню (HTTP ${response.status})`);
    }
    return await response.text();
  } finally {
    const end = performance.now();
    if (started !== undefined) {
      // Свободное место в первую очередь получает пользователь, ожидающий обед.
      const next = queues.card.values().next().value ?? queues.catalog.values().next().value;
      if (next) next();
      else busy--;
    }
    timings.publish({ kind, queueMs: (started ?? end) - queued, requestMs: started === undefined ? null : end - started });
  }
}

function text(root: HTMLElement, selector: string): string {
  return root.querySelector(selector)?.text.replace(/\s+/g, ' ').trim() ?? '';
}

function page(html: string, canonical: string): HTMLElement {
  const root = parse(html);
  if (text(root, '[data-vl-city-open] span') !== 'Барнаул'
    || root.querySelector('link[rel="canonical"]')?.getAttribute('href') !== canonical) {
    throw new Error('Вилка Ложка: неверный город или адрес страницы');
  }
  return root;
}

// Принимаем только прямую ссылку на раздел или блюдо, без параметров кафе и недели.
function menuUrl(href: string | undefined, kind: 'section' | 'dish'): string {
  const path = href?.startsWith(SITE) ? href.slice(SITE.length) : href;
  const pattern = kind === 'dish' ? /^\/catalog\/detail\/[\w-]+\/$/ : /^\/catalog\/(?!detail\/)[\w-]+\/$/;
  if (!path || !pattern.test(path)) throw new Error('Вилка Ложка: неверная ссылка меню');
  return SITE + path;
}

export function parseCatalog(html: string): string[] {
  const root = page(html, CATALOG);
  const cards = root.querySelectorAll('.menu__wrap .menu__card');
  if (!cards.length) throw new Error('Вилка Ложка: нет разделов');
  const urls = cards.map(card => menuUrl(card.querySelector('.menu__link a')?.getAttribute('href'), 'section'));
  return [...new Set(urls)];
}

function date(raw: string): string {
  const [day, month, year] = raw.split('.');
  const iso = `20${year}-${month}-${day}`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== iso) {
    throw new Error('Вилка Ложка: неверная дата');
  }
  return iso;
}

function pagination(root: HTMLElement, section: string, current: string): string[] {
  const nav = root.querySelector('.pagination');
  if (!nav && current === section) return [];
  let active: string | undefined;
  const urls = nav?.querySelectorAll('a').map(link => {
    const url = new URL(link.getAttribute('href') ?? '', section);
    const number = /^\?PAGEN_[1-9]\d*=([1-9]\d*)$/.exec(url.search)?.[1];
    if (!number || url.href !== section + url.search) throw new Error('Вилка Ложка: неверная ссылка страницы');
    const normalized = number === '1' ? section : url.href;
    if (link.getAttribute('aria-current') === 'page') active = normalized;
    return normalized;
  });
  if (!urls || active !== current) throw new Error('Вилка Ложка: неверный номер страницы');
  return urls;
}

export function parseSection(html: string, url: string): MenuIndex & { pages: string[] } {
  const section = url.split('?')[0];
  const root = page(html, section);
  const category = text(root, '.catalog__title h1');
  if (!category || !/^(Выбор кафе|Все кафе города)$/.test(text(root, '.catalog__cafe__head p'))) {
    throw new Error('Вилка Ложка: нужен раздел для всех кафе');
  }
  const week = /^(\d{2}\.\d{2}\.\d{2})\s*[-–—]\s*(\d{2}\.\d{2}\.\d{2})$/.exec(text(root, '.catalog__week__head data'));
  if (!week) throw new Error('Вилка Ложка: нет периода меню');
  const from = date(week[1]);
  const to = date(week[2]);
  if (Date.parse(to) - Date.parse(from) !== 6 * 86_400_000) throw new Error('Вилка Ложка: неверная неделя');

  // Тот же класс menu__link есть в рекомендациях и в навигации.
  const blocks = root.querySelectorAll('.catalog__inner .catalog__inner__block');
  if (!blocks.length) throw new Error('Вилка Ложка: нет блюд в разделе');
  const items = blocks.map(block => {
    const name = text(block, 'h3');
    if (!name) throw new Error('Вилка Ложка: нет названия блюда');
    const href = block.querySelector('.menu__link a')?.getAttribute('href');
    return { name, url: menuUrl(href, 'dish'), category };
  });
  return { items, from, to, pages: pagination(root, section, url) };
}

export async function fetchIndex(): Promise<MenuIndex> {
  const urls = parseCatalog(await load(CATALOG));
  const items = new Map<string, MenuItem>();
  let from = '', to = '';
  // На следующих страницах могут появляться ссылки, которых ещё не было на первой.
  let loaded = 0;
  while (loaded < urls.length) {
    if (urls.length > 100) throw new Error('Вилка Ложка: слишком много страниц меню');
    const batch = urls.slice(loaded, loaded + PARALLEL);
    const pages = await Promise.all(batch.map(async url => parseSection(await load(url), url)));
    for (const page of pages) {
      if (from && (from !== page.from || to !== page.to)) throw new Error('Вилка Ложка: разные недели меню');
      from = page.from;
      to = page.to;
      for (const item of page.items) if (!items.has(item.url)) items.set(item.url, item);
      for (const url of page.pages) if (!urls.includes(url)) urls.push(url);
    }
    loaded += batch.length;
  }
  return { items: [...items.values()], from, to };
}

export function parseCard(html: string, item: MenuItem): MenuCard {
  const root = page(html, item.url);
  const dish = root.querySelector('.dish');
  if (!dish || text(dish, 'h1') !== item.name) throw new Error('Вилка Ложка: другое блюдо');
  const nutrition = dish.querySelector('.dish__nutritional');
  const basis = nutrition && /^Пищевая ценность на 100\s*(гр?|мл)\.?(?: продукта)?$/i.exec(text(nutrition, 'p'));
  if (!nutrition || !basis) throw new Error('Вилка Ложка: нет пищевой ценности на 100 г или мл');
  const unit = basis[1].toLowerCase() === 'мл' ? 'ml' : 'g';
  const weight = text(dish, '.dish__info span');
  // «150/50 г» в меню может обозначать блюдо с соусом. Не считаем это дробью.
  const amount = weight.includes('/') ? null : parseMeasure(weight);
  const values = new Map<string, number | null>();
  for (const block of nutrition.querySelectorAll('.dish__nutritional__block')) {
    const label = text(block, 'p').toLowerCase();
    if (values.has(label)) throw new Error('Вилка Ложка: повтор показателя');
    values.set(label, nutrientValue(text(block, 'h3'), label === 'ккал' ? 'kcal' : 'g'));
  }
  const kcal = values.get('ккал');
  if (kcal == null) throw new Error('Вилка Ложка: нет калорийности');
  return {
    name: item.name, url: item.url, portion: amount?.unit === unit ? amount.value : null, unit,
    kcal, protein: values.get('белки') ?? null, fat: values.get('жиры') ?? null, carbs: values.get('углеводы') ?? null,
  };
}

export async function fetchCard(item: MenuItem): Promise<MenuCard> {
  if (menuUrl(item.url, 'dish') !== item.url) throw new Error('Вилка Ложка: нужен полный адрес блюда');
  return parseCard(await load(item.url, 'card'), item);
}
