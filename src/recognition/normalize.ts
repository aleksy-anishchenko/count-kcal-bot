// Формату от модели не доверяем: число может прийти строкой, поле — пропасть, элемент — оказаться мусором.

import { nutrientValue } from '../nutrition/values.ts';
import { normalizeBarcode } from '../products/barcode.ts';
import { toTrimmedString } from '../utils/text.ts';
import type { FoodItem, NutritionSource, Recognition } from './types.ts';

// Без явного упоминания количества волокон в тексте принимаем их только с этикетки.
const FIBER_AMOUNT = /(?:клетчатк[аиу]|пищев(?:ые\s+волокна|ых\s+волокон)|fib(?:er|re))\s*[:–—-]?\s*\d|\d\s*(?:г(?:рамм(?:ов|а)?|р)?|g)\s*(?:клетчатки|пищевых\s+волокон|fib(?:er|re))/iu;

/** Бросает ошибку, если форма совсем не та. source и barcode от модели имеют смысл только с фото. */
export function normalizeRecognition(raw: unknown, hasImage = false, text = ''): Recognition & { incomplete?: true } {
  const unexpectedShape = () => new Error('DeepSeek вернул JSON неожиданной формы');
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw unexpectedShape();
  const response = raw as Record<string, unknown>;

  let rawItems: unknown[];
  if (Array.isArray(response.food)) {
    rawItems = response.food;
  } else if (response.food === null || Object.keys(response).length === 0) {
    // Так модель иногда отвечает на сообщение без еды («сходил в зал») — это не ошибка.
    rawItems = [];
  } else if (typeof response.food === 'object') {
    // Иногда один продукт приходит объектом, а не массивом.
    rawItems = [response.food];
  } else {
    throw unexpectedShape();
  }

  const canReadFiber = (hasImage && response.source === 'label') || FIBER_AMOUNT.test(text);
  const food: FoodItem[] = [];
  for (const rawItem of rawItems) {
    if (rawItem === null || typeof rawItem !== 'object') continue;
    const fields = rawItem as Record<string, unknown>;
    const name = toTrimmedString(fields.name);
    if (!name) continue;
    const fiber = canReadFiber ? nutrientValue(fields.fiber, 'g') : null;
    food.push({
      name,
      amount: typeof fields.amount === 'number' ? String(fields.amount) : toTrimmedString(fields.amount),
      kcal: nutrientValue(fields.kcal, 'kcal'),
      protein: nutrientValue(fields.protein, 'g'),
      fat: nutrientValue(fields.fat, 'g'),
      carbs: nutrientValue(fields.carbs, 'g'),
      ...(fiber !== null && { fiber }),
    });
  }

  // Незнакомое значение — оценка «на глаз»: честнее, чем «по этикетке».
  const source: NutritionSource = !hasImage ? 'text' : response.source === 'label' ? 'label' : 'estimate';

  // Контрольная цифра обязательна: одна ошибка в чтении — и это был бы чужой товар.
  const rawBarcode = typeof response.barcode === 'string' ? response.barcode
    : typeof response.barcode === 'number' ? String(response.barcode) : null;
  const barcode = hasImage && rawBarcode ? normalizeBarcode(rawBarcode) : null;

  // Отсутствие названия не позволяет объяснить, какую позицию мы пропустили.
  return { food, source, barcode, ...(food.length < rawItems.length && { incomplete: true }) };
}
