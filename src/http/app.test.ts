import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { after, beforeEach, test, type TestContext } from 'node:test';
import { hasAccess, type AccessPolicy } from '../access.ts';
import { closeDb, db } from '../db/connection.ts';
import { profileTimeZone, saveUserTimeZone } from '../db/profiles.ts';
import { createMiniAppServer } from './app.ts';

const owner = 101;
const member = 202;
const alice = 303;
const bob = 404;
const origin = 'https://kcal.example';
const policy: AccessPolicy = { miniAppUrl: origin, allowedUserIds: [member], ownerId: owner };
const botToken = '123456789:fake-test-token';
const botUsername = 'count_kcal_bot';
const chatUrl = 'https://t.me/' + botUsername;
const ready = { status: 'ready', chatUrl };
const auth = '/api/auth/telegram';
const admin = '/api/admin/invites';
const accept = '/api/invites/accept';
const revoke = (id: number) => admin + '/' + id + '/revoke';
const barnaul = 'Asia/Barnaul';
const moscow = 'Europe/Moscow';
const dayMs = 86_400_000;

beforeEach(() => {
  db.exec('DELETE FROM app_logins; DELETE FROM app_invites; DELETE FROM user_profiles;');
});
after(() => closeDb());

let query = 0;
function sign(id: number, startParam?: string) {
  const fields = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'test-' + ++query,
    user: JSON.stringify({ id, first_name: 'Тест' }),
  });
  if (startParam) fields.set('start_param', startParam);
  fields.sort();
  const data = [...fields].map(([key, value]) => key + '=' + value).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  fields.set('hash', createHmac('sha256', secret).update(data).digest('hex'));
  return fields.toString();
}

function client(t: TestContext, access = policy) {
  const server = createMiniAppServer({ botUsername, botToken, policy: access });
  t.after(() => server.close());
  function post(url: string, session?: string, payload: Record<string, unknown> = {}, site = origin) {
    return server.inject({
      method: 'POST', url, payload,
      headers: { origin: site, ...(session && { authorization: 'Bearer ' + session }) },
    });
  }
  function login(id: number, timeZone = barnaul, startParam?: string) {
    return post(auth, undefined, { initData: sign(id, startParam), timeZone });
  }
  async function sessionFor(id: number, code?: string, zone = barnaul) {
    const res = await login(id, zone, code);
    assert.equal(res.statusCode, 200);
    const { session, status } = res.json<{ session: string; status: string }>();
    assert.equal(status, code ? 'invited' : 'ready');
    assert.match(session, /^[\w-]{43}$/);
    return session;
  }
  async function invite(session: string) {
    const res = await post(admin, session);
    assert.equal(res.statusCode, 200);
    const { id, url } = res.json<{ id: number; url: string }>();
    const code = new URL(url).searchParams.get('startapp');
    assert.ok(code);
    assert.equal(url, chatUrl + '?startapp=' + code);
    return { id, code };
  }
  return { post, login, sessionFor, invite };
}

test('неверная подпись, чужой сайт или неподдерживаемая зона не создают профиль', async t => {
  const { post } = client(t);
  const payload = { initData: sign(member), timeZone: barnaul };
  const edited = new URLSearchParams(payload.initData);
  edited.set('user', JSON.stringify({ id: owner }));
  for (const initData of [null, {}, 'user=101', edited.toString()]) {
    const response = await post(auth, undefined, { ...payload, initData });
    assert.equal(response.statusCode, 401);
    assert.deepEqual(response.json(), { error: 'auth' });
  }
  assert.equal((await post(auth, undefined, payload, 'https://other.example')).statusCode, 403);
  for (const timeZone of [null, 7, '', 'Mars/Olympus', '+07:00']) {
    assert.equal((await post(auth, undefined, { initData: sign(member), timeZone })).statusCode, 400);
  }
  assert.equal(profileTimeZone(member), null);
  assert.equal(profileTimeZone(owner), null);
});

test('первый вход и смена зоны привязаны к подписанному ID, поля роли из браузера не дают прав', async t => {
  const { post, login } = client(t);
  const result = await post(auth, undefined, {
    initData: sign(member), timeZone: barnaul, id: owner, role: 'owner',
  });
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.deepEqual(result.json(), ready);
  assert.equal(profileTimeZone(member), barnaul);
  assert.equal(profileTimeZone(owner), null);
  assert.deepEqual((await login(member, moscow)).json(), ready);
  assert.equal(profileTimeZone(member), moscow);
  saveUserTimeZone(alice, barnaul);
  const denied = await post(auth, undefined, {
    initData: sign(alice), timeZone: moscow, id: owner, role: 'owner',
  });
  assert.equal(denied.statusCode, 403);
  assert.equal(profileTimeZone(alice), barnaul);
  assert.equal(hasAccess(alice, policy), false);
});

