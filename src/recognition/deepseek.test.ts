import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withDeadline } from '../utils/deadline.ts';
import { postChatCompletion } from './deepseek.ts';

test('при остановке во время временной ошибки не запускаем повтор и не задерживаем другие чаты', async (t) => {
  const stop = new AbortController();
  const request = t.mock.method(globalThis, 'fetch', () => {
    if (stop.signal.aborted) return new Response('ok');
    stop.abort();
    return new Response('unavailable', { status: 503 });
  });
  await assert.rejects(withDeadline(stop.signal, () => postChatCompletion({})), { name: 'AbortError' });
  assert.equal(request.mock.callCount(), 1);
  assert.equal((await postChatCompletion({})).status, 200);
});

test('если до отправки запроса уже вышло время, сеть не вызывается', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', () => new Response('ok'));
  await assert.rejects(withDeadline(AbortSignal.abort(), () => postChatCompletion({})), { name: 'AbortError' });
  assert.equal(request.mock.callCount(), 0);
});
