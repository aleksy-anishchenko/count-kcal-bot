// Порядок шагов для фото, дешёвые и точные первыми: декодер штрихкода → базы товаров → нейросеть.
// Фото альбома — одна запись.

import { readBarcode } from '../products/barcode.ts';
import { findProduct } from '../products/find-product.ts';
import { calculateProduct, productPortion } from '../products/portion.ts';
import { hasNutrition, type Product, type ProductWithNutrition } from '../products/product.ts';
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
  readBarcode: (bytes: Uint8Array) => Promise<string | null>;
  findProduct: (barcode: string) => Promise<Product | null>;
  recognizeFood: (input: RecognitionInput) => Promise<Recognition>;
  estimateNutrition: (product: Product) => Promise<ProductWithNutrition | null>;
};

const realSteps: PhotoSteps = { readBarcode, findProduct, recognizeFood, estimateNutrition };

/** AiError пробрасывает: на неё отвечает bot/error-handler.ts. */
export async function recognizePhoto({ images, caption }: PhotoInput, steps: PhotoSteps = realSteps): Promise<PhotoRecognition> {
  // Одинаковый код на разных ракурсах — одна упаковка. Разные товары нельзя сводить к первому.
  let barcode: string | null = null;
  for (const image of images) {
    const code = await steps.readBarcode(image.bytes);
    if (!code) continue;
    if (barcode && barcode !== code) return { status: 'multiple-products' };
    barcode = code;
  }

  if (barcode) {
    const product = await steps.findProduct(barcode);
    if (product) return recognizeProduct(product, caption, steps);
  }

  const recognition = await steps.recognizeFood({ text: caption, images });
  // Модель иногда читает цифры лучше декодера. Не заменяем несколько блюд одним товаром.
  if (recognition.food.length <= 1 && recognition.barcode && recognition.barcode !== barcode) {
    if (barcode && images.length > 1) return { status: 'multiple-products' };
    const product = await steps.findProduct(recognition.barcode);
    if (product) return recognizeProduct(product, caption, steps);
  }
  if (recognition.food.some((item) => item.kcal !== null)) {
    return { status: 'recognized', recognition, product: null };
  }
  const unknown = barcode ?? recognition.barcode;
  return unknown ? { status: 'unknown-barcode', barcode: unknown } : { status: 'nothing-recognized' };
}

async function recognizeProduct(
  product: Product,
  caption: string | undefined,
  steps: PhotoSteps,
): Promise<PhotoRecognition> {
  const portion = productPortion(product, caption);
  if (!portion) return { status: 'portion-unclear', product };

  // При неизвестной основе оценку запрашиваем в единицах съеденной порции.
  const withNutrition = hasNutrition(product) ? product
    : await steps.estimateNutrition({ ...product, basisUnit: product.basisUnit ?? portion.quantity.unit });
  if (!withNutrition) return { status: 'product-not-estimated', product };
  const exact = withNutrition.basisUnit === product.basisUnit ? portion : productPortion(withNutrition, caption);
  if (!exact) return { status: 'portion-unclear', product: withNutrition };
  return { status: 'recognized', recognition: calculateProduct(withNutrition, exact), product: withNutrition };
}
