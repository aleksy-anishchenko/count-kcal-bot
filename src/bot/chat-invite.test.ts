import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { after, beforeEach, test, type TestContext } from 'node:test';
import { hasAccess } from '../access.ts';
import { closeDb, db } from '../db/connection.ts';
import { createInvite, listInvites, pendingInvite, revokeInvite } from '../db/invites.ts';
import { profileTimeZone } from '../db/profiles.ts';
import { createMiniAppServer } from '../http/app.ts';
import { createBot } from './create-bot.ts';
import { connectFakeTelegram, sentText } from './fake-telegram.ts';

const owner = 11;
const guest = { userId: 22 };
const other = 33;
const policy = { miniAppUrl: 'https://kcal.example', allowedUserIds: [], ownerId: owner };
const botToken = 'test';
const timeZone = 'Asia/Barnaul';
const admin = '/api/admin/invites';
const accept = '/api/invites/accept';
const bot = () => connectFakeTelegram(createBot(botToken, undefined, policy));
type Login = { status: string; session: string };

beforeEach(() => {
  db.exec('DELETE FROM app_logins; DELETE FROM app_invites; DELETE FROM user_profiles; DELETE FROM processed_actions;');
});
after(() => closeDb());

function client(t: TestContext, ownerId = owner) {
  const server = createMiniAppServer({
    botToken, botUsername: 'KcalDiaryBot', policy: { ...policy, ownerId }, hasMainApp: false,
  });
  t.after(() => server.close());
  function login(id: number, startParam?: string) {
    const fields = new URLSearchParams({
      auth_date: String(Math.floor(Date.now() / 1000)), query_id: randomUUID(), user: JSON.stringify({ id }),
    });
    if (startParam !== undefined) fields.set('start_param', startParam);
    fields.sort();
    const data = [...fields].map(([key, value]) => key + '=' + value).join('\n');
    const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
    fields.set('hash', createHmac('sha256', secret).update(data).digest('hex'));
    return server.inject({
      method: 'POST', url: '/api/auth/telegram', payload: { initData: fields.toString(), timeZone },
    });
  }
  function post(url: string, session: string) {
    return server.inject({ method: 'POST', url, headers: { authorization: 'Bearer ' + session } });
  }
  return { login, post };
}

test('без Main Mini App ссылка открывает чат, право на дневник даёт только подтверждение в приложении', async t => {
  const tg = bot();
  const { login, post } = client(t);
  const created = await post(admin, (await login(owner)).json<Login>().session);
  const { url } = created.json<{ url: string }>();
  const code = new URL(url).searchParams.get('start');
  assert.ok(code);
  assert.equal(url, 'https://t.me/KcalDiaryBot?start=' + code);
  const command = '/start ' + code;
  assert.deepEqual(await tg.sendText(command, { ...guest, chatType: 'group' }), []);
  assert.equal((await login(guest.userId)).statusCode, 403);
  const reply = await tg.sendText(command, guest);
  assert.ok(!JSON.stringify(reply).includes(code));
  assert.deepEqual(structuredClone(reply.find(call => call.method === 'sendMessage')?.payload.reply_markup), {
    inline_keyboard: [[{ text: 'Открыть Mini App', web_app: { url: policy.miniAppUrl } }],
      [{ text: 'Команды', callback_data: 'nav:menu' }]],
  });
  assert.equal((await login(other)).statusCode, 403);
  assert.equal((await client(t, other).login(guest.userId)).statusCode, 403);
  const preview = (await login(guest.userId)).json<Login>();
  assert.equal(preview.status, 'invited');
  assert.equal((await post(admin, preview.session)).statusCode, 403);
  assert.equal(profileTimeZone(guest.userId), null);
  assert.equal(hasAccess(guest.userId, policy), false);
  assert.match(sentText(await tg.sendText('/today', guest)), /ссылку-приглашение/);
  assert.equal((await post(accept, preview.session)).json<{ status: string }>().status, 'ready');
  assert.equal(profileTimeZone(guest.userId), timeZone);
  assert.equal(hasAccess(guest.userId, policy), true);
  assert.equal(db.prepare('SELECT * FROM pending_app_invites').get(), undefined);
});

test('повтор /start восстанавливает кнопку, подписанный start_param всегда имеет приоритет', async t => {
  const tg = bot();
  const { login, post } = client(t);
  const link = createInvite(owner);
  const error = t.mock.method(console, 'error', () => {});
  tg.failNext('sendMessage', 'test');
  await tg.sendText('/start ' + link.code, guest);
  assert.equal(error.mock.callCount(), 1);
  assert.ok(!JSON.stringify(error.mock.calls[0].arguments).includes(link.code));
  assert.match(sentText(await tg.sendText('/start', guest)), /подтверди приглашение/);
  for (const invalid of ['', 'bad', 'join_' + '0'.repeat(32)]) {
    assert.equal((await login(guest.userId, invalid)).statusCode, 403);
  }
  const direct = createInvite(owner);
  const preview = (await login(guest.userId, direct.code)).json<Login>();
  assert.equal((await post(accept, preview.session)).statusCode, 200);
  assert.deepEqual(listInvites(owner).map(row => [row.id, row.usedBy]), [[direct.id, guest.userId], [link.id, null]]);
  assert.equal(pendingInvite(owner, guest.userId), null);
});

test('новая ссылка заменяет ожидание, отзыв и истечение срока запрещают вход и подтверждение', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26) });
  const tg = bot();
  const { login, post } = client(t);
  await tg.sendText('/start ' + createInvite(owner).code, guest);
  for (const expire of [false, true]) {
    const link = createInvite(owner);
    await tg.sendText('/start ' + link.code, guest);
    if (expire) t.mock.timers.tick(86_399_000);
    const preview = (await login(guest.userId)).json<Login>();
    assert.equal(preview.status, 'invited');
    if (expire) t.mock.timers.tick(1000);
    else assert.ok(revokeInvite(owner, link.id, null));
    assert.equal((await login(guest.userId)).statusCode, 403);
    assert.equal((await post(accept, preview.session)).statusCode, 409);
    assert.match(sentText(await tg.sendText('/start', guest)), /ссылку-приглашение/);
    assert.equal(hasAccess(guest.userId, policy), false);
  }
});
