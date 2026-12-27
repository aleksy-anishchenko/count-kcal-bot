import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNutritionText, parseRoskachestvoCard } from './roskachestvo.ts';

// Четыре формата текста, встреченные в реальных карточках 2026-10-21.
test('parseNutritionText: «белки - 16,0 г, жиры - 5,0 г. углеводы - 3,0 г, калорийность - 120 ккал»', () => {
  const t = 'Пищевая ценность (средние значения) 100 г продукта: белки - 16,0 г, жиры - 5,0 г. углеводы - 3,0 г, калорийность - 120 ккал, энергетическая ценность - 510 кДж.';
  assert.deepEqual(parseNutritionText(t), { basisUnit: 'g', kcal: 120, protein: 16, fat: 5, carbs: 3 });
});

test('parseNutritionText: «белок», «жир», «630 кДж/150 ккал»', () => {
  const t = 'Пищевая ценность в 100 г продукта (средние значения): белок - 13,0 г, жир - 11,0 г, углеводы 0,5 г, калорийность - 630 кДж/150 ккал';
  assert.deepEqual(parseNutritionText(t), { basisUnit: 'g', kcal: 150, protein: 13, fat: 11, carbs: 0.5 });
});

test('parseNutritionText: «354 ккал/1480 кДж», порядок полей другой, углеводов нет', () => {
  const t = 'Пищевая ценность 100 г (средние значения): жир 28,5 г, белок 24,5 г. Энергетическая ценность (калорийность) 100 г (средние значения): 354 ккал/1480 кДж';
  assert.deepEqual(parseNutritionText(t), { basisUnit: 'g', kcal: 354, protein: 24.5, fat: 28.5, carbs: null });
});

test('parseNutritionText: калорий в тексте нет — считаем из БЖУ; «жирные кислоты» не путаем с жирами', () => {
  const t = 'Пищевая ценность в 100г продукта (средние значения): белки- 7,0г; жиры- 32,0г (в том числе насыщенные жирные кислоты- 18,3); углеводы- 56,0; пищевые волокна- 2,3г';
  // 4·7 + 9·32 + 4·56 = 540
  assert.deepEqual(parseNutritionText(t), { basisUnit: 'g', kcal: 540, protein: 7, fat: 32, carbs: 56, fiber: 2.3 });
});

test('клетчатка: приводим к 100 г только явное однозначное значение из той же строки', () => {
  const parse = (fiber: string) => parseRoskachestvoCard('1', { response: {
    title: 'Хлопья', product_info: [{ name: 'На порцию 50 г', info: '100 ккал, углеводы 10 г ' + fiber }],
  } });
  assert.equal(parse('клетчатка: 2,5 г')?.fiber100, 5);
  assert.equal(parse('пищевых волокон 0 г')?.fiber100, 0);
  assert.equal(parse('пищевые волокна 2 г')?.carbs100, 20);
  for (const field of ['клетчатка 1 мг', 'клетчатка 51 г', 'клетчатка 1 г, пищевые волокна 2 г', 'клетчатка 5 %']) {
    assert.equal(parse(field)?.fiber100, undefined, field);
  }
});

test('parseNutritionText: пусто или без чисел → null', () => {
  assert.equal(parseNutritionText(''), null);
  assert.equal(parseNutritionText('Пищевая ценность соответствует маркировке.'), null);
});

// Реальный ответ на 4607003723705, сокращён до нужных полей.
const cottageCheese = {
  response: {
    id: 3848611,
    title: 'Творог с массовой долей жира 5%, «Светаево» ',
    total_rating: 4.8071,
    product_link: 'https://rskrf.ru/goods/tvorog-s-massovoy-doley-zhira-5-svetaevo-/',
    product_info: [
      { name: 'Производитель', info: 'ООО "БАЛТКОМ ЮНИ"' },
      { name: 'Год исследования', info: '2024' },
      { name: 'Дополнительная информация', info: 'Пищевая ценность (средние значения) 100 г продукта: белки - 16,0 г, жиры - 5,0 г. углеводы - 3,0 г, калорийность - 120 ккал, энергетическая ценность - 510 кДж.' },
      { name: 'Состав', info: 'Молоко, закваска.' },
      { name: 'Вес', info: '300 г' },
      { name: 'Штрихкоды', info: '4607003723705' },
    ],
  },
};

test('parseRoskachestvoCard: название, вес, состав, КБЖУ из текста, ссылка', () => {
  assert.deepEqual(parseRoskachestvoCard('4607003723705', cottageCheese), {
    barcode: '4607003723705',
    name: 'Творог с массовой долей жира 5%, «Светаево»',
    quantity: '300 г',
    composition: 'Молоко, закваска.',
    basisUnit: 'g',
    kcal100: 120, protein100: 16, fat100: 5, carbs100: 3,
    nutritionEstimated: false,
    origin: 'rskrf',
    link: 'https://rskrf.ru/goods/tvorog-s-massovoy-doley-zhira-5-svetaevo-/',
  });
});

