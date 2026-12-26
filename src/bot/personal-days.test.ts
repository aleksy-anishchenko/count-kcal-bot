import { after, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeDb, db } from '../db/connection.ts';
import { getDayFood } from '../db/entries.ts';
import { saveUserTimeZone } from '../db/profiles.ts';
import { installStarterMenu } from '../menu/starter.ts';
import { createBot } from './create-bot.ts';
import { type ApiCall, buttonData, connectFakeTelegram, sentText } from './fake-telegram.ts';

const instant = '2026-12-26T17:30:00.000Z';
const barnaul = 'Asia/Barnaul';
const moscow = 'Europe/Moscow';
const newBot = () => connectFakeTelegram(createBot('test', undefined, {
  miniAppUrl: 'https://example.org', ownerId: 1, allowedUserIds: [2],
}));
const button = (calls: ApiCall[], action: string) => {
  const key = buttonData(calls).find(key => key.endsWith(':' + action));
  assert.ok(key);
  return key;
};

mock.timers.enable({ apis: ['Date'], now: Date.parse(instant) });
mock.method(globalThis, 'fetch', async (url: string) => {
  if (url.startsWith('https://api.telegram.org/file/')) {
    return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
  }
  assert.ok(url.startsWith('https://api.deepseek.com/'));
  const food = [{ name: 'банан', kcal: 90 }];
  return Response.json({ choices: [{ message: { content: JSON.stringify({ food }) } }] });
});
beforeEach(() => {
  mock.timers.setTime(Date.parse(instant));
  db.exec('DELETE FROM entries; DELETE FROM processed_actions; DELETE FROM menu_drafts; DELETE FROM clear_requests');
  saveUserTimeZone(1, barnaul);
  saveUserTimeZone(2, moscow);
  installStarterMenu();
});
after(() => closeDb());

test('два пользователя одновременно пишут в чат. /today, /week и /clear работают в местных датах', async () => {
  const tg = newBot();
  await Promise.all([tg.sendText('банан'), tg.sendText('банан', { userId: 2 })]);
  for (const userId of [1, 2]) {
    const send = (text: string) => tg.sendText(text, { userId });
    const date = userId === 1 ? '27.12' : '26.12';
    const today = sentText(await send('/today'));
    assert.ok(today.includes(date));
    assert.match(today, /банан/);
    const week = sentText(await send('/week'));
    assert.ok(week.includes(date + ': 90 ккал'));
    assert.match(week, /нет записей за прошлые дни/);
  }
  const rows = db.prepare('SELECT day, time_zone, created_at FROM entries ORDER BY user_id').all();
  assert.deepEqual(rows.map(row => [row.day, row.time_zone, row.created_at]), [
    ['2026-12-27', barnaul, instant], ['2026-12-26', moscow, instant],
  ]);
  const clear = await tg.sendText('/clear');
  assert.match(sentText(clear), /27\.12/);
  saveUserTimeZone(1, moscow);
  await tg.pressButton(button(clear, 'confirm'));
  assert.equal(getDayFood(1, '2026-12-27').length, 0);
  assert.equal(getDayFood(2, '2026-12-26').length, 1);
});

test('предупреждение о повторе и отмена показывают исходное время записи после переезда', async () => {
  const tg = newBot();
  await tg.sendText('банан');
  assert.match(sentText(await tg.sendText('банан')), /уже записано в 00:30/);
  saveUserTimeZone(1, moscow);
  assert.match(sentText(await tg.sendText('/today')), /записей пока нет/);
  const undo = sentText(await tg.sendText('/undo'));
  assert.match(undo, /27\.12 00:30/);
  assert.match(undo, /Итого за .*27\.12: 90 ккал/);
  assert.equal(getDayFood(1, '2026-12-27').length, 1);
});

test('фото и альбом относятся ко дню отправки, даже если распознавание пришлось на следующий день', async () => {
  mock.timers.setTime(Date.parse('2026-12-26T16:59:59Z'));
  const tg = newBot();
  const sending = tg.sendPhoto('photo');
  mock.timers.tick(2_000);
  assert.match(sentText(await sending), /Итого за .*26\.12: 90 ккал/);
  const album = newBot().sendAlbum(['photo-1', 'photo-2']);
  saveUserTimeZone(1, moscow);
  await album;
  assert.equal(getDayFood(1, '2026-12-26').length, 1);
  assert.equal(getDayFood(1, '2026-12-27').length, 1);
});

for (const action of ['save', 'home']) {
  test('черновик запоминает дату до смены зоны и перезапуска, действие ' + action, async () => {
    const question = await newBot().sendText('пюре');
    saveUserTimeZone(1, moscow);
    const reply = sentText(await newBot().pressButton(button(question, action)));
    assert.match(reply, /Итого за .*27\.12:/);
    const entry = db.prepare('SELECT day, time_zone, created_at FROM entries').get();
    assert.equal(entry?.day, '2026-12-27');
    assert.equal(entry?.time_zone, barnaul);
    assert.equal(entry?.created_at, instant);
  });
}

test('черновик старой версии без зоны сохраняется по прежнему общему TZ', async () => {
  const tg = newBot();
  const question = await tg.sendText('пюре');
  db.exec("UPDATE menu_drafts SET payload = json_remove(payload, '$.localDate')");
  assert.match(sentText(await tg.pressButton(button(question, 'save'))), /Итого за .*26\.12:/);
  assert.equal(getDayFood(1, '2026-12-26').length, 1);
});

test('ошибка после записи не меняет подпись «сегодня» в Барнауле', async t => {
  t.mock.method(console, 'error', () => {});
  const tg = newBot();
  tg.failNext('sendMessage', 'timeout');
  assert.match(sentText(await tg.sendText('банан')), /уже сохранена за сегодня/);
  assert.equal(getDayFood(1, '2026-12-27').length, 1);
});
