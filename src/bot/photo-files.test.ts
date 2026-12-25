import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context } from 'grammy';
import { createBot } from './create-bot.ts';
import { connectFakeTelegram } from './fake-telegram.ts';
import { downloadImages, type ImageFile } from './photo-files.ts';

function fakeContext() {
  const bot = createBot('test');
  connectFakeTelegram(bot);
  return new Context({ update_id: 1 }, bot.api, bot.botInfo);
}

const file = (size?: number): ImageFile => ({ fileId: 'image', mime: 'image/jpeg', size });
const mib = 1024 * 1024;

test('суммарный лимит проверяется до загрузки файлов', async (t) => {
  const ctx = fakeContext();
  const calls = t.mock.method(ctx.api, 'getFile');
  await assert.rejects(downloadImages(ctx, Array<ImageFile>(4).fill(file(9 * mib))), /32 МБ/);
  assert.equal(calls.mock.callCount(), 0);
});

test('без file_size проверяем фактический размер во время загрузки', async (t) => {
  const block = new Uint8Array(mib);
  t.mock.method(globalThis, 'fetch', () => new Response(new ReadableStream<Uint8Array>({
    pull(controller) { controller.enqueue(block); },
  })));
  await assert.rejects(downloadImages(fakeContext(), [file()]), /10 МБ/);
});

test('когда размер занижен, проверяем и общий лимит в потоке', async (t) => {
  const block = new Uint8Array(mib);
  t.mock.method(globalThis, 'fetch', () => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < 9; i++) controller.enqueue(block);
      controller.close();
    },
  })));
  await assert.rejects(downloadImages(fakeContext(), Array<ImageFile>(4).fill(file(1))), /32 МБ/);
});
