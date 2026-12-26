import { after, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeDb } from '../db/connection.ts';
import { cacheProduct, getCachedProduct } from '../db/product-cache.ts';
import { findProduct } from './find-product.ts';
import { yogurt } from './test-fixtures.ts';

after(() => closeDb());
mock.method(console, 'warn', () => {});

const DAY_MS = 24 * 60 * 60 * 1000;
const now = new Date('2026-10-22T12:00:00Z');

// Open Food Facts знает йогурт под новым названием, Роскачество — ничего.
let databasesDown = false;
let requests = 0;
mock.method(globalThis, 'fetch', async (url: string) => {
  requests++;
  if (databasesDown) throw new TypeError('fetch failed');
  if (url.startsWith('https://world.openfoodfacts.org')) {
    return Response.json({ status: 1, product: { product_name: 'Йогурт обновлённый', nutriments: { 'energy-kcal_100g': 70 } } });
  }
  return Response.json({ response: {}, message: [] });
});
beforeEach(() => {
  databasesDown = false;
  requests = 0;
});

test('свежий кэш: базы не спрашиваем', async () => {
  cacheProduct({ ...yogurt, barcode: '1' }, new Date(now.getTime() - 10 * DAY_MS));
  assert.equal((await findProduct('1', now))?.name, yogurt.name);
  assert.equal(requests, 0);
});

test('кэш старше 90 дней: спрашиваем базы и обновляем', async () => {
  cacheProduct({ ...yogurt, barcode: '2' }, new Date(now.getTime() - 91 * DAY_MS));
  assert.equal((await findProduct('2', now))?.name, 'Йогурт обновлённый');
  assert.equal(requests, 1);
  assert.equal((await findProduct('2', now))?.name, 'Йогурт обновлённый');
  assert.equal(requests, 1);
});

test('кэш старше 90 дней, базы недоступны: отдаём устаревший, а не null', async () => {
  cacheProduct({ ...yogurt, barcode: '3' }, new Date(now.getTime() - 91 * DAY_MS));
  databasesDown = true;
  assert.equal((await findProduct('3', now))?.name, yogurt.name);
});

test('при сбое одной базы пустая карточка другой не скрывает сохранённые числа и не продлевает срок', async t => {
  const product = { ...yogurt, barcode: '4', name: 'Хлопья', quantity: '500 г', servingSize: '50 г', kcal100: 350 };
  const fetchedAt = new Date(now.getTime() - 91 * DAY_MS);
  cacheProduct(product, fetchedAt);
  let outage = true;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (!url.includes('openfoodfacts')) {
      return Response.json({ response: { title: 'Хлопья', product_info: [{ name: 'Вес', info: '500 г' }] } });
    }
    if (outage) return new Response('Недоступно', { status: 503 });
    return Response.json({ status: 1, product: { product_name: 'Хлопья', nutriments: { 'energy-kcal_100g': 335 } } });
  });
  assert.deepEqual(await findProduct('4', now), product);
  assert.deepEqual(getCachedProduct('4'), { product, fetchedAt });
  outage = false;
  assert.equal((await findProduct('4', now))?.kcal100, 335);
});

test('пока ждали ответ 55 ккал, другой запрос уже сохранил 122 ккал', async t => {
  const delayed = Promise.withResolvers<Response>();
  t.mock.method(globalThis, 'fetch', () => delayed.promise);
  const pending = findProduct('5', now);
  const product = { ...yogurt, barcode: '5', kcal100: 122 };
  cacheProduct(product, new Date(now.getTime() + 1));
  delayed.resolve(Response.json({ status: 1, product: { product_name: 'Йогурт', nutriments: { 'energy-kcal_100g': 55 } } }));
  assert.deepEqual(await pending, product);
  assert.deepEqual(getCachedProduct('5')?.product, product);
});
