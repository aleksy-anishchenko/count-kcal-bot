import { cacheProduct, getCachedProduct } from '../db/product-cache.ts';
import { hasNutrition, type Product } from './product.ts';
import { lookupOpenFoodFacts } from './sources/open-food-facts.ts';
import { lookupRoskachestvo } from './sources/roskachestvo.ts';

type ProductDatabase = { name: string; lookup: (barcode: string) => Promise<Product | null> };

// Порядок — приоритет: у Open Food Facts числа полями, у Роскачества — текстом.
const PRODUCT_DATABASES: ProductDatabase[] = [
  { name: 'Open Food Facts', lookup: lookupOpenFoodFacts },
  { name: 'Роскачество', lookup: lookupRoskachestvo },
];

// Состав и КБЖУ меняются, в базах исправляют ошибки.
const CACHE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

/** `now` передают только тесты. */
export async function findProduct(barcode: string, now: Date = new Date()): Promise<Product | null> {
  const cached = getCachedProduct(barcode);
  if (cached && now.getTime() - cached.fetchedAt.getTime() < CACHE_TTL_MS) return cached.product;

  const { product, unavailable } = await lookupDatabases(barcode);
  // Пока ждали ответ, другой запрос мог уже обновить карточку.
  const current = getCachedProduct(barcode);
  if (current && current.fetchedAt >= now) return current.product;
  if (!product) return current?.product ?? null;
  // Пустая карточка при сбое другого источника временна. Не отодвигаем повтор на 90 дней.
  if (unavailable && !hasNutrition(product)) {
    return current && hasNutrition(current.product) ? current.product : product;
  }
  cacheProduct(product, now);
  return product;
}

// Товар с калориями важнее «только названия», поэтому на названии не останавливаемся.
async function lookupDatabases(barcode: string) {
  let unavailable = false;
  let productWithoutNutrition: Product | null = null;
  for (const database of PRODUCT_DATABASES) {
    let product: Product | null;
    try {
      product = await database.lookup(barcode);
    } catch (err) {
      unavailable = true;
      console.warn(`${database.name} недоступен:`, err instanceof Error ? err.name : 'ошибка запроса');
      continue;
    }
    if (!product) continue;
    if (hasNutrition(product)) return { product, unavailable };
    productWithoutNutrition ??= product;
  }
  return { product: productWithoutNutrition, unavailable };
}
