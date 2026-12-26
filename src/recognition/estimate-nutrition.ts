// Товар без калорий в базе: нейросеть оценивает их на 100 г или 100 мл один раз, оценка ложится в кэш,
// и следующие сканы считаются арифметикой.

import { getCachedProduct, saveNutritionEstimate } from '../db/product-cache.ts';
import { parseMeasure } from '../nutrition/portion.ts';
import type { Product, ProductWithNutrition } from '../products/product.ts';
import { buildEstimatePrompt } from '../products/product-prompt.ts';
import { recognizeFood } from './recognize-food.ts';
import type { Image, Recognition } from './types.ts';

/** При первом сканировании проверяем этикетку и запрашиваем запасную оценку одним вызовом. */
export async function estimateNutrition(
  product: Product, images?: Image[], read = recognizeFood,
): Promise<ProductWithNutrition | Recognition | null> {
  const cached = getCachedProduct(product.barcode);
  const answer = await read({ text: buildEstimatePrompt(product, !!images?.length), images });
  const { food } = answer;
  // Фото относится к этой записи. Не сохраняем его числа как общие для всех сканов.
  if (images?.length && (answer.source === 'label' || food.length > 1 || (answer.barcode && answer.barcode !== product.barcode))) {
    return answer;
  }
  if (food.length !== 1) return null;
  const [item] = food;
  const basis = parseMeasure(item.amount);
  if (item.kcal === null || basis?.value !== 100 || basis.unit !== (product.basisUnit ?? 'g')) return null;

  const estimated: ProductWithNutrition = {
    ...product,
    basisUnit: basis.unit,
    kcal100: item.kcal,
    protein100: item.protein,
    fat100: item.fat,
    carbs100: item.carbs,
    nutritionEstimated: true,
  };
  if (cached) saveNutritionEstimate(estimated, cached.fetchedAt);
  return estimated;
}
