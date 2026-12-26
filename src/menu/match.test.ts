import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePortion } from '../nutrition/portion.ts';
import { matchMeal } from './match.ts';
import type { MenuItem } from './types.ts';

function item(name: string, category = 'Горячие блюда'): MenuItem {
  return { name, category, url: 'https://vilka-lozhka.ru/catalog/detail/' + encodeURIComponent(name) + '/' };
}

const pollock = item('Филе минтая «Нежное»');
const baked = item('Минтай запеченный с грибами');
const chicken = item('Филе куриное «Нежность»');
const caesar = item('Салат Цезарь с курицей домашнего копч.', 'Салаты');
const roll = item('Салат-ролл Цезарь ТА', 'Бизнес-ланчи');
const mash = item('Картофельное пюре со сливочным маслом', 'Гарниры');
const ketchup = item('Кетчуп 25г', 'Соусы и добавки');
const sauce = item('Соус Томатный', 'Соусы и добавки');
const dumplings = item('Вареники с картофелем и грибами');
const menu = [chicken, baked, pollock, roll, caesar, mash, ketchup, sauce, dumplings,
  item('Тефтели в томатном соусе'), item('Картофель фри 100 гр', 'Гарниры')];

test('разговорное описание обеда сохраняет порядок, количества и отсутствующий соус', () => {
  const parts = matchMeal('2 филе минтая, 1 салат цезарь, картошка талченная и соус чесночный', menu);
  assert.deepEqual(parts, [
    { fragment: '2 филе минтая', quantity: parsePortion('2 порции'), candidates: [pollock], confident: true },
    { fragment: '1 салат цезарь', quantity: parsePortion('1 порция'), candidates: [caesar], confident: true },
    { fragment: 'картошка талченная', quantity: parsePortion('1 порция'), candidates: [mash], confident: true },
    { fragment: 'соус чесночный', quantity: parsePortion('1 порция'), candidates: [], confident: false },
  ]);
});

test('числа до и после названия, масса на порцию и явная масса всего блюда', () => {
  for (const [phrase, portion] of [
    ['филе минтая 2', '2 порции'], ['я съела два филе минтая по 85 г', '2 по 85 г'],
    ['2 по 85 г филе минтая', '2 по 85 г'], ['филе минтая 2×85г', '2 по 85 г'],
    ['филе минтая 2 шт.', '2 шт.'], ['2 шт. филе минтая по 85 г', '2 шт. по 85 г'],
    ['филе минтая 170 гр.', '170 г'], ['0,17 кг филе минтая', '170 г'],
    ['полпорции филе минтая', '0,5 порции'], ['1/2 порции филе минтая', '0,5 порции'],
    ['половину филе минтая', '0,5 порции'], ['филе минтая 1/2', '0,5 порции'],
  ]) {
    assert.deepEqual(matchMeal(phrase, menu), [
      { fragment: phrase, quantity: parsePortion(portion), candidates: [pollock], confident: true },
    ], phrase);
  }
});

test('союз в названии, переносы, десятичные запятые, посторонние и повторные блюда', () => {
  const parts = matchMeal('Пюре + 2 вареники с картофелем и грибами и хурма;\n0,5 порции пюре', menu);
  assert.deepEqual(parts.map(p => p.candidates), [[mash], [dumplings], [], [mash]]);
  assert.deepEqual(parts[1].quantity, parsePortion('2 порции'));
  assert.equal(parts[2].fragment, 'хурма');
  assert.deepEqual(parts[3].quantity, parsePortion('0,5 порции'));
  assert.deepEqual(matchMeal('  ,\n', menu), []);
});

test('«и» внутри названия салата и между блюдами одного заказа', () => {
  const salad = item('Салат с курицей и кунжутным соусом', 'Салаты');
  const items = [...menu, salad];
  for (const adjective of ['кунжутным', 'кунжутовым']) {
    const fragment = `2 салата с курицей и ${adjective} соусом`;
    const parts = matchMeal(`пюре и ${fragment} и соус томатный`, items);
    assert.deepEqual(parts.map(p => p.candidates), [[mash], [salad], [sauce]]);
    assert.deepEqual(parts[1], { fragment, quantity: parsePortion('2 порции'), candidates: [salad], confident: true });
  }
  const separate = matchMeal('салат с курицей и соус томатный', items);
  assert.deepEqual(separate.map(p => p.candidates), [[caesar, salad], [sauce]]);
  assert.equal(separate[0].confident, false);
  for (const phrase of ['салат и соус', 'салат с курицей и соус', '2 салата и 3 соуса']) {
    const parts = matchMeal(phrase, items);
    assert.deepEqual(parts.map(p => p.fragment), phrase.split(' и '));
    assert.deepEqual(parts[1].candidates, [sauce]);
  }
});