test('без владельца у допущенного участника нет административных прав', async t => {
  const { login, post } = client(t, { ...policy, ownerId: null });
  assert.deepEqual((await login(member)).json(), ready);
  assert.equal((await login(owner)).statusCode, 403);
  assert.equal((await post(admin, undefined, { id: member, role: 'owner' })).statusCode, 401);
});

test('один вход Telegram даёт одну сессию, повтор после перезапуска не меняет часовой пояс', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26) });
  const first = client(t);
  const initData = sign(owner);
  const payload = { initData, timeZone: barnaul };
  const initial = await first.post(auth, undefined, payload);
  assert.equal(initial.statusCode, 200);
  const { session } = initial.json<{ session: string }>();
  assert.equal((await first.post(auth, undefined, payload)).statusCode, 401);
  const another = client(t);
  assert.equal((await another.post(admin, session)).statusCode, 401);
  t.mock.timers.tick(300_000);
  const duplicate = await another.post(auth, undefined, { ...payload, timeZone: moscow });
  assert.equal(duplicate.statusCode, 401);
  assert.deepEqual(duplicate.json(), { error: 'auth' });
  assert.equal(profileTimeZone(owner), barnaul);
  assert.equal((await another.login(owner, moscow)).statusCode, 200);
  assert.equal(profileTimeZone(owner), moscow);
});

test('выданный доступ и незанятые приглашения привязаны к текущему владельцу', async t => {
  const first = client(t);
  const session = await first.sessionFor(owner);
  const old = await first.invite(session);
  const spare = await first.invite(session);
  const visitor = await first.sessionFor(alice, old.code);
  assert.equal((await first.post(accept, visitor)).statusCode, 200);

  const withoutOwner = client(t, { ...policy, ownerId: null });
  assert.equal((await withoutOwner.login(alice)).statusCode, 403);
  const next = client(t, { ...policy, ownerId: bob });
  assert.equal((await next.login(alice)).statusCode, 403);
  assert.equal((await next.login(alice, barnaul, spare.code)).statusCode, 403);
  const nextOwner = await next.sessionFor(bob);
  assert.equal((await next.post(revoke(old.id), nextOwner)).statusCode, 409);
  const link = await next.invite(nextOwner);
  const fresh = await next.sessionFor(alice, link.code, moscow);
  assert.equal((await next.post(accept, fresh)).statusCode, 200);
  assert.equal(profileTimeZone(alice), moscow);
});

test('приглашениями управляет только владелец, коды и подписи не попадают в профиль', async t => {
  const { sessionFor, invite, login, post } = client(t);
  const adminSession = await sessionFor(owner);
  const { id, code } = await invite(adminSession);
  const guestSession = await sessionFor(alice, code);
  const forged = adminSession.replace(/^./, c => c === 'A' ? 'B' : 'A');
  for (const path of [admin, revoke(id)]) {
    assert.equal((await post(path)).statusCode, 401);
    assert.equal((await post(path, forged)).statusCode, 401);
    assert.equal((await post(path, guestSession, { session: adminSession, id: owner, role: 'owner' })).statusCode, 403);
    assert.equal((await post(path, adminSession, {}, 'https://other.example')).statusCode, 403);
  }
  assert.equal((await post(accept, adminSession, { code, id: alice })).statusCode, 403);
  const response = await login(owner);
  const { invites } = response.json<{ invites: { id: number; usedBy: number | null }[] }>();
  assert.deepEqual(invites.map(link => [link.id, link.usedBy]), [[id, null]]);
  const digest = createHash('sha256').update(code).digest('hex');
  for (const value of [code, digest, adminSession, guestSession, botToken, 'initData', 'auth_date']) {
    assert.ok(!response.body.includes(value));
  }
  assert.equal(db.prepare('SELECT code_hash FROM app_invites WHERE id = ?').get(id)?.code_hash, digest);
  assert.equal(profileTimeZone(alice), null);
});

