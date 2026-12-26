import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';
import { createBot } from '../bot/create-bot.ts';
import { type ApiCall, buttonData, connectFakeTelegram, sentText } from '../bot/fake-telegram.ts';
import { closeDb, db } from '../db/connection.ts';
import { getDayFood } from '../db/entries.ts';
import { dayKey } from '../utils/days.ts';
import { readIndex, storeCard, storeIndex } from './cache.ts';
import { installStarterMenu } from './starter.ts';

const duck = 'Утиная ножка запеченная, кг';
const fries = 'Картофель фри 100 гр';
const salad = 'Салат с курицей и кунжутным соусом';
const sauce = 'Соус Томатный';
const today = () => getDayFood(1, dayKey());
let tg: ReturnType<typeof connectFakeTelegram>;

mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T12:00:00Z') });
mock.method(globalThis, 'fetch', async () => assert.fail('Все блюда есть в тестовом меню'));
beforeEach(() => {
  db.exec('DELETE FROM entries; DELETE FROM processed_actions; DELETE FROM menu_drafts; DELETE FROM menu_cache');
  installStarterMenu();
  const index = readIndex()!.index;
  for (const [name, category, portion, kcal, protein, fat, carbs] of [
    [duck, 'Горячие блюда', 100, 322.3, 16.1, 27.68, 2.2],
    [fries, 'Гарниры', 100, 200, 3, 8, 29],
    [salad, 'Салаты', 135, 90, 6.5, 3.5, 8],
    [sauce, 'Соусы и добавки', 25, 100, 1, 0, 24],
  ] as const) {
    const url = 'https://vilka-lozhka.ru/catalog/detail/test-' + index.items.length + '/';
    index.items.push({ name, category, url });
    storeCard({ name, url, portion, unit: 'g', kcal, protein, fat, carbs });
  }
  storeIndex(index);
  tg = connectFakeTelegram(createBot('test'));
});
after(() => closeDb());

test('доли пюре до и после названия попадают в дневник с точной массой', async () => {
  for (const phrase of ['½ пюре', 'пюре ¼', '1½ пюре', '1/2 пюре']) await tg.sendText('/vl ' + phrase);
  assert.deepEqual(today().map(({ kcal, details }) => [kcal, details?.kind === 'vilka' && details.amount]), [
    [210, 75], [105, 37.5], [630, 225], [210, 75],
  ]);
});

test('для весового блюда нужно указать единицы, для фри можно указать две порции', async () => {
  const question = await tg.sendText('/vl 100 ' + duck);
  assert.match(sentText(question), /[Уу]точни|вес в граммах/);
  assert.deepEqual(today(), []);
  await tg.sendText('/vl 150 г ' + duck);
  await tg.sendText('/vl 2 порции ' + fries);
  assert.deepEqual(today().map(({ name, amount, kcal }) => [name, amount, kcal]), [
    [duck, '150 г', 483.45], [fries, '2 × 100 г = 200 г', 400],
  ]);
});

test('салат и соус выбираются отдельно и сохраняются двумя строками', async () => {
  function button(calls: ApiCall[], action: string) {
    const key = buttonData(calls).find(data => data.endsWith(':' + action));
    assert.ok(key);
    return key;
  }
  const ask = await tg.sendText('/vl салат и соус');
  const pickSauce = await tg.pressButton(button(ask, '1'));
  const review = await tg.pressButton(button(pickSauce, '0'));
  assert.deepEqual(today(), []);
  await tg.pressButton(button(review, 'save'));
  assert.deepEqual(today().map(({ name, kcal }) => [name, kcal]), [[salad, 121.5], [sauce, 25]]);
});
