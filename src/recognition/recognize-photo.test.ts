import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Product, ProductWithNutrition } from '../products/product.ts';
import { productWithoutNutrition, yogurt } from '../products/test-fixtures.ts';
import { AiError, type RecognitionInput } from './recognize-food.ts';
import { recognizePhoto, type PhotoSteps } from './recognize-photo.ts';
import type { FoodItem, Recognition } from './types.ts';

mock.method(console, 'log', () => {});

/** Заглушка декодера узнаёт картинку по первому байту. */
const image = (n: number) => ({ bytes: new Uint8Array([n]), mime: 'image/jpeg' as const });
const photo = (caption?: string) => ({ images: [image(0)], caption });

const food = (kcal: number | null): FoodItem[] =>
  [{ name: 'еда', amount: '100 г', kcal, protein: 1, fat: 1, carbs: 1 }];

const estimated = (product: Product): ProductWithNutrition =>
  ({ ...product, kcal100: 80, protein100: 3, fat100: 3, carbs100: 10, nutritionEstimated: true });

/** Заглушки шагов; заодно запоминают, с чем их вызывали. */
function fakeSteps({ barcodes = [], products = {}, aiAnswers = [], canEstimate = true }: {
  barcodes?: (string | null)[];
  products?: Record<string, Product>;
  aiAnswers?: Recognition[];
  canEstimate?: boolean;
}) {
  const aiCalls: RecognitionInput[] = [];
  const lookups: string[] = [];
  const estimates: string[] = [];
  const steps: PhotoSteps = {
    readBarcode: async (bytes) => barcodes[bytes[0]] ?? null,
    findProduct: async (code) => {
      lookups.push(code);
      return products[code] ?? null;
    },
    recognizeFood: async (input) => {
      aiCalls.push(input);
      const answer = aiAnswers.shift();
      if (!answer) throw new Error('нейросеть вызвана больше раз, чем ожидал тест');
      return answer;
    },
    estimateNutrition: async (product) => {
      estimates.push(product.barcode);
      return canEstimate ? estimated(product) : null;
    },
  };
  return { steps, aiCalls, lookups, estimates };
}

test('штрихкод прочитан, товар с калориями: считаем по базе, нейросеть не нужна', async () => {
  const { steps, aiCalls } = fakeSteps({ barcodes: [yogurt.barcode], products: { [yogurt.barcode]: yogurt } });
  const result = await recognizePhoto(photo(), steps);

  // assert.ok сужает тип: дальше result точно 'recognized'.
  assert.ok(result.status === 'recognized');
  assert.equal(result.product, yogurt);
  assert.equal(result.recognition.source, 'barcode');
  assert.equal(result.recognition.food[0].amount, 'вся упаковка, 250 г');
  assert.equal(aiCalls.length, 0);
});

test('половина известной упаковки считается без нейросети и без округления', async () => {
  const { steps, aiCalls } = fakeSteps({ barcodes: [yogurt.barcode], products: { [yogurt.barcode]: yogurt } });
  const result = await recognizePhoto(photo('съел половину'), steps);
  assert.ok(result.status === 'recognized');
  assert.equal(result.recognition.source, 'barcode');
  assert.equal(result.recognition.food[0].kcal, 83.5);
  assert.equal(result.recognition.food[0].amount, '125 г');
  assert.equal(aiCalls.length, 0);
});

test('товар без калорий: нейросеть оценивает их на 100 г, порцию считаем арифметикой, source «name»', async () => {
  const { steps, aiCalls, estimates } = fakeSteps({
    barcodes: [productWithoutNutrition.barcode],
    products: { [productWithoutNutrition.barcode]: productWithoutNutrition },
  });
  const result = await recognizePhoto(photo(), steps);

  assert.ok(result.status === 'recognized');
  assert.equal(result.recognition.source, 'name');
  assert.equal(result.recognition.food[0].amount, 'вся упаковка, 125 г');
  assert.equal(result.recognition.food[0].kcal, 100); // 80 ккал на 100 г × 125 г
  assert.equal(result.product?.nutritionEstimated, true);
  assert.deepEqual(estimates, [productWithoutNutrition.barcode]);
  assert.equal(aiCalls.length, 0); // оценка — отдельный шаг, recognizeFood не нужен
});

test('товар без калорий и половина упаковки — только запрос оценки на 100 г', async () => {
  const { steps, aiCalls, estimates } = fakeSteps({
    barcodes: [productWithoutNutrition.barcode],
    products: { [productWithoutNutrition.barcode]: productWithoutNutrition },
  });
  const result = await recognizePhoto(photo('половину'), steps);
  assert.ok(result.status === 'recognized');
  assert.equal(result.recognition.source, 'name');
  assert.equal(result.recognition.food[0].kcal, 50);
  assert.deepEqual(estimates, [productWithoutNutrition.barcode]);
  assert.equal(aiCalls.length, 0);
});

