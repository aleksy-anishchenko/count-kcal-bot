import { parseMeasure, parsePortion, portionAmount, type Quantity } from '../nutrition/portion.ts';
import { scale } from '../nutrition/scale.ts';
import type { Recognition } from '../recognition/types.ts';
import type { Product, ProductWithNutrition } from './product.ts';

/** В базе бывают «400 g e», «4×125 г», «930 г, 900 мл». */
function packageSize(product: Product) {
  const text = product.quantity?.trim().replace(/\s*[℮e]$/i, '') ?? '';
  const measures = text.split(/(?<=[а-яa-z]),\s*/i).map(parsePortion);
  let size = measures[0];
  if (measures.length > 1) {
    const [a, b] = measures;
    if (measures.length !== 2 || a?.kind !== 'amount' || b?.kind !== 'amount' || a.amount.unit === b.amount.unit) {
      return null;
    }
    size = a.amount.unit === (product.basisUnit ?? 'g') ? a : b;
  }
  if (!size || size.kind === 'servings') return null;
  return { whole: portionAmount(size), piece: size.kind === 'each' ? size.each : undefined };
}

export type ProductPortion = { quantity: Quantity; amount: string };

/** Подпись имеет приоритет. Непонятная подпись не означает «съел всё». */
export function productPortion(product: Product, caption?: string | null): ProductPortion | null {
  const pack = packageSize(product);
  const text = caption?.trim();
  const portion = text ? parsePortion(text) : null;
  // Производитель может указать «4 × 125 г», а одной порцией считать 50 г.
  const size = portion?.kind === 'servings' && portion.unit === 'serving'
    ? parseMeasure(product.servingSize) : pack?.whole;
  const quantity = portion ? portionAmount(portion, size, pack?.piece) : text ? null : pack?.whole;
  if (!quantity) return null;

  // Не смешиваем известные единицы. Если база напитка не указана, явно отмечаем приближение.
  if (product.basisUnit && quantity.unit !== product.basisUnit) return null;
  if (!product.basisUnit && pack?.whole && quantity.unit !== pack.whole.unit) return null;
  const value = Number(quantity.value.toFixed(6)).toString().replace('.', ',');
  const unit = quantity.unit === 'g' ? 'г' : 'мл';
  const note = quantity.unit === 'ml' && !product.basisUnit ? ` (≈ ${value} г)` : '';
  return { quantity, amount: `${text ? '' : 'вся упаковка, '}${value} ${unit}${note}` };
}

/** Сохраняем точные числа до суммирования всего дня. */
export function calculateProduct(product: ProductWithNutrition, { quantity, amount }: ProductPortion): Recognition {
  const { value } = quantity;
  return {
    food: [{
      name: product.name,
      amount,
      kcal: scale(product.kcal100, value),
      protein: scale(product.protein100, value),
      fat: scale(product.fat100, value),
      carbs: scale(product.carbs100, value),
      ...(product.fiber100 != null && { fiber: scale(product.fiber100, value) }),
    }],
    source: product.nutritionEstimated ? 'name' : 'barcode',
    barcode: product.barcode,
  };
}

/** Совместимость с прямыми вызовами для одной порции с округлёнными ккал. */
export function recognitionFromProduct(product: ProductWithNutrition, caption?: string | null): Recognition | null {
  const portion = productPortion(product, caption);
  if (!portion) return null;
  const result = calculateProduct(product, portion);
  const item = result.food[0];
  if (item.kcal !== null) item.kcal = Math.round(item.kcal);
  return result;
}
