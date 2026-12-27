import { after, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';
import { createBot } from '../bot/create-bot.ts';
import { connectFakeTelegram, sentText } from '../bot/fake-telegram.ts';
import { closeDb, db } from '../db/connection.ts';
import { getDayFood } from '../db/entries.ts';
import { cacheProduct, getCachedProduct } from '../db/product-cache.ts';
import { dayKey } from '../utils/days.ts';
import { productWithoutNutrition, yogurt } from './test-fixtures.ts';

mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T12:00:00Z') });
beforeEach(() => {
  db.exec('DELETE FROM processed_actions; DELETE FROM entries; DELETE FROM products;');
});
after(() => closeDb());

const wasm = readFileSync(new URL(import.meta.resolve('zxing-wasm/writer/zxing_writer.wasm')));
prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) } });

// Коды друг под другом в одном чёрно-белом изображении PGM. Читаем настоящим декодером.
async function frame(...codes: string[]) {
  const rows: Buffer[] = [];
  for (const code of codes) {
    const { symbol } = await writeBarcode(code, { format: 'EAN-13' });
    const margin = Buffer.alloc(24, 255);
    const line = Buffer.concat([margin, Buffer.from(symbol.data.slice(0, symbol.width)), margin]);
    for (let i = 0; i < 60; i++) rows.push(line);
    for (let i = 0; i < 30; i++) rows.push(Buffer.alloc(line.length, 255));
  }
  return Buffer.concat([Buffer.from(`P5\n${rows[0].length} ${rows.length}\n255\n`), ...rows]);
}

const barcode = yogurt.barcode;
const single = await frame(barcode);
const kcal = () => getDayFood(1, dayKey()).map(item => item.kcal);

test('скан хлопьев учитывает две порции и две пачки по отдельности, в том числе из кэша', async t => {
  let lookups = 0;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.startsWith('https://api.telegram.org/file/')) return new Response(single);
    lookups++;
    assert.match(url, /openfoodfacts.*fields=.*serving_size/);
    return Response.json({ status: 1, product: {
      product_name: 'Хлопья', quantity: '500 г', serving_size: '50 г', nutrition_data_per: '100g',
      nutriments: { 'energy-kcal_100g': 350, fiber_100g: 5.2 },
    } });
  });
  const tg = connectFakeTelegram(createBot('test'));
  await tg.sendPhoto('cereal', '2 порции');
  await tg.sendPhoto('cereal', '2 упаковки');
  await tg.sendPhoto('cereal', '½ порции');
  assert.match(sentText(await tg.sendPhoto('cereal', '2 шт')), /Ничего не записал/);
  assert.deepEqual(kcal(), [350, 3500, 87.5]);
  assert.deepEqual(getDayFood(1, dayKey()).map(item => item.fiber), [5.2, 52, 1.3]);
  assert.equal(lookups, 1);
});

test('декодер нашёл код, в карточке смешаны основы, одна фотография даёт числа с этикетки', async t => {
  let modelCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (url.startsWith('https://api.telegram.org/file/')) return new Response(single);
    if (url.includes('openfoodfacts')) return new Response(null, { status: 404 });
    if (url.includes('rskrf.ru')) return Response.json({ response: { title: 'Хлопья', product_info: [
      { name: 'Вес', info: '500 г' },
      { info: 'На 100 г белки 7, жиры 5, углеводы 12. В 1 упаковке 500 г 540 ккал' },
    ] } });
    modelCalls++;
    assert.ok(typeof init?.body === 'string');
    assert.match(init.body, /image_url/);
    const answer = { barcode, source: 'label', food: [{ name: 'Хлопья', amount: '100 г', kcal: 80, protein: 4, fiber: 2 }] };
    return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
  });
  const tg = connectFakeTelegram(createBot('test'));
  const reply = sentText(await tg.sendPhoto('cereal', '125 г'));
  assert.match(reply, /По этикетке/);
  assert.match(reply, /rskrf\.ru/);
  assert.deepEqual(kcal(), [100]);
  assert.equal(getDayFood(1, dayKey())[0].protein, 5);
  assert.equal(getDayFood(1, dayKey())[0].fiber, 2.5);
  assert.equal(getCachedProduct(barcode)?.product.kcal100, null);
  assert.equal(getCachedProduct(barcode)?.product.fiber100, undefined);
  assert.equal(modelCalls, 1);
});

test('при временной ошибке базы считаем по сохранённой карточке, срок не продлеваем', async t => {
  const fetchedAt = new Date('2026-06-01T10:00:00Z');
  cacheProduct({ ...yogurt, name: 'Хлопья', quantity: '500 г', servingSize: '50 г', kcal100: 350 }, fetchedAt);
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.startsWith('https://api.telegram.org/file/')) return new Response(single);
    if (url.includes('openfoodfacts')) return new Response(null, { status: 503 });
    return Response.json({ response: { title: 'Хлопья', product_info: [{ name: 'Вес', info: '500 г' }] } });
  });
  const tg = connectFakeTelegram(createBot('test'));
  await tg.sendPhoto('cereal', '2 порции');
  assert.deepEqual(kcal(), [350]);
  assert.deepEqual(getCachedProduct(barcode)?.fetchedAt, fetchedAt);
});

test('два товара в одном кадре — уточнение, повтор одного кода — одна запись', async t => {
  const different = await frame(barcode, productWithoutNutrition.barcode);
  const same = await frame(barcode, barcode);
  cacheProduct(yogurt);
  t.mock.method(globalThis, 'fetch', async (url: string) => new Response(url.endsWith('/same') ? same : different));
  const tg = connectFakeTelegram(createBot('test'));
  assert.match(sentText(await tg.sendPhoto('different')), /Пришли каждый отдельно/);
  assert.match(sentText(await tg.sendPhoto('same', '2 порции')), /Ничего не записал/);
  assert.deepEqual(kcal(), []);
  await tg.sendPhoto('same');
  assert.deepEqual(kcal(), [167]);
});