test('штрихкода нет: фото и подпись уходят в нейросеть, базы не спрашиваются', async () => {
  const { steps, aiCalls, lookups } = fakeSteps({ aiAnswers: [{ food: food(250), source: 'estimate', barcode: null }] });
  const result = await recognizePhoto(photo('это 300 г'), steps);

  assert.ok(result.status === 'recognized');
  assert.equal(result.product, null);
  assert.equal(result.recognition.source, 'estimate');
  assert.equal(aiCalls[0].text, 'это 300 г');
  assert.equal(aiCalls[0].images?.length, 1);
  assert.deepEqual(lookups, []);
});

test('альбом: декодер смотрит каждое фото, товар нашёлся на втором', async () => {
  const { steps, aiCalls, lookups } = fakeSteps({
    barcodes: [null, yogurt.barcode],
    products: { [yogurt.barcode]: yogurt },
  });
  const result = await recognizePhoto({ images: [image(0), image(1)], caption: undefined }, steps);

  assert.ok(result.status === 'recognized');
  assert.equal(result.product, yogurt);
  assert.deepEqual(lookups, [yogurt.barcode]);
  assert.equal(aiCalls.length, 0);
});

test('альбом без штрихкодов: все фото уходят в нейросеть одним запросом', async () => {
  const { steps, aiCalls } = fakeSteps({ aiAnswers: [{ food: food(500), source: 'estimate', barcode: null }] });
  const result = await recognizePhoto({ images: [image(0), image(1), image(2)], caption: 'обед' }, steps);

  assert.ok(result.status === 'recognized');
  assert.equal(aiCalls.length, 1);
  assert.equal(aiCalls[0].images?.length, 3);
});

test('декодер не прочитал, а модель разглядела цифры: товар из базы точнее оценки по фото', async () => {
  const { steps, aiCalls, lookups } = fakeSteps({
    products: { [yogurt.barcode]: yogurt },
    aiAnswers: [{ food: food(999), source: 'label', barcode: yogurt.barcode }],
  });
  const result = await recognizePhoto(photo(), steps);

  assert.ok(result.status === 'recognized');
  assert.equal(result.product, yogurt);
  assert.equal(result.recognition.source, 'barcode');
  assert.equal(result.recognition.food[0].kcal, 167); // 66.8 ккал × 250 г, а не 999 от модели
  assert.equal(aiCalls.length, 1);
  assert.deepEqual(lookups, [yogurt.barcode]);
});

test('этикетка для тех же 125 г важнее новой или сохранённой оценки по названию', async () => {
  for (const product of [productWithoutNutrition, estimated(productWithoutNutrition)]) {
    const label: Recognition = {
      food: [{ name: product.name, amount: '125 г', kcal: 100, protein: 5, fat: 4, carbs: 11 }],
      barcode: product.barcode, source: 'label',
    };
    const { steps, estimates } = fakeSteps({ products: { [product.barcode]: product }, aiAnswers: [label] });
    const result = await recognizePhoto(photo('125 г'), steps);
    assert.deepEqual(result, { status: 'recognized', recognition: label, product });
    assert.deepEqual(estimates, []);
  }
});

test('этикетка с другой массой или единицей без точной карточки требует уточнения', async () => {
  const product = productWithoutNutrition;
  for (const amount of ['100 г', '125 мл', null]) {
    const { steps, estimates } = fakeSteps({
      products: { [product.barcode]: product },
      aiAnswers: [{ source: 'label', barcode: product.barcode, food: [{ ...food(100)[0], amount }] }],
    });
    assert.deepEqual(await recognizePhoto(photo('125 г'), steps), { status: 'portion-unclear', product });
    assert.deepEqual(estimates, []);
  }
});

test('модель прочитала другой штрихкод, чем декодер: ищем и его', async () => {
  const { steps, lookups } = fakeSteps({
    barcodes: ['4607003723705'],
    products: { [yogurt.barcode]: yogurt },
    aiAnswers: [{ food: food(null), source: 'estimate', barcode: yogurt.barcode }],
  });
  const result = await recognizePhoto(photo(), steps);

  assert.ok(result.status === 'recognized');
  assert.equal(result.product, yogurt);
  assert.deepEqual(lookups, ['4607003723705', yogurt.barcode]);
});

test('штрихкод прочитан, товара нет в базах, калорий нет: «unknown-barcode»', async () => {
  const { steps } = fakeSteps({
    barcodes: ['4607003723705'],
    aiAnswers: [{ food: food(null), source: 'estimate', barcode: null }],
  });
  assert.deepEqual(await recognizePhoto(photo(), steps), { status: 'unknown-barcode', barcode: '4607003723705' });
});

test('модель прочитала тот же штрихкод, что и декодер: базы второй раз не спрашиваем', async () => {
  const { steps, lookups } = fakeSteps({
    barcodes: ['4607003723705'],
    aiAnswers: [{ food: food(null), source: 'estimate', barcode: '4607003723705' }],
  });
  assert.deepEqual(await recognizePhoto(photo(), steps), { status: 'unknown-barcode', barcode: '4607003723705' });
  assert.deepEqual(lookups, ['4607003723705']);
});

