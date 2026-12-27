import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRecognition } from './normalize.ts';

test('клетчатку принимает с этикетки или при указании в сообщении, для простой оценки выбрасывает', () => {
  const data = { source: 'label', food: [{ name: 'яблоко', fiber: '2,5 г' }] };
  assert.equal(normalizeRecognition(data, true).food[0].fiber, 2.5);
  assert.equal(normalizeRecognition(data, false, 'яблоко 100 г').food[0].fiber, undefined);
  assert.equal(normalizeRecognition({ ...data, source: 'estimate' }, true).food[0].fiber, undefined);
  for (const text of ['яблоко, клетчатка 2,5 г', 'яблоко 2,5 г пищевых волокон', 'пищевые волокна: 2,5 г']) {
    assert.equal(normalizeRecognition(data, false, text).food[0].fiber, 2.5);
  }
  for (const fiber of [null, -1, '10 мг', '1–2', true]) {
    assert.equal(normalizeRecognition({ source: 'label', food: [{ name: 'чай', fiber }] }, true).food[0].fiber, undefined);
  }
  assert.equal(normalizeRecognition({ source: 'label', food: [{ name: 'чай', fiber: 0 }] }, true).food[0].fiber, 0);
});

test('числа строками с верной единицей и без неё', () => {
  const { food } = normalizeRecognition({ food: [{ name: 'x', kcal: '1 200 ккал', protein: '9,5', fat: '0,125 г', carbs: '2.6 g' }] });
  assert.deepEqual(food, [{ name: 'x', amount: null, kcal: 1200, protein: 9.5, fat: 0.125, carbs: 2.6 }]);
});

test('чужая единица, диапазон или неоднозначное число не становятся калориями или граммами', () => {
  for (const kcal of ['150 кДж', '100–200 ккал', '1,200', '12 34', '15 г', '12.3.4', '2 порции', Infinity]) {
    const { food } = normalizeRecognition({ food: [{ name: 'x', kcal, protein: '5 мг', fat: '2 ккал', carbs: '3–4' }] });
    assert.deepEqual(food, [{ name: 'x', amount: null, kcal: null, protein: null, fat: null, carbs: null }]);
  }
});

test('отрицательное число и не-число → null', () => {
  const { food } = normalizeRecognition({ food: [{ name: 'x', kcal: -5, protein: 'abc', fat: true, carbs: {} }] });
  assert.deepEqual(food, [{ name: 'x', amount: null, kcal: null, protein: null, fat: null, carbs: null }]);
});

test('сохраняем точность до вывода пользователю', () => {
  const { food } = normalizeRecognition({ food: [{ name: 'x', kcal: 99.6, protein: 1.26, fat: 0.04, carbs: 2 }] });
  assert.deepEqual(food, [{ name: 'x', amount: null, kcal: 99.6, protein: 1.26, fat: 0.04, carbs: 2 }]);
});

test('amount числом превращается в строку', () => {
  const { food } = normalizeRecognition({ food: [{ name: 'x', amount: 200 }] });
  assert.equal(food[0].amount, '200');
});

test('один продукт объектом вместо массива', () => {
  const { food } = normalizeRecognition({ food: { name: 'банан', kcal: 90 } });
  assert.equal(food.length, 1);
  assert.equal(food[0].name, 'банан');
});

test('{} и {"food": null} — это «еды нет», а не ошибка', () => {
  assert.deepEqual(normalizeRecognition({}), { food: [], source: 'text', barcode: null });
  assert.deepEqual(normalizeRecognition({ food: null }), { food: [], source: 'text', barcode: null });
});

test('source: для текста всегда «text», для фото — «label» или «estimate»', () => {
  assert.equal(normalizeRecognition({ food: [], source: 'label' }).source, 'text');
  assert.equal(normalizeRecognition({ food: [], source: 'label' }, true).source, 'label');
  assert.equal(normalizeRecognition({ food: [], source: 'estimate' }, true).source, 'estimate');
  assert.equal(normalizeRecognition({ food: [] }, true).source, 'estimate');
  assert.equal(normalizeRecognition({ food: [], source: 'что-то' }, true).source, 'estimate');
});

test('barcode: только с фото и только с верной контрольной цифрой', () => {
  assert.equal(normalizeRecognition({ food: [], barcode: '4 810268 031793' }, true).barcode, '4810268031793');
  assert.equal(normalizeRecognition({ food: [], barcode: 4810268031793 }, true).barcode, '4810268031793');
  assert.equal(normalizeRecognition({ food: [], barcode: '4810268031794' }, true).barcode, null);
  assert.equal(normalizeRecognition({ food: [], barcode: '4810268031793' }).barcode, null); // без фото
  assert.equal(normalizeRecognition({ food: [] }, true).barcode, null);
});

test('элементы без названия и мусор помечают ответ как неполный', () => {
  const { food, incomplete } = normalizeRecognition({ food: [{ kcal: 100 }, null, 'мусор', { name: '   ' }, { name: 'ок' }] });
  assert.equal(incomplete, true);
  assert.deepEqual(food.map((f) => f.name), ['ок']);
});

test('совсем не та форма — ошибка', () => {
  assert.throws(() => normalizeRecognition({ items: [] }), /неожиданной формы/);
  assert.throws(() => normalizeRecognition({ food: 'банан' }), /неожиданной формы/);
  assert.throws(() => normalizeRecognition([]), /неожиданной формы/);
  assert.throws(() => normalizeRecognition(null), /неожиданной формы/);
});