test('parseRoskachestvoCard: карточка без пищевой ценности — только название и вес', () => {
  const yogurt = { response: { title: 'Йогурт «клубника» 3% «Талицкий»', product_link: 'https://rskrf.ru/goods/x/', product_info: [{ name: 'Вес', info: '125 г' }] } };
  const p = parseRoskachestvoCard('1', yogurt);
  assert.equal(p?.name, 'Йогурт «клубника» 3% «Талицкий»');
  assert.equal(p?.quantity, '125 г');
  assert.equal(p?.kcal100, null);
  assert.equal(p?.composition, null);
});

test('parseRoskachestvoCard: товара нет → null', () => {
  assert.equal(parseRoskachestvoCard('1', { response: {}, message: [] }), null);
  assert.equal(parseRoskachestvoCard('1', null), null);
  assert.equal(parseRoskachestvoCard('1', 'x'), null);
});

test('БЖУ без ккал проходят через разбор всей карточки', () => {
  const info = 'Пищевая ценность в 100 г продукта: белки 7, жиры 32, углеводы 56';
  const p = parseRoskachestvoCard('1', { response: { title: 'Печенье', product_info: [null, { info }] } });
  assert.equal(p?.kcal100, 540);
  assert.equal(p?.basisUnit, 'g');
});

test('энергия и БЖУ за порцию пересчитываются на 100 г или 100 мл', () => {
  assert.equal(parseNutritionText('В порции 500 г 1 200 ккал')?.kcal, 240);
  assert.deepEqual(parseNutritionText('В порции 250 г 200 ккал, белки 20 г, жиры 1 г'), {
    basisUnit: 'g', kcal: 80, protein: 8, fat: 0.4, carbs: null,
  });
  const row = { name: 'На порцию 200 мл', info: 'Энергетическая ценность 111 ккал. Углеводы 20 г' };
  const p = parseRoskachestvoCard('1', { response: { title: 'Напиток', product_info: [row] } });
  assert.equal(p?.kcal100, 55.5);
  assert.equal(p?.carbs100, 10);
  assert.equal(p?.basisUnit, 'ml');
});

test('нет основы, разные основы, неполные БЖУ или диапазон калорий → неизвестно', () => {
  for (const info of [
    '150 ккал', 'Вес упаковки 100 г, 150 ккал', 'В порции 250 г 200 ккал, на 100 г белки 7 г',
    'На 100 г белки 7, жиры 1', 'На 100 г белки 7 мг, жиры 1, углеводы 0',
    'На 100 г 150–200 ккал', 'В 100 г 150 ккал, в готовой порции 250 ккал',
    'На 100 г: белки 5 г, жиры 2 г, углеводы 3 г. В упаковке 250 г — 250 ккал.',
    'На 100 мл белки 0, углеводы 10 г, 120 ккал на всю бутылку',
    'В 100 г -200 ккал', 'В 100 г белки 5, жиры 2, углеводы 3, 250 ккал на порцию',
    'На 100 г белки 1, жиры 2, углеводы 3, 1,200 ккал',
  ]) assert.equal(parseNutritionText(info), null, info);
});

test('нули БЖУ известны, дроби до пересчёта не округляются', () => {
  assert.deepEqual(parseNutritionText('На 100 г белки 0,1, жиры 0, углеводы 0'), {
    basisUnit: 'g', kcal: 0.4, protein: 0.1, fat: 0, carbs: 0,
  });
});

test('не склеиваем основу одной строки карточки и калории из другой', () => {
  const rows = [{ info: 'На 100 г продукта белки 11 г' }, { info: 'В упаковке 580 ккал' }];
  const p = parseRoskachestvoCard('1', { response: { title: 'Сыр', product_info: rows } });
  assert.equal(p?.kcal100, null);
});

test('разные единицы массы и объёма приводятся к граммам и миллилитрам до сравнения', () => {
  for (const text of [
    'На 100 мл белки 2, жиры 1, углеводы 10. В 1 л 570 ккал',
    'На 100 г белки 7, жиры 5, углеводы 12. В 0,5 кг 540 ккал',
    'На 100 г белки 7, жиры 5, углеводы 12. В 0,1 л 54 ккал',
    'На 100 мл белки 2, жиры 1, углеводы 10. На 2 литра 1140 ккал',
  ]) assert.equal(parseNutritionText(text), null, text);
  assert.equal(parseNutritionText('В 0,5 кг 540 ккал')?.kcal, 108);
  assert.equal(parseNutritionText('На 100 мл белки 2, жиры 1, углеводы 10. В 0,1 л 57 ккал')?.kcal, 57);
});

test('БЖУ на 100 г и калории за пачку в одной строке не имеют общей основы', () => {
  for (const info of [
    'На 100 г белки 7, жиры 5, углеводы 12. В 1 упаковке 500 г 540 ккал',
    'На 100 г белки 7, жиры 5, углеводы 12. В одной пачке 540 ккал',
    'На 100 мл белки 7, жиры 5. В 1 бутылке 250 мл 140 ккал',
    'На 100 г 108 ккал. В 1 упаковке 500 г белки 35, жиры 25',
  ]) {
    assert.equal(parseNutritionText(info), null, info);
    const product = parseRoskachestvoCard('1', { response: { title: 'Хлопья', product_info: [{ info }] } });
    assert.equal(product?.kcal100, null);
    assert.equal(product?.protein100, null);
  }
});
