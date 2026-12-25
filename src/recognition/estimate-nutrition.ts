// Товар без калорий в базе: нейросеть оценивает их на 100 г или 100 мл один раз, оценка ложится в кэш,
// и следующие сканы считаются арифметикой.

import { saveNutritionEstimate } from '../db/product-cache.ts';
import { parseMeasure } from '../nutrition/portion.ts';
import type { Product, ProductWithNutrition } from '../products/product.ts';
import { buildEstimatePrompt } from '../products/product-prompt.ts';
import { recognizeFood } from './recognize-food.ts';

/** null — нейросеть не смогла оценить. */
export async function estimateNutrition(product: Product): Promise<ProductWithNutrition | null> {
  const { food } = await recognizeFood({ text: buildEstimatePrompt(product) });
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
  saveNutritionEstimate(estimated);
  return estimated;
}
