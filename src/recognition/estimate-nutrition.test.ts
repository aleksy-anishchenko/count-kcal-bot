import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { closeDb } from '../db/connection.ts';
import { cacheProduct, getCachedProduct } from '../db/product-cache.ts';
import { productWithoutNutrition } from '../products/test-fixtures.ts';
import { estimateNutrition } from './estimate-nutrition.ts';

after(() => closeDb());

function answer(t: TestContext, amounts: (string | null)[]) {
  const food = amounts.map((amount) => ({ name: productWithoutNutrition.name, amount, kcal: 66.8, protein: 0 }));
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ food }) }, finish_reason: 'stop' }],
  }));
}

for (const amounts of [[], [null], ['125 г'], ['100 мл'], ['100 г и 25 г'], ['100 г', '100 г']]) {
  test('не кэшируем ответ с неверной основой или числом товаров: ' + JSON.stringify(amounts), async (t) => {
    cacheProduct(productWithoutNutrition);
    answer(t, amounts);
    assert.equal(await estimateNutrition(productWithoutNutrition), null);
    assert.deepEqual(getCachedProduct(productWithoutNutrition.barcode)?.product, productWithoutNutrition);
  });
}

test('кэшируем дробные ккал за 100 мл напитка, известный ноль сохраняем', async (t) => {
  const drink = { ...productWithoutNutrition, basisUnit: 'ml' as const, quantity: '0,5 л' };
  cacheProduct(drink);
  answer(t, ['100 мл']);
  const expected = { ...drink, kcal100: 66.8, protein100: 0, nutritionEstimated: true };
  assert.deepEqual(await estimateNutrition(drink), expected);
  assert.deepEqual(getCachedProduct(drink.barcode)?.product, expected);
});
