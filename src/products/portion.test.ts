import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateProduct, productPortion, recognitionFromProduct } from './portion.ts';
import { parseOpenFoodFactsProduct } from './sources/open-food-facts.ts';
import { yogurt } from './test-fixtures.ts';

test('клетчатка Open Food Facts считается по массе порции, без влияния на углеводы и калории', () => {
  const parse = (fiber: unknown) => parseOpenFoodFactsProduct('1', { status: 1, product: {
    product_name: 'Хлопья', quantity: '250 г', nutrition_data_per: '100g',
    nutriments: { 'energy-kcal_100g': 300, carbohydrates_100g: 40, fiber_100g: fiber },
  } });
  const product = parse('5,2 г');
  assert.ok(product && product.kcal100 !== null);
  const item = recognitionFromProduct({ ...product, kcal100: product.kcal100 }, 'половина упаковки')?.food[0];
  assert.deepEqual([item?.fiber, item?.carbs, item?.kcal], [6.5, 50, 375]);
  assert.equal(parse(0)?.fiber100, 0);
  for (const invalid of [-1, null, undefined, '200 мг', 101]) assert.equal(parse(invalid)?.fiber100, undefined);
});

test('масса из подписи, точная энергия и БЖУ для хранения', () => {
  const portion = productPortion(yogurt, 'съел 150 г');
  assert.ok(portion);
  const result = calculateProduct(yogurt, portion);
  assert.deepEqual(result.food, [{ name: yogurt.name, amount: '150 г', kcal: 100.2, protein: 12, fat: 3, carbs: 6.3 }]);
  assert.equal(result.source, 'barcode');
  assert.equal(result.barcode, yogurt.barcode);
});

test('половина и две порции из одной подписи', () => {
  assert.equal(recognitionFromProduct(yogurt, 'съел половину упаковки 250 г')?.food[0].kcal, 84);
  assert.equal(recognitionFromProduct(yogurt, 'съел 2 по 125 г')?.food[0].kcal, 167);
});

test('без подписи — вся известная упаковка, включая форматы с единицами на латинице', () => {
  assert.deepEqual(recognitionFromProduct(yogurt)?.food[0],
    { name: yogurt.name, amount: 'вся упаковка, 250 г', kcal: 167, protein: 20, fat: 5, carbs: 10.5 });
  assert.equal(productPortion({ ...yogurt, quantity: '400 g e' })?.quantity.value, 400);
  assert.equal(productPortion({ ...yogurt, quantity: '930 г, 900 мл' })?.quantity.value, 930);
  assert.equal(productPortion({ ...yogurt, quantity: '100 г, 200 г' }), null);
});

test('несколько штук в упаковке — различаем вес одной штуки и всей пачки', () => {
  const pack = { ...yogurt, quantity: '4×125 г' };
  assert.equal(productPortion(pack)?.quantity.value, 500);
  assert.equal(productPortion(pack, '2 шт')?.quantity.value, 250);
  assert.equal(productPortion(pack, '2 порции'), null);
  assert.equal(productPortion(pack, '2 упаковки')?.quantity.value, 1000);
  assert.equal(productPortion(pack, 'четверть пачки')?.quantity.value, 125);
  assert.equal(productPortion(yogurt, '2 шт'), null);
});

test('порция хлопьев из Open Food Facts не равна пачке или штуке внутри набора', () => {
  const cereal = parseOpenFoodFactsProduct(yogurt.barcode, { status: 1, product: {
    product_name: 'Хлопья', quantity: '500 г', serving_size: '50 г',
    nutrition_data_per: '100g', nutriments: { 'energy-kcal_100g': 350 },
  } });
  assert.ok(cereal);
  assert.equal(productPortion(cereal, '2 порции')?.quantity.value, 100);
  assert.equal(productPortion(cereal, '2 упаковки')?.quantity.value, 1000);
  assert.equal(productPortion(cereal, '½ пачки')?.quantity.value, 250);
  assert.equal(productPortion(cereal, '1½ порции')?.quantity.value, 75);
  assert.equal(productPortion(cereal, '2 штуки'), null);
  const pack = { ...cereal, quantity: '4 × 125 г' };
  assert.equal(productPortion(pack, '2 порции')?.quantity.value, 100);
  assert.equal(productPortion(pack, '2 штуки')?.quantity.value, 250);
  assert.equal(productPortion(pack, '2 упаковки')?.quantity.value, 1000);
  assert.equal(productPortion({ ...cereal, quantity: null }, '2 порции')?.quantity.value, 100);
  for (const servingSize of [undefined, 'ложка', '50 мл', '45—50 г']) {
    assert.equal(productPortion({ ...cereal, servingSize }, '2 порции'), null);
  }
});

test('без веса или при неясной подписи не подставляем стандартные 100 г или всю пачку', () => {
  const unknown = { ...yogurt, quantity: null, protein100: null };
  assert.equal(recognitionFromProduct(unknown), null);
  assert.equal(recognitionFromProduct(unknown, 'половина'), null);
  assert.equal(recognitionFromProduct(yogurt, 'пару ложек'), null);
  assert.equal(recognitionFromProduct(unknown, '100 г')?.food[0].protein, null);
});

test('мл учитываем отдельно от граммов. При неизвестной основе показываем приближение', () => {
  const drink = { ...yogurt, quantity: '330 мл' };
  assert.match(productPortion(drink)?.amount ?? '', /330 мл.*≈ 330 г/);
  const exact = { ...drink, basisUnit: 'ml' as const };
  assert.equal(productPortion(exact)?.amount, 'вся упаковка, 330 мл');
  assert.equal(productPortion(exact, 'выпил половину')?.amount, '165 мл');
  assert.equal(productPortion(exact, '200 г'), null);
  assert.equal(productPortion({ ...yogurt, basisUnit: 'g' }, '200 мл'), null);
  assert.equal(productPortion(yogurt, '250 мл'), null);
});

test('пометка об оценке по названию сохраняется', () => {
  assert.equal(recognitionFromProduct({ ...yogurt, nutritionEstimated: true })?.source, 'name');
});
