import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Product } from '../products/product.ts';
import { yogurt } from '../products/test-fixtures.ts';
import { closeDb } from './connection.ts';
import { cacheProduct, getCachedProduct, saveNutritionEstimate } from './product-cache.ts';

after(() => closeDb());

test('клетчатка: кэш различает неизвестно и 0, обновление оценки не подменяет значение источника', () => {
  const product = { ...yogurt, barcode: '6', kcal100: null, fiber100: 2.3 };
  cacheProduct(product);
  saveNutritionEstimate({ ...product, kcal100: 80, fiber100: 5, nutritionEstimated: true });
  assert.equal(getCachedProduct('6')?.product.fiber100, 2.3);
  cacheProduct({ ...product, fiber100: 0 });
  assert.equal(getCachedProduct('6')?.product.fiber100, 0);
  cacheProduct({ ...product, fiber100: null });
  assert.equal(getCachedProduct('6')?.product.fiber100, undefined);
});

test('кэш сохраняет единицу измерения и защищает данные производителя от запоздалой оценки', () => {
  const drink = { ...yogurt, barcode: '3', basisUnit: 'ml' as const, quantity: '250 мл' };
  cacheProduct(drink);
  saveNutritionEstimate({ ...drink, kcal100: 100, nutritionEstimated: true });
  assert.deepEqual(getCachedProduct('3')?.product, drink);
});

test('запоздалый ответ не заменяет новую карточку, массу порции и время загрузки', () => {
  const recent = { ...yogurt, barcode: '4', servingSize: '50 г', kcal100: 122 };
  const fetchedAt = new Date('2026-10-22T12:00:01Z');
  cacheProduct(recent, fetchedAt);
  cacheProduct({ ...recent, servingSize: '25 г', kcal100: 55 }, new Date('2026-10-22T12:00:00Z'));
  assert.deepEqual(getCachedProduct('4'), { product: recent, fetchedAt });
});

test('оценка относится к конкретной версии карточки, единицам и размеру порции', () => {
  const product = { ...yogurt, barcode: '5', servingSize: '50 г', kcal100: null, basisUnit: 'g' as const };
  const fetchedAt = new Date('2026-10-22T12:00:01Z');
  cacheProduct(product, fetchedAt);
  const estimate = { ...product, kcal100: 100, nutritionEstimated: true };
  saveNutritionEstimate(estimate, new Date('2026-10-22T12:00:00Z'));
  saveNutritionEstimate({ ...estimate, basisUnit: 'ml' }, fetchedAt);
  saveNutritionEstimate({ ...estimate, servingSize: '25 г' }, fetchedAt);
  assert.deepEqual(getCachedProduct('5'), { product, fetchedAt });
});

test('кэш товаров: нет → null, после cacheProduct есть, повтор обновляет', () => {
  const product: Product = {
    barcode: '4810268031793', name: 'Йогурт', quantity: '250 г', composition: null,
    kcal100: 66.8, protein100: 8, fat100: null, carbs100: 4.2, nutritionEstimated: false, origin: 'off', link: null,
  };
  assert.equal(getCachedProduct(product.barcode), null);
  cacheProduct(product, new Date('2026-10-01T00:00:00Z'));
  // Строки node:sqlite — без прототипа, а строгое deepEqual сравнивает и его; spread убирает разницу.
  const cached = getCachedProduct(product.barcode);
  assert.deepEqual({ ...cached?.product }, product);
  assert.equal(cached?.fetchedAt.toISOString(), '2026-10-01T00:00:00.000Z');
  cacheProduct({ ...product, name: 'Йогурт 2' });
  assert.equal(getCachedProduct(product.barcode)?.product.name, 'Йогурт 2');
});

test('кэш товаров: товар без калорий, потом оценка нейросети — флаг и числа, дата скачивания та же', () => {
  const productWithoutNutrition: Product = {
    barcode: '1', name: 'Йогурт', quantity: '250 г', composition: null,
    kcal100: null, protein100: null, fat100: null, carbs100: null, nutritionEstimated: false,
    origin: 'rskrf', link: 'https://rskrf.ru/goods/x/',
  };
  cacheProduct(productWithoutNutrition, new Date('2026-10-01T00:00:00Z'));
  assert.deepEqual({ ...getCachedProduct('1')?.product }, productWithoutNutrition);

  saveNutritionEstimate({ ...productWithoutNutrition, kcal100: 80, protein100: 3, fat100: 3, carbs100: 10, nutritionEstimated: true });
  const cached = getCachedProduct('1');
  assert.equal(cached?.product.kcal100, 80);
  assert.equal(cached?.product.nutritionEstimated, true);
  assert.equal(cached?.fetchedAt.toISOString(), '2026-10-01T00:00:00.000Z');
});