test('синонимы и падежи, опечатка требует подтверждения', () => {
  for (const [phrase, candidate] of [
    ['картофель толчёный', mash], ['толченка', mash], ['пюрешка', mash],
    ['цезарь', caesar], ['порцию салата Цезарь с курицей', caesar], ['минтая филе', pollock],
  ] as const) {
    const [part] = matchMeal(phrase, menu);
    assert.deepEqual(part.candidates, [candidate], phrase);
    assert.equal(part.confident, true, phrase);
  }
  for (const phrase of ['цезрь', 'цзеарь', 'цезаррь', 'цезаръ']) {
    const [part] = matchMeal(phrase, menu);
    assert.deepEqual(part.candidates, [caesar], phrase);
    assert.equal(part.confident, false, phrase);
  }
});

test('короткое название не превращает ингредиент в отдельное блюдо', () => {
  const [fish, fillet, condiment, poultry] = matchMeal('минтай, филе, соус и куриное филе', menu);
  assert.deepEqual(fish.candidates, [baked, pollock]);
  assert.deepEqual(fillet.candidates, [chicken, pollock]);
  assert.deepEqual(condiment.candidates, [sauce]);
  assert.deepEqual(poultry.candidates, [chicken]);
  for (const part of [fish, fillet, condiment, poultry]) assert.equal(part.confident, false);
  for (const phrase of ['куриное филе', 'соус чесночный', 'филе минтая с сыром', 'пюре из гороха']) {
    assert.deepEqual(matchMeal(phrase, [pollock, mash, ketchup, sauce])[0].candidates, [], phrase);
  }
});

test('другой вариант известного блюда и одинаковые названия требуют выбора', () => {
  const fried = item('Филе минтая в кляре');
  const second = { ...pollock, url: pollock.url + '2/' };
  for (const [phrase, other] of [['филе минтая', fried], [pollock.name, second]] as const) {
    const [part] = matchMeal(phrase, [pollock, other]);
    assert.deepEqual(part.candidates, [pollock, other]);
    assert.equal(part.confident, false);
  }
});

test('неизвестное количество и отрицание не заменяются одной порцией', () => {
  for (const phrase of [
    '2 филе минтая 85 г', '0 г пюре', 'пюре -100 г', 'пюре 150–200 г', 'пюре 200', 'две ложки пюре',
    'не ел пюре', 'не ел пюре и салат цезарь', 'салат Цезарь без курицы',
    'вместо филе минтая', 'без соуса', 'филе минтая 1/0 г',
  ]) {
    const [part, extra] = matchMeal(phrase, menu);
    assert.equal(extra, undefined, phrase);
    assert.equal(part.quantity, null, phrase);
    assert.equal(part.confident, false, phrase);
    assert.equal(part.fragment, phrase);
  }
});

test('разные объёмы напитка и продажа на вес', () => {
  const small = item('Добрый кола без сахара 300 мл', 'Напитки');
  const large = item('Добрый кола без сахара 500 мл', 'Напитки');
  const ribs = item('Сочные ребра BBQ, кг');
  const parts = matchMeal('Добрый кола без сахара 300мл, Сочные ребра BBQ, кг', [large, small, ribs]);
  assert.deepEqual(parts.map(p => p.candidates), [[small], [ribs]]);
  assert.deepEqual(parts[0].quantity, parsePortion('300 мл'));
  assert.equal(parts[1].quantity, null);
  assert.equal(matchMeal('сочные рёбра bbq', [ribs])[0].quantity, null);
  assert.deepEqual(matchMeal('250г сочные рёбра bbq', [ribs])[0].quantity, parsePortion('250 г'));
});

