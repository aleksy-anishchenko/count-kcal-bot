import { after, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError } from 'grammy';
import { parseMiniAppUrl } from '../config.ts';
import { db, closeDb } from '../db/connection.ts';
import { getDayFood } from '../db/entries.ts';
import { acceptInvite, createInvite, previewInvite, revokeInvite } from '../db/invites.ts';
import { profileTimeZone, saveUserTimeZone } from '../db/profiles.ts';
import { createBot } from './create-bot.ts';
import { buttonData, callbackAnswers, connectFakeTelegram, hasCall, sentText } from './fake-telegram.ts';
import { COMMAND_MENU } from './command-menu.ts';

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
    inline_keyboard: [[{ text: 'Открыть Mini App', web_app: { url: policy.miniAppUrl } }],
      [{ text: 'Команды', callback_data: 'nav:menu' }]],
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

test('после входа кнопку «Команды» можно нажать без повторного /start. До входа дневник закрыт', async () => {
  const tg = bot();
  const first = await tg.sendText('/start');
  assert.ok(buttonData(first).includes('nav:menu'));
  assert.match(callbackAnswers(await tg.pressButton('nav:menu'))[0], /Сначала открой/);
  assert.match(callbackAnswers(await tg.pressButton('nav:today', 7))[0], /Доступ закрыт/);
  saveUserTimeZone(1, 'Asia/Barnaul');
  const menu = await tg.pressButton('nav:menu');
  assert.deepEqual(callbackAnswers(menu), ['']);
  assert.ok(COMMAND_MENU.some(item => item.command === 'start'));
  for (const { command } of COMMAND_MENU) assert.ok(sentText(menu).includes('/' + command));
  assert.equal(sentText(await tg.sendText('/')), sentText(menu));
  const start = await tg.sendText('/start');
  assert.deepEqual(buttonData(start).filter(Boolean), ['nav:today', 'nav:week', 'nav:vl', 'nav:menu']);
  for (const cmd of ['today', 'week', 'vl']) {
    const pressed = await tg.pressButton('nav:' + cmd);
    assert.deepEqual(callbackAnswers(pressed), ['']);
    assert.ok(sentText(pressed));
    assert.equal(sentText(pressed), sentText(await tg.sendText('/' + cmd)));
  }
  assert.equal(query.mock.callCount(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM entries').get()?.n, 0);
});

test('HttpError при первом /start повторяет только отправку с кнопками до и после входа', async t => {
  const instance = createBot('test', undefined, policy);
  const tg = connectFakeTelegram(instance);
  const warn = t.mock.method(console, 'warn', () => {});
  const attempts: unknown[] = [];
  instance.api.config.use(async (prev, method, payload, signal) => {
    if (method === 'sendMessage') {
      attempts.push(payload);
      if (attempts.length % 2 === 1) {
        throw new HttpError('SECRET', Object.assign(new Error('SECRET'), { code: 'ECONNRESET' }));
      }
    }
    return prev(method, payload, signal);
  });
  assert.match(sentText(await tg.sendText('/start')), /Открой Mini App/);
  saveUserTimeZone(1, 'Asia/Barnaul');
  const ready = await tg.sendText('/start');
  assert.ok(buttonData(ready).includes('nav:today'));
  assert.equal(ready.length, 1);
  assert.equal(attempts.length, 4);
  assert.deepEqual(attempts[0], attempts[1]);
  assert.deepEqual(attempts[2], attempts[3]);
  const logs = JSON.stringify(warn.mock.calls.map(call => call.arguments));
  assert.match(logs, /ECONNRESET/);
  assert.doesNotMatch(logs, /SECRET/);
  assert.equal(query.mock.callCount(), 0);
});

test('после двух сетевых ошибок остаётся текстовый способ входа, без бесконечных повторов', async t => {
  const instance = createBot('test', undefined, policy);
  const tg = connectFakeTelegram(instance);
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  let attempts = 0;
  instance.api.config.use(async (prev, method, payload, signal) => {
    if (method === 'sendMessage' && ++attempts <= 2) throw new HttpError('test', new Error());
    return prev(method, payload, signal);
  });
  const result = await tg.sendText('/start');
  assert.equal(attempts, 3);
  assert.match(sentText(result), /Приложение/);
  assert.doesNotMatch(sentText(result), /Что-то пошло/);
  assert.equal(buttonData(result).length, 0);
  assert.equal(profileTimeZone(1), null);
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
