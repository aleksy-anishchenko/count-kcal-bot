import { after, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMiniAppUrl } from '../config.ts';
import { db, closeDb } from '../db/connection.ts';
import { getDayFood } from '../db/entries.ts';
import { acceptInvite, createInvite, previewInvite, revokeInvite } from '../db/invites.ts';
import { profileTimeZone, saveUserTimeZone } from '../db/profiles.ts';
import { createBot } from './create-bot.ts';
import { callbackAnswers, connectFakeTelegram, hasCall, sentText } from './fake-telegram.ts';

const policy = { miniAppUrl: 'https://kcal.example', ownerId: 99, allowedUserIds: [1] };
const bot = () => connectFakeTelegram(createBot('test', undefined, policy));
const foodResponse = () => Response.json({
  choices: [{ message: { content: JSON.stringify({ food: [{ name: 'банан', kcal: 90 }] }) } }],
});
const query = mock.method(globalThis, 'fetch', async () => foodResponse());
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T17:30:00Z') });
beforeEach(() => {
  db.exec('DELETE FROM user_profiles; DELETE FROM app_invites; DELETE FROM entries; DELETE FROM processed_actions');
  query.mock.resetCalls();
});
after(() => closeDb());

test('при включённой Mini App разрешённому ID сначала нужна регистрация. Альбом даёт одну подсказку', async () => {
  const tg = bot();
  const first = await tg.sendText('/start');
  assert.match(sentText(first), /Открой Mini App/);
  assert.deepEqual(structuredClone(first.find(call => call.method === 'sendMessage')?.payload.reply_markup), {
    inline_keyboard: [[{ text: 'Открыть Mini App', web_app: { url: policy.miniAppUrl } }]],
  });
  assert.match(sentText(await tg.sendText('/today')), /Открой Mini App/);
  assert.match(sentText(await tg.sendText('/vl пюре')), /Открой Mini App/);
  assert.match(sentText(await tg.sendPhoto('photo')), /ничего не записал/);
  const album = await tg.sendAlbum(['photo-1', 'photo-2']);
  assert.equal(album.filter(call => call.method === 'sendMessage').length, 1);
  assert.equal(hasCall(album, 'getFile'), false);
  assert.match(callbackAnswers(await tg.pressButton('vl:1:1:save'))[0], /Сначала открой/);
  assert.equal(query.mock.callCount(), 0);
  assert.equal(profileTimeZone(1), null);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM entries').get()?.n, 0);
});

test('ранее отклонённое сообщение не запишется после входа. Для нового хватает чата', async () => {
  const tg = bot();
  assert.match(sentText(await tg.sendText('банан')), /Открой Mini App/);
  saveUserTimeZone(1, 'Asia/Barnaul');
  assert.deepEqual(await tg.redeliver(), []);
  assert.equal(query.mock.callCount(), 0);
  assert.match(sentText(await tg.sendText('банан')), /Записал/);
  assert.equal(query.mock.callCount(), 1);
  assert.equal(getDayFood(1, '2026-12-27').length, 1);
  assert.match(sentText(await tg.sendText('/help')), /сменился часовой пояс/);
  assert.match(sentText(await tg.sendText('/today')), /банан/);
});

test('новый друг входит только после принятия приглашения, отзыв закрывает доступ', async () => {
  const guest = { userId: 5 };
  const tg = bot();
  const link = createInvite(99);
  const pending = previewInvite(99, link.code)!;
  assert.match(sentText(await tg.sendText('/start', guest)), /ссылку-приглашение/);
  assert.equal(acceptInvite(99, pending.hash, 5, 'Europe/Moscow'), true);
  assert.match(sentText(await tg.sendText('банан', guest)), /Записал/);
  assert.equal(revokeInvite(99, link.id, guest.userId), true);
  assert.match(sentText(await tg.sendText('банан', guest)), /ссылку-приглашение/);
  assert.match(callbackAnswers(await tg.pressButton('undo:1', 5))[0], /Доступ закрыт/);
  assert.equal(query.mock.callCount(), 1);
  assert.equal(getDayFood(5, '2026-12-26').length, 1);
});

test('при отзыве доступа завершается только начатый запрос, сообщение из очереди не записывается', async () => {
  const tg = bot();
  const guest = { userId: 5 };
  const link = createInvite(99);
  const pending = previewInvite(99, link.code)!;
  assert.equal(acceptInvite(99, pending.hash, guest.userId, 'Europe/Moscow'), true);

  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  query.mock.mockImplementationOnce(async () => {
    started.resolve();
    await release.promise;
    return foodResponse();
  });
  const first = tg.sendText('банан', guest);
  await started.promise;
  const queued = tg.sendText('яблоко', guest);
  // Даём второму сообщению пройти входную проверку и встать в очередь за первым.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(revokeInvite(99, link.id, guest.userId), true);
  release.resolve();
  await Promise.all([first, queued]);
  assert.equal(query.mock.callCount(), 1);
  assert.equal(getDayFood(guest.userId, '2026-12-26').length, 1);

  const renewed = previewInvite(99, createInvite(99).code)!;
  assert.equal(acceptInvite(99, renewed.hash, guest.userId, 'Europe/Moscow'), true);
  assert.deepEqual(await tg.redeliver(), []);
  assert.equal(query.mock.callCount(), 1);
});

test('пустой список в режиме приложения не даёт доступ. В группах бот молчит', async () => {
  const tg = connectFakeTelegram(createBot('test', undefined, { ...policy, allowedUserIds: [] }));
  saveUserTimeZone(1, 'Asia/Barnaul');
  assert.match(sentText(await tg.sendText('банан')), /ссылку-приглашение/);
  assert.deepEqual(await tg.sendText('/start', { userId: 99, chatType: 'group' }), []);
  assert.match(sentText(await tg.sendText('/start', { userId: 99 })), /Открой Mini App/);
  assert.equal(query.mock.callCount(), 0);
});

test('в чат попадает только корневой HTTPS-адрес приложения', () => {
  assert.equal(parseMiniAppUrl('  '), null);
  assert.equal(parseMiniAppUrl('https://kcal.example/'), policy.miniAppUrl);
  for (const raw of ['http://kcal.example', 'https://a:b@host', 'https://host/path', 'https://host/?test', 'bad']) {
    assert.throws(() => parseMiniAppUrl(raw));
  }
});