test('выбор по полному названию не смешивает маркировку и количество порций', () => {
  const items = ['Сметана ферм 10г', 'Сметана ферм 30г', 'Картофель фри 100 гр',
    'Американо', 'Американо 300 мл', 'Добрый кола без сахара 500 мл', 'Морс 160',
    'Пиво Bud, бут. 0,44л', 'Наггетсы куриные 5шт.'].map(name => item(name));
  for (const dish of items) {
    for (const fragment of ['2 порции ' + dish.name, dish.name + ' две порции']) {
      assert.deepEqual(matchMeal(fragment, items), [
        { fragment, quantity: parsePortion('2 порции'), candidates: [dish], confident: true },
      ], fragment);
    }
  }
  assert.deepEqual(matchMeal('150 г Картофель фри 100 гр', items)[0].quantity, parsePortion('150 г'));
  assert.equal(matchMeal('2 ложки Сметана ферм 10г', items)[0].quantity, null);
});

test('множитель у полного названия относится к порции выбранного размера', () => {
  const fries = item('Картофель фри 100 гр');
  const items = [item('Картофель фри 200 гр'), fries, mash];
  for (const phrase of ['2 × Картофель фри 100 гр', 'Картофель фри 100 гр × 2',
    '2 x Картофель фри 100 гр', 'Картофель фри 100 гр х 2', 'Картофель фри 100гр×2',
    '2 по Картофель фри 100 гр']) {
    const [part] = matchMeal(phrase, items);
    assert.deepEqual(part.candidates, [fries], phrase);
    assert.deepEqual(part.quantity, parsePortion('2 порции'), phrase);
    assert.ok(part.confident, phrase);
  }
  assert.deepEqual(matchMeal('2 × 150 г пюре', items)[0].quantity, parsePortion('2 по 150 г'));
  for (const phrase of ['2 × Картофель фри 100 гр × 3', '2 г × Картофель фри 100 гр',
    'Картофель фри 100 гр × 2 кг', 'Картофель фри 100 гр ×', 'Картофель фри 100 гр × 0']) {
    assert.equal(matchMeal(phrase, items)[0].quantity, null, phrase);
  }
});

test('«кг» из названия не подставляется к числу даже в сокращённом названии', () => {
  const duck = item('Утиная ножка запеченная, кг');
  assert.equal(matchMeal('100 Утиная ножка запеченная кг', [duck])[0].quantity, null);
  for (const name of [duck.name, 'Утиная ножка запечённая,кг', 'Утиная ножка, кг', 'Утиная ножка']) {
    for (const prefix of ['', '100 ', '2 порции ', '1/2 ', '100 мл ']) {
      const [part] = matchMeal(prefix + name, [duck]);
      assert.equal(part.quantity, null, prefix + name);
      assert.equal(part.confident, false);
    }
    for (const phrase of ['150 г ' + name, name + ' 0,15 кг', '150г ' + name]) {
      assert.deepEqual(matchMeal(phrase, [duck])[0].quantity, parsePortion('150 г'), phrase);
    }
  }
});

test('доли до и после названия отличаются от пропущенного или непонятного количества', () => {
  for (const [phrase, expected] of [['½ пюре', '0,5'], ['1½ пюре', '1,5'], ['пюре¼', '0,25'],
    ['пюре, ¾', '0,75'], ['2¼ порции пюре', '2,25']]) {
    const [part] = matchMeal(phrase, menu);
    assert.deepEqual(part.quantity, parsePortion(expected + ' порции'), phrase);
    assert.deepEqual(part.candidates, [mash]);
  }
  for (const phrase of ['½½ пюре', '1/ пюре', 'пюре ⅟', 'пюре 1/0', 'пюре ½ ¼']) {
    assert.equal(matchMeal(phrase, menu)[0].quantity, null, phrase);
  }
});

test('количество через запятую относится к последнему блюду, два веса не суммируются', () => {
  const parts = matchMeal('цезарь и пюре, 200 г', menu);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts[1].quantity, parsePortion('200 г'));
  assert.deepEqual(parts[1].candidates, [mash]);
  assert.equal(matchMeal('пюре 150 г, 200 г', menu)[0].quantity, null);
});