test('только подписанный start_param даёт просмотр, при одновременном принятии доступ получает один', async t => {
  const { post, login, sessionFor, invite } = client(t);
  const { code } = await invite(await sessionFor(owner));
  const denied = await post(auth, undefined, {
    initData: sign(alice), timeZone: barnaul, start_param: code, startParam: code,
  });
  assert.equal(denied.statusCode, 403);
  const sessions = [await sessionFor(alice, code, barnaul), await sessionFor(bob, code, moscow)];
  assert.equal(hasAccess(alice, policy), false);
  assert.equal(hasAccess(bob, policy), false);
  const results = await Promise.all(sessions.map(s => post(accept, s)));
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 409]);
  const winner = results.findIndex(r => r.statusCode === 200);
  const [yes, no] = winner === 0 ? [alice, bob] : [bob, alice];
  assert.equal(profileTimeZone(yes), yes === alice ? barnaul : moscow);
  assert.equal(profileTimeZone(no), null);
  assert.equal(hasAccess(yes, policy), true);
  assert.equal(hasAccess(no, policy), false);
  assert.deepEqual((await post(accept, sessions[winner])).json(), ready);
  assert.equal((await login(no, moscow, code)).statusCode, 403);
  assert.equal((await login(no)).statusCode, 403);
});

test('отзыв до принятия закрывает уже открытое приглашение, изменения в теле запроса его не заменяют', async t => {
  const { post, login, invite, sessionFor } = client(t);
  const adminSession = await sessionFor(owner);
  const link = await invite(adminSession);
  const guestSession = await sessionFor(alice, link.code);
  const another = await invite(adminSession);
  assert.equal((await post(revoke(link.id), adminSession)).statusCode, 200);
  assert.equal((await post(revoke(link.id), adminSession)).statusCode, 409);
  assert.equal((await post(accept, guestSession, { id: bob, code: another.code })).statusCode, 409);
  assert.equal((await login(alice, barnaul, link.code)).statusCode, 403);
  assert.equal(profileTimeZone(alice), null);
  const valid = await sessionFor(bob, another.code);
  assert.deepEqual((await post(accept, valid, { id: alice, timeZone: moscow })).json(), ready);
  assert.equal(profileTimeZone(bob), barnaul);
  assert.equal(hasAccess(alice, policy), false);
});

test('повторное принятие тем же человеком не расходует вторую ссылку', async t => {
  const { post, login, invite, sessionFor } = client(t);
  const adminSession = await sessionFor(owner);
  const first = await invite(adminSession);
  const second = await invite(adminSession);
  const a = await sessionFor(alice, first.code);
  const b = await sessionFor(alice, second.code);
  assert.deepEqual((await post(accept, a)).json(), ready);
  assert.deepEqual((await post(accept, b)).json(), ready);
  assert.deepEqual((await login(alice, moscow, second.code)).json(), ready);
  const free = await sessionFor(bob, second.code);
  assert.deepEqual((await post(accept, free)).json(), ready);
  assert.equal(profileTimeZone(alice), moscow);
  assert.equal(hasAccess(bob, policy), true);
});

test('отзыв после принятия запрещает повторный вход даже при наличии сохранённой зоны и старой сессии', async t => {
  const { post, login, invite, sessionFor } = client(t);
  const adminSession = await sessionFor(owner);
  const link = await invite(adminSession);
  const guestSession = await sessionFor(alice, link.code);
  assert.equal((await post(accept, guestSession)).statusCode, 200);
  assert.deepEqual((await login(alice)).json(), ready);
  assert.equal((await post(revoke(link.id), adminSession)).statusCode, 409);
  assert.equal(hasAccess(alice, policy), true);
  assert.equal((await post(revoke(link.id), adminSession, { usedBy: alice })).statusCode, 200);
  assert.equal((await post(accept, guestSession)).statusCode, 409);
  assert.equal((await login(alice, moscow)).statusCode, 403);
  assert.equal((await login(alice, moscow, link.code)).statusCode, 403);
  assert.equal(hasAccess(alice, policy), false);
  assert.equal(profileTimeZone(alice), barnaul);
});

test('приглашение истекает через сутки, а ключ сеанса через 10 минут', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 26) });
  const { post, login, invite, sessionFor } = client(t);
  const adminSession = await sessionFor(owner);
  const link = await invite(adminSession);
  const session = await sessionFor(alice, link.code);
  t.mock.timers.tick(600_000);
  assert.equal((await post(admin, adminSession)).statusCode, 401);
  assert.equal((await post(accept, session)).statusCode, 401);
  t.mock.timers.tick(dayMs - 600_000 - 1000);
  const fresh = await sessionFor(bob, link.code);
  t.mock.timers.tick(1000);
  assert.equal((await post(accept, fresh)).statusCode, 409);
  assert.equal((await login(alice, moscow, link.code)).statusCode, 403);
  assert.equal(hasAccess(bob, policy), false);
});