test('ни штрихкода, ни еды: «nothing-recognized»', async () => {
  const { steps } = fakeSteps({ aiAnswers: [{ food: [], source: 'estimate', barcode: null }] });
  assert.deepEqual(await recognizePhoto(photo(), steps), { status: 'nothing-recognized' });
});

test('товар без калорий нашёл декодер, нейросеть не оценила: «product-not-estimated»', async () => {
  const { steps } = fakeSteps({
    barcodes: [productWithoutNutrition.barcode],
    products: { [productWithoutNutrition.barcode]: productWithoutNutrition },
    canEstimate: false,
  });
  assert.deepEqual(await recognizePhoto(photo(), steps), { status: 'product-not-estimated', product: productWithoutNutrition });
});

test('товар без калорий нашёлся по цифрам от модели и не оценён: «product-not-estimated», а не «товара нет»', async () => {
  const { steps } = fakeSteps({
    products: { [productWithoutNutrition.barcode]: productWithoutNutrition },
    aiAnswers: [{ food: [], source: 'estimate', barcode: productWithoutNutrition.barcode }],
    canEstimate: false,
  });
  assert.deepEqual(await recognizePhoto(photo(), steps), { status: 'product-not-estimated', product: productWithoutNutrition });
});

test('неясная подпись — уточнение до запроса оценки', async () => {
  for (const product of [yogurt, productWithoutNutrition]) {
    const { steps, aiCalls, estimates } = fakeSteps({ barcodes: [product.barcode], products: { [product.barcode]: product } });
    assert.deepEqual(await recognizePhoto(photo('пару ложек'), steps), { status: 'portion-unclear', product });
    assert.equal(estimates.length, 0);
    assert.equal(aiCalls.length, 0);
  }
});

test('ошибка нейросети не глотается: на неё отвечает error-handler', async () => {
  const { steps } = fakeSteps({});
  steps.recognizeFood = async () => {
    throw new AiError('DeepSeek HTTP 500');
  };
  await assert.rejects(recognizePhoto(photo(), steps), AiError);
});

test('разные ракурсы одного штрихкода — одна проверка товара и одна порция', async () => {
  const { steps, lookups } = fakeSteps({
    barcodes: [yogurt.barcode, yogurt.barcode],
    products: { [yogurt.barcode]: yogurt },
  });
  const result = await recognizePhoto({ images: [image(0), image(1)], caption: undefined }, steps);
  assert.ok(result.status === 'recognized');
  assert.equal(result.recognition.food.length, 1);
  assert.equal(result.recognition.food[0].kcal, 167);
  assert.deepEqual(lookups, [yogurt.barcode]);
});

test('альбом с разными штрихкодами — спрашиваем, не теряя второй товар', async () => {
  const { steps, lookups } = fakeSteps({
    barcodes: [yogurt.barcode, productWithoutNutrition.barcode],
    products: { [yogurt.barcode]: yogurt },
  });
  const result = await recognizePhoto({ images: [image(0), image(1)], caption: undefined }, steps);
  assert.deepEqual(result, { status: 'multiple-products' });
  assert.deepEqual(lookups, []);
});

test('один штрихкод от модели не подменяет уже распознанные блюда', async () => {
  const items = [...food(300), ...food(120)];
  const { steps, lookups } = fakeSteps({
    products: { [yogurt.barcode]: yogurt },
    aiAnswers: [{ food: items, source: 'estimate', barcode: yogurt.barcode }],
  });
  const result = await recognizePhoto(photo(), steps);
  assert.ok(result.status === 'recognized');
  assert.deepEqual(result.recognition.food, items);
  assert.equal(result.product, null);
  assert.deepEqual(lookups, []);
});

test('неизвестный вес без подписи требует уточнения, с граммами — считаем', async () => {
  const product = { ...yogurt, quantity: null };
  const { steps } = fakeSteps({ barcodes: [yogurt.barcode], products: { [yogurt.barcode]: product } });
  assert.deepEqual(await recognizePhoto(photo(), steps), { status: 'portion-unclear', product });
  const result = await recognizePhoto(photo('2 по 125 г'), steps);
  assert.ok(result.status === 'recognized');
  assert.equal(result.recognition.food[0].kcal, 167);
});

test('напиток без КБЖУ — оценка запрашивается в тех же единицах, что и объём', async () => {
  const drink = { ...productWithoutNutrition, quantity: '250 мл' };
  const { steps } = fakeSteps({ barcodes: [drink.barcode], products: { [drink.barcode]: drink } });
  steps.estimateNutrition = async product => {
    assert.equal(product.basisUnit, 'ml');
    return estimated(product);
  };
  const result = await recognizePhoto(photo('половину'), steps);
  assert.ok(result.status === 'recognized');
  assert.equal(result.recognition.food[0].amount, '125 мл');
  assert.equal(result.recognition.food[0].kcal, 100);
});
