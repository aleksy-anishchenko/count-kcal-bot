// Порядок шагов для фото, дешёвые и точные первыми: декодер штрихкода → базы товаров → нейросеть.
// Фото альбома — одна запись.

import { parseMeasure } from '../nutrition/portion.ts';
import { readBarcode } from '../products/barcode.ts';
import { findProduct } from '../products/find-product.ts';
import { calculateProduct, productPortion, type ProductPortion } from '../products/portion.ts';
import { hasNutrition, type Product } from '../products/product.ts';
import { estimateNutrition } from './estimate-nutrition.ts';
import { recognizeFood, type RecognitionInput } from './recognize-food.ts';
import type { Image, Recognition } from './types.ts';

export type PhotoInput = {
  images: Image[];
  caption: string | undefined;
};

/** Записывается только 'recognized' — в нём есть хотя бы одна калория. */
export type PhotoRecognition =
  | { status: 'recognized'; recognition: Recognition; product: Product | null }
  | { status: 'multiple-products' }
  | { status: 'portion-unclear'; product: Product }
  | { status: 'product-not-estimated'; product: Product }
  | { status: 'unknown-barcode'; barcode: string }
  | { status: 'nothing-recognized' };

/** Внешние шаги приходят параметром, чтобы в тестах подставить заглушки. */
export type PhotoSteps = {
  readBarcode: typeof readBarcode;
  findProduct: (barcode: string) => Promise<Product | null>;
  recognizeFood: (input: RecognitionInput) => Promise<Recognition>;
  estimateNutrition: typeof estimateNutrition;
};

const realSteps: PhotoSteps = { readBarcode, findProduct, recognizeFood, estimateNutrition };

/** AiError пробрасывает: на неё отвечает bot/error-handler.ts. */
export async function recognizePhoto({ images, caption }: PhotoInput, steps: PhotoSteps = realSteps): Promise<PhotoRecognition> {
  // Одинаковый код на разных ракурсах — одна упаковка. Разные товары нельзя сводить к первому.
  let barcode: string | null = null;
  for (const image of images) {
    const codes = await steps.readBarcode(image.bytes);
    if (!codes) continue;
    for (const code of Array.isArray(codes) ? codes : [codes]) {
      if (barcode && barcode !== code) return { status: 'multiple-products' };
      barcode = code;
    }
  }

  if (barcode) {
    const product = await steps.findProduct(barcode);
    if (product) return recognizeProduct(product, { images, caption }, steps);
  }

  const recognition = await steps.recognizeFood({ text: caption, images });
  // Модель иногда читает цифры лучше декодера. Не заменяем несколько блюд одним товаром.
  if (recognition.food.length <= 1 && recognition.barcode && recognition.barcode !== barcode) {
    if (barcode && images.length > 1) return { status: 'multiple-products' };
    const product = await steps.findProduct(recognition.barcode);
    if (product) return recognizeProduct(product, { images, caption }, steps, recognition);
  }
  if (recognition.food.some((item) => item.kcal !== null)) {
    return { status: 'recognized', recognition, product: null };
  }
  const unknown = barcode ?? recognition.barcode;
  return unknown ? { status: 'unknown-barcode', barcode: unknown } : { status: 'nothing-recognized' };
}

function fromLabel(
  product: Product, portion: ProductPortion, answer: Recognition, requestedBasis: boolean,
): PhotoRecognition {
  if (answer.food.length > 1 || (answer.barcode && answer.barcode !== product.barcode)) return { status: 'multiple-products' };
  const [item] = answer.food;
  if (answer.source !== 'label' || !item || item.kcal === null) return { status: 'product-not-estimated', product };
  if (!answer.barcode && item.name.toLowerCase() !== product.name.toLowerCase()) return { status: 'multiple-products' };

  const amount = parseMeasure(item.amount?.replace(/^(?:вся упаковка|1 порция),\s*/i, ''));
  if (amount?.unit !== portion.quantity.unit) return { status: 'portion-unclear', product };
  if (amount.value === portion.quantity.value) {
    return { status: 'recognized', recognition: { ...answer, barcode: product.barcode }, product };
  }
  // Обычное распознавание возвращает числа за съеденное. Только в отдельном
  // запросе по коду декодера мы явно попросили этикетку в пересчёте на 100 г/мл.
  if (!requestedBasis || amount.value !== 100) return { status: 'portion-unclear', product };
  const result = calculateProduct({
    ...product, kcal100: item.kcal, protein100: item.protein, fat100: item.fat, carbs100: item.carbs,
    fiber100: item.fiber ?? null,
  }, portion);
  return { status: 'recognized', recognition: { ...result, source: 'label' }, product };
}

async function recognizeProduct(
  product: Product,
  { images, caption }: PhotoInput,
  steps: PhotoSteps,
  answer?: Recognition,
): Promise<PhotoRecognition> {
  const portion = productPortion(product, caption);
  if (!portion) return { status: 'portion-unclear', product };
  if (answer?.source === 'label' && answer.food[0]?.kcal != null) {
    const label = fromLabel(product, portion, answer, false);
    if (label.status === 'recognized' || !hasNutrition(product) || product.nutritionEstimated) return label;
  }

  // При неизвестной основе оценку запрашиваем в единицах съеденной порции.
  const withNutrition = hasNutrition(product) ? product : await steps.estimateNutrition(
    { ...product, basisUnit: product.basisUnit ?? portion.quantity.unit },
    answer ? undefined : images,
    steps.recognizeFood,
  );
  if (!withNutrition) return { status: 'product-not-estimated', product };
  if ('food' in withNutrition) return fromLabel(product, portion, withNutrition, true);
  const exact = withNutrition.basisUnit === product.basisUnit ? portion : productPortion(withNutrition, caption);
  if (!exact) return { status: 'portion-unclear', product: withNutrition };
  return { status: 'recognized', recognition: calculateProduct(withNutrition, exact), product: withNutrition };
}
