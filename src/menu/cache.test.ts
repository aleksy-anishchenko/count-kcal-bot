import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';
import { closeDb, db } from '../db/connection.ts';
import { getCard, readIndex, refreshIndex, storeCard, storeIndex } from './cache.ts';
import type { MenuCard, MenuIndex, MenuItem } from './types.ts';

const DAY_MS = 86_400_000;
const item: MenuItem = { name: 'Чай', url: 'https://vilka-lozhka.ru/catalog/detail/chai/', category: 'Напитки' };
const card: MenuCard = { name: item.name, url: item.url, portion: 200, unit: 'ml', kcal: 4, protein: null, fat: 0, carbs: 1 };
const index: MenuIndex = { items: [item], from: '2026-12-21', to: '2026-12-27' };
const nextIndex = { ...index, from: '2026-12-28', to: '2027-01-03' };

async function offline(): Promise<never> {
  throw new Error('Сайт недоступен');
}

mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-27T16:59:59Z') });
beforeEach(() => {
  db.exec('DELETE FROM menu_cache');
  mock.timers.setTime(Date.parse('2026-12-27T16:59:59Z'));
});
after(() => closeDb());

test('список блюд загружается один раз, даже при одновременных запросах', async t => {
  assert.equal(readIndex(), null);
  const load = t.mock.fn(async () => index);
  await Promise.all([refreshIndex(load), refreshIndex(load)]);
  await refreshIndex(load);
  assert.equal(load.mock.callCount(), 1);
  assert.deepEqual(readIndex(), { index, stale: false });
});

test('неделя заканчивается в полночь Барнаула, даже если список загружен секунду назад', async () => {
  storeIndex(nextIndex);
  assert.equal(readIndex()?.stale, true);
  storeIndex(index);
  assert.equal(readIndex()?.stale, false);
  mock.timers.tick(1000);
  assert.equal(readIndex()?.stale, true);
  await refreshIndex(async () => nextIndex);
  assert.deepEqual(readIndex(), { index: nextIndex, stale: false });
});

test('обновление через сутки сохраняет старый список при сбое сайта или ответе за другую неделю', async () => {
  storeIndex(index, Date.now() - DAY_MS + 1);
  await refreshIndex(offline);
  mock.timers.tick(1);
  assert.equal(readIndex()?.stale, true);
  await assert.rejects(refreshIndex(offline), /Сайт недоступен/);
  await assert.rejects(refreshIndex(async () => nextIndex), /другую неделю/);
  assert.deepEqual(readIndex(), { index, stale: true });
  await refreshIndex(async () => index);
  assert.deepEqual(readIndex(), { index, stale: false });
});

test('после смены недели более старый ответ не заменяет меню и не меняет дату загрузки', async () => {
  const saved = Date.now();
  storeIndex(index, saved);
  mock.timers.tick(DAY_MS);
  const older = { ...index, from: '2026-12-14', to: '2026-12-20' };
  await assert.rejects(refreshIndex(async () => older), /другую неделю/);
  assert.deepEqual(readIndex(), { index, stale: true });
  assert.equal(db.prepare("SELECT fetched_at FROM menu_cache WHERE cache_key = 'index'").get()?.fetched_at, saved);
  await refreshIndex(async () => nextIndex);
  assert.deepEqual(readIndex(), { index: nextIndex, stale: false });
});

test('две карточки с одним названием различаются по URL, одновременные запросы одной карточки объединяются', async t => {
  const other = { ...card, url: 'https://vilka-lozhka.ru/catalog/detail/chai-2/', portion: null };
  storeCard(other);
  const load = t.mock.fn(async () => card);
  const fresh = { card, stale: false };
  assert.deepEqual(await Promise.all([getCard(item, load), getCard(item, load)]), [fresh, fresh]);
  assert.equal(load.mock.callCount(), 1);
  assert.deepEqual(await getCard(item, offline), fresh);
  assert.deepEqual(await getCard({ ...item, url: other.url }, offline), { card: other, stale: false });
});

test('если по старому адресу появилось другое блюдо, данные прежней карточки не подходят', async () => {
  storeCard(card);
  await assert.rejects(getCard({ ...item, name: 'Кофе' }, offline), /Сайт недоступен/);
  assert.deepEqual(await getCard(item, offline), { card, stale: false });
});

test('через семь суток при сбое возвращается старая карточка, повторный запрос обновляет её', async () => {
  storeCard(card, Date.now() - 7 * DAY_MS + 1);
  assert.deepEqual(await getCard(item, offline), { card, stale: false });
  mock.timers.tick(1);
  assert.deepEqual(await getCard(item, offline), { card, stale: true });
  const updated = { ...card, portion: 250 };
  assert.deepEqual(await getCard(item, async () => updated), { card: updated, stale: false });
  assert.deepEqual(await getCard(item, offline), { card: updated, stale: false });
});

test('без сохранённой карточки ошибка передаётся вызывающему коду и не блокирует повтор', async () => {
  await assert.rejects(getCard(item, offline), /Сайт недоступен/);
  assert.deepEqual(await getCard(item, async () => card), { card, stale: false });
});
