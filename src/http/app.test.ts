import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { after, beforeEach, test, type TestContext } from 'node:test';
import type { LightMyRequestResponse } from 'fastify';
import { hasAccess, type AccessPolicy } from '../access.ts';
import { closeDb, db } from '../db/connection.ts';
import { addEntry, getDayFood, type DaySummary } from '../db/entries.ts';
import type { getPlan } from '../db/plans.ts';
import { profileTimeZone, saveUserTimeZone, type DiaryGoals, type MacroGoals, type Visibility } from '../db/profiles.ts';
import { lastDays } from '../utils/days.ts';
import { createMiniAppServer } from './app.ts';

const owner = 101;
const member = 202;
const alice = 303;
const bob = 404;
const origin = 'https://kcal.example';
const policy: AccessPolicy = { miniAppUrl: origin, allowedUserIds: [member], ownerId: owner };
const botToken = '123456789:fake-test-token';
const botUsername = 'KcalDiaryBot';
const chatUrl = 'https://t.me/' + botUsername;
const auth = '/api/auth/telegram';
const diary = '/api/diary';
const goal = '/api/diary/goal';
const visibility = '/api/diary/visibility';
const stepInput = '/api/diary/steps';
const setup = '/api/diary/setup';
const answers = '/api/diary/answers';
const weight = '/api/diary/weight';
const weights = '/api/diary/weights';
const target = '/api/diary/weight-target';
const planEndpoints = [goal, setup, answers, weight, weights, target];
const allVisible = { kcal: true, protein: true, fat: true, carbs: true, fiber: true, steps: true, weight: true };
const hidden = { kcal: false, protein: false, fat: false, carbs: false, fiber: false, steps: false, weight: false };
const noMacros = { protein: null, fat: null, carbs: null };
const noSettings = { mode: null, calorieSource: null, ratios: null };
const admin = '/api/admin/invites';
const accept = '/api/invites/accept';
const revoke = (id: number) => admin + '/' + id + '/revoke';
const barnaul = 'Asia/Barnaul';
const moscow = 'Europe/Moscow';
const dayMs = 86_400_000;

beforeEach(() => {
  db.exec('DELETE FROM app_logins; DELETE FROM app_invites; DELETE FROM user_profiles;');
  db.exec('DELETE FROM entries; DELETE FROM processed_actions;');
});
after(() => closeDb());

function memberToken(response: LightMyRequestResponse) {
  assert.equal(response.statusCode, 200);
  const { session } = response.json<{ session: string }>();
  assert.match(session, /^[\w-]{43}$/);
  assert.deepEqual(response.json(), { status: 'ready', chatUrl, session });
  return session;
}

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
  function post(url: string, session?: string, payload: unknown = {}, site = origin) {
    return server.inject({
      method: 'POST', url, payload: JSON.stringify(payload),
      headers: { origin: site, 'content-type': 'application/json', ...(session && { authorization: 'Bearer ' + session }) },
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
  async function readDiary(session: string, day?: string) {
    const result = await post(diary, session, { day });
    assert.equal(result.statusCode, 200);
    return result.json<DiaryGoals & {
      dayGoals: DiaryGoals | null; days: { goal: number | null }[]; plan: ReturnType<typeof getPlan>; visible: Visibility;
    }>();
  }
  return { post, login, sessionFor, invite, readDiary };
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
  memberToken(result);
  assert.equal(profileTimeZone(member), barnaul);
  assert.equal(profileTimeZone(owner), null);
  memberToken(await login(member, moscow));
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
  const session = memberToken(await login(member));
  assert.equal((await post(diary, session)).statusCode, 200);
  assert.equal((await post(admin, session)).statusCode, 403);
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
  const token = memberToken(results[winner]);
  assert.notEqual(token, sessions[winner]);
  assert.equal(memberToken(await post(accept, sessions[winner])), token);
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
  memberToken(await post(accept, valid, { id: alice, timeZone: moscow }));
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
  memberToken(await post(accept, a));
  memberToken(await post(accept, b));
  memberToken(await login(alice, moscow, second.code));
  const free = await sessionFor(bob, second.code);
  memberToken(await post(accept, free));
  assert.equal(profileTimeZone(alice), moscow);
  assert.equal(hasAccess(bob, policy), true);
});

test('отзыв после принятия запрещает повторный вход даже при наличии сохранённой зоны и старой сессии', async t => {
  const { post, login, invite, sessionFor } = client(t);
  const adminSession = await sessionFor(owner);
  const link = await invite(adminSession);
  const guestSession = await sessionFor(alice, link.code);
  const token = memberToken(await post(accept, guestSession));
  const another = memberToken(await login(alice));
  assert.equal((await post(goal, token, { goal: 1830 })).statusCode, 200);
  assert.equal((await post(diary, another)).json<{ goal: number }>().goal, 1830);
  assert.equal((await post(revoke(link.id), adminSession)).statusCode, 409);
  assert.equal(hasAccess(alice, policy), true);
  assert.equal((await post(revoke(link.id), adminSession, { usedBy: alice })).statusCode, 200);
  for (const session of [token, another]) {
    assert.equal((await post(diary, session)).statusCode, 403);
    for (const path of planEndpoints) assert.equal((await post(path, session, { goal: null })).statusCode, 403);
    assert.equal((await post(visibility, session, { visible: hidden })).statusCode, 403);
    assert.equal((await post(stepInput, session, { day: '2024-01-01', steps: 1 })).statusCode, 403);
  }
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
  assert.equal((await post(diary, adminSession)).statusCode, 401);
  assert.equal((await post(goal, adminSession, { goal: 1700 })).statusCode, 401);
  assert.equal((await post(accept, session)).statusCode, 401);
  t.mock.timers.tick(dayMs - 600_000 - 1000);
  const fresh = await sessionFor(bob, link.code);
  t.mock.timers.tick(1000);
  assert.equal((await post(accept, fresh)).statusCode, 409);
  assert.equal((await login(alice, moscow, link.code)).statusCode, 403);
  assert.equal(hasAccess(bob, policy), false);
});

test('дневник открывает только сеанс участника, в том числе сразу после подтверждения', async t => {
  const { post, invite, sessionFor } = client(t);
  const { code } = await invite(await sessionFor(owner));
  const payload = { initData: sign(alice, code), timeZone: barnaul };
  const preview = (await post(auth, undefined, payload)).json<{ session: string }>().session;
  for (const path of [diary, ...planEndpoints, visibility, stepInput]) {
    assert.equal((await post(path, undefined, { session: preview, goal: 1800 })).statusCode, 401);
    assert.equal((await post(path, preview, { goal: 1800 })).statusCode, 403);
  }
  const token = memberToken(await post(accept, preview));
  assert.notEqual(token, preview);
  assert.equal((await post(auth, undefined, payload)).statusCode, 401);
  assert.equal((await post(accept, token)).statusCode, 403);
  assert.equal((await post(admin, token)).statusCode, 403);
  for (const path of [diary, goal]) {
    assert.equal((await post(path, preview, { goal: 1800 })).statusCode, 403);
    assert.equal((await post(path, token, { goal: 1800 })).statusCode, 200);
  }
});

test('неделя заканчивается местным днём из профиля, чужие записи и поля запроса не влияют', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 31, 18, 20) });
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  const adminToken = await sessionFor(owner, undefined, moscow);
  const apple = { name: 'яблоко', amount: '100 г', kcal: 47.5, fat: 0, carbs: 11, protein: null, fiber: 2.4 };
  const tea = { name: 'чай', amount: null, kcal: 0, fat: null, carbs: null, protein: null };
  const latest = addEntry(member, 'текст из чата', [{ ...apple, details: { kind: 'estimate' } }, tea],
    new Date('2026-12-31T18:10:00Z'), 'new');
  const earlier = addEntry(member, 'запоздавшая запись', [apple], new Date('2026-12-31T17:15:00Z'), 'early');
  assert.ok(latest && earlier);
  addEntry(member, 'вчера', [tea], new Date('2026-12-31T16:30:00Z'), 'previous');
  addEntry(owner, 'чужая запись', [apple], new Date(), 'owner');
  const [first, second, third] = getDayFood(member, '2027-01-01');

  const res = await post(diary, token, { id: owner, userId: owner, timeZone: moscow });
  assert.equal(res.headers['cache-control'], 'no-store');
  const empty = { goal: null, foodCount: 0, kcal: 0, protein: 0, fat: 0, carbs: 0, fiber: 0,
    kcalKnown: 0, proteinKnown: 0, fatKnown: 0, carbsKnown: 0, fiberKnown: 0 };
  assert.deepEqual(res.json(), {
    today: '2027-01-01', timeZone: barnaul, goal: null, macroGoals: noMacros,
    fiberGoal: null, stepsGoal: null, visible: allVisible, steps: null,
    dayGoals: null, plan: { setup: 'new', revision: 0, latest: null, targetG: null, weightG: null, start: null,
      hasAnswers: false, suggestReview: false, settings: noSettings },
    days: [
      ...[26, 27, 28, 29, 30].map(day => ({ day: '2026-12-' + day, ...empty })),
      { day: '2026-12-31', ...empty, foodCount: 1, kcalKnown: 1, protein: null, fat: null, carbs: null, fiber: null },
      { day: '2027-01-01', goal: null, foodCount: 3, kcal: 95, protein: null, fat: 0, carbs: 22, fiber: 4.8,
        kcalKnown: 3, proteinKnown: 0, fatKnown: 2, carbsKnown: 2, fiberKnown: 2 },
    ],
    entries: [
      { id: latest.id, time: '01:10', food: [{ id: first.id, ...apple }, { id: second.id, ...tea }] },
      { id: earlier.id, time: '00:15', food: [{ id: third.id, ...apple }] },
    ],
  });
  const other = await post(diary, adminToken, { userId: member });
  assert.equal(other.json<{ days: DaySummary[] }>().days[6].kcal, 47.5);

  // Вторая сессия обновила профиль. Первая читает новый пояс, время вчерашнего чая остаётся барнаульским.
  await sessionFor(member, undefined, moscow);
  const changed = (await post(diary, token)).json<{
    today: string; timeZone: string; entries: { time: string }[]; days: DaySummary[];
  }>();
  assert.equal(changed.today, '2026-12-31');
  assert.equal(changed.timeZone, moscow);
  assert.equal(changed.days[6].foodCount, 1);
  assert.deepEqual(changed.entries.map(item => item.time), ['23:30']);
  assert.equal((await post(diary, token, { day: '2027-01-01' })).statusCode, 400);
});

test('статистика за 7, 30 и 90 местных дней использует цель каждого дня, включая сброс', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 31, 18, 20) });
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  await sessionFor(owner);
  const days = lastDays(91, '2027-01-01');
  const version = db.prepare('INSERT INTO goal_versions(user_id, effective_day, kcal_goal) VALUES (?, ?, ?)');
  version.run(member, days[0], 2000);
  version.run(member, days[50], 1900);
  version.run(member, days[75], null);
  version.run(owner, days[1], 3000);
  assert.equal((await post(goal, token, { goal: 2100 })).statusCode, 200);
  const item = { name: 'яблоко', amount: '100 г', kcal: 47, fat: 0, carbs: 11, protein: null };
  for (const index of [0, 1, 50, 61, 75, 90]) {
    addEntry(member, 'запись', [item], new Date(days[index] + 'T12:00:00+07:00'), 'day-' + index);
  }
  addEntry(owner, 'чужая запись', [item], new Date(days[61] + 'T12:00:00+07:00'), 'other');

  const expected = days.map((day, i) => ({
    day, kcal: [0, 1, 50, 61, 75, 90].includes(i) ? 47 : 0,
    goal: i < 50 ? 2000 : i < 75 ? 1900 : i < 90 ? null : 2100,
  }));
  for (const period of [7, 30, 90]) {
    const response = await post(diary, token, { period, userId: owner });
    assert.equal(response.statusCode, 200);
    const data = response.json<{ days: (DaySummary & { goal: number | null })[]; entries: unknown[] }>();
    assert.deepEqual(data.days.map(({ day, kcal, goal }) => ({ day, kcal, goal })), expected.slice(-period));
    assert.equal(data.entries.length, 1);
  }
  const past = (await post(diary, token, { period: 30, day: days[75] }))
    .json<{ days: DaySummary[]; dayGoals: DiaryGoals | null }>();
  assert.deepEqual(past.days.map(d => d.day), days.slice(46, 76));
  assert.equal(past.dayGoals, null);
});

test('период статистики нельзя передать произвольной длины или другого типа', async t => {
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  for (const period of [0, -7, 7.5, '7', 31, 91, 1e9, null, false, [30], {}]) {
    const invalid = await post(diary, token, { period });
    assert.equal(invalid.statusCode, 400);
    assert.deepEqual(invalid.json(), { error: 'period' });
  }
});

test('выбор давнего дня сохраняет прежнюю зону и неизвестные калории из старой базы', async t => {
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  db.prepare('INSERT INTO entries(id, user_id, day, created_at, text) VALUES (10, ?, ?, ?, ?)')
    .run(member, '2016-02-29', '2016-02-29T10:07:00.000Z', 'личное сообщение');
  db.prepare('INSERT INTO entries(id, user_id, day, created_at, text) VALUES (11, ?, ?, ?, ?)')
    .run(member, '2016-02-28', '2016-02-28T10:07:00.000Z', 'вчера');
  db.exec(`
    INSERT INTO food(id, entry_id, name, kcal) VALUES (42, 10, 'каша', NULL), (43, 10, 'сок', 150), (44, 11, 'суп', NULL);
  `);
  const response = await post(diary, token, { day: '2016-02-29' });
  const { days, entries } = response.json<{ days: DaySummary[]; entries: unknown[] }>();
  assert.equal(days[0].day, '2016-02-23');
  assert.equal(days[5].foodCount, 1);
  assert.equal(days[5].kcalKnown, 0);
  assert.equal(days[6].day, '2016-02-29');
  assert.equal(days[6].kcalKnown, 1);
  assert.equal(days[6].kcal, 150);
  assert.equal(days[6].foodCount, 2);
  const missing = { amount: null, protein: null, fat: null, carbs: null };
  assert.deepEqual(entries, [{ id: 10, time: '13:07', food: [
    { id: 42, name: 'каша', kcal: null, ...missing }, { id: 43, name: 'сок', kcal: 150, ...missing },
  ] }]);
  for (const body of [[], null, '2016-02-29']) assert.equal((await post(diary, token, body)).statusCode, 400);
  for (const day of ['2015-02-29', '2016-2-29', '2016-13-01', '2016-03-00', '2016-03-01T00:00Z', '', 1, [], null]) {
    const invalid = await post(diary, token, { day });
    assert.equal(invalid.statusCode, 400);
    assert.deepEqual(invalid.json(), { error: 'day' });
  }
});

test('цель принадлежит владельцу сеанса, переживает смену зоны, снимается только явным null', async t => {
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  for (const value of [1, 99_999, 2150]) {
    const saved = await post(goal, token, { goal: value, id: owner, userId: owner });
    assert.deepEqual(saved.json(), { goal: value });
  }
  for (const value of [undefined, 0, -1, 100_000, 1.5, '2000', true, {}, []]) {
    const invalid = await post(goal, token, { goal: value });
    assert.equal(invalid.statusCode, 400);
    assert.deepEqual(invalid.json(), { error: 'goal' });
  }
  const next = client(t);
  const fresh = await next.sessionFor(member, undefined, moscow);
  const adminToken = await next.sessionFor(owner);
  assert.equal((await next.post(diary, fresh)).json<{ goal: number }>().goal, 2150);
  assert.equal((await next.post(diary, adminToken)).json<{ goal: number | null }>().goal, null);
  assert.deepEqual((await next.post(goal, fresh, { goal: null })).json(), { goal: null });
  assert.equal((await post(diary, token)).json<{ goal: number | null }>().goal, null);
});

test('личные цели БЖУ сохраняются при смене зоны и при обновлении только калорий', async t => {
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  const adminToken = await sessionFor(owner);
  const macroGoals = { protein: 115, fat: 70, carbs: 210 };
  const saved = await post(goal, token, { goal: 1950, macroGoals, userId: owner });
  assert.deepEqual(saved.json(), { goal: 1950, macroGoals });
  const other = (await post(diary, adminToken)).json<{ macroGoals: MacroGoals }>();
  assert.deepEqual(other.macroGoals, noMacros);
  const next = client(t);
  const fresh = await next.sessionFor(member, undefined, moscow);
  const read = async () => {
    const response = await next.post(diary, fresh);
    const { goal, macroGoals } = response.json<{ goal: number | null; macroGoals: MacroGoals }>();
    return { goal, macroGoals };
  };
  assert.deepEqual(await read(), { goal: 1950, macroGoals });
  assert.deepEqual((await post(goal, token, { goal: null })).json(), { goal: null });
  assert.deepEqual(await read(), { goal: null, macroGoals });
  for (const values of [{ protein: 1, fat: null, carbs: 9999 }, noMacros]) {
    const update = { goal: null, macroGoals: values };
    assert.deepEqual((await post(goal, token, update)).json(), update);
    assert.deepEqual(await read(), update);
  }
});

test('неполный или неверный набор целей не изменяет ни калории, ни БЖУ', async t => {
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  const original = { goal: 1700, macroGoals: { protein: 95, fat: 60, carbs: null } };
  assert.deepEqual((await post(goal, token, original)).json(), original);
  const invalid = [
    null, [], {}, 120, '120', { protein: 100 }, { protein: null, fat: 50 }, { ...noMacros, other: 1 },
    ...['protein', 'fat', 'carbs'].flatMap(key => [0, -1, 1.5, 10_000, '70', true, {}, []]
      .map(value => ({ ...noMacros, [key]: value }))),
  ];
  for (const macroGoals of invalid) {
    const response = await post(goal, token, { goal: 1900, macroGoals });
    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), { error: 'goal' });
  }
  for (const value of [undefined, 0, '1900']) {
    assert.equal((await post(goal, token, { goal: value, macroGoals: noMacros })).statusCode, 400);
  }
  const current = (await post(diary, token)).json<{ goal: number; macroGoals: MacroGoals }>();
  assert.equal(current.goal, original.goal);
  assert.deepEqual(current.macroGoals, original.macroGoals);
});

test('новые цели меняются вместе, старые клиенты не стирают цели для клетчатки и шагов', async t => {
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  const goals = { goal: 1850, macroGoals: { protein: 80, fat: 60, carbs: 200 }, fiberGoal: 25, stepsGoal: 8500 };
  for (const values of [{ fiberGoal: 1, stepsGoal: 1 }, { fiberGoal: 9999, stepsGoal: 999999 }, goals]) {
    const update = { ...goals, ...values };
    assert.deepEqual((await post(goal, token, { ...update, userId: owner })).json(), update);
  }
  for (const bad of [0, -1, 0.1, '12', false, {}, [], undefined, 1_000_000]) {
    for (const field of ['fiberGoal', 'stepsGoal']) {
      const invalid = await post(goal, token, { ...goals, goal: null, [field]: bad });
      assert.equal(invalid.statusCode, 400);
      assert.deepEqual(invalid.json(), { error: 'goal' });
    }
  }
  assert.equal((await post(goal, token, { ...goals, fiberGoal: 10_000 })).statusCode, 400);
  assert.equal((await post(goal, token, { ...goals, macroGoals: undefined })).statusCode, 400);
  const read = async (session: string) => {
    const response = await post(diary, session);
    const { goal, macroGoals, fiberGoal, stepsGoal } = response.json<DiaryGoals>();
    return { goal, macroGoals, fiberGoal, stepsGoal };
  };
  assert.deepEqual(await read(token), goals);
  const empty = { goal: null, macroGoals: noMacros, fiberGoal: null, stepsGoal: null };
  assert.deepEqual(await read(await sessionFor(owner)), empty);
  for (const update of [{ goal: 1900 }, { goal: null, macroGoals: noMacros }, empty]) {
    assert.deepEqual((await post(goal, token, update)).json(), update);
    assert.deepEqual(await read(token), { ...goals, ...update });
  }
});

test('можно скрыть все показатели, сохранив собственные цели и введённые шаги', async t => {
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  const day = '2024-02-29';
  const goals = { goal: 2000, macroGoals: noMacros, fiberGoal: 30, stepsGoal: 10000 };
  await post(goal, token, goals);
  await post(stepInput, token, { day, steps: 5100 });
  const read = async (session: string) => (await post(diary, session, { day }))
    .json<DiaryGoals & { visible: Visibility; steps: number | null }>();
  const partial = { ...allVisible, kcal: false, fat: false, steps: false };
  for (const visible of [partial, hidden]) {
    assert.deepEqual((await post(visibility, token, { visible, userId: owner })).json(), { visible });
    const current = await read(await sessionFor(member, undefined, moscow));
    assert.deepEqual(current.visible, visible);
    assert.equal(current.goal, goals.goal);
    assert.equal(current.stepsGoal, goals.stepsGoal);
    assert.equal(current.fiberGoal, goals.fiberGoal);
    assert.equal(current.steps, 5100);
  }
  assert.deepEqual((await read(await sessionFor(owner))).visible, allVisible);
  for (const visible of [undefined, null, [], {}, true, { kcal: true }, { ...allVisible, extra: true },
    ...Object.keys(allVisible).map(key => ({ ...allVisible, [key]: 1 }))]) {
    assert.equal((await post(visibility, token, { visible })).statusCode, 400);
  }
  await post(goal, token, { ...goals, stepsGoal: null });
  assert.deepEqual((await read(token)).visible, hidden);
});

test('ручной ввод заменяет шаги только в выбранном дне своего дневника, ноль отличается от очистки', async t => {
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  const adminToken = await sessionFor(owner);
  const day = '2024-02-29';
  const previous = '2024-02-28';
  const read = async (session: string, day: string) =>
    (await post(diary, session, { day, userId: owner })).json<{ steps: number | null }>().steps;
  await post(stepInput, adminToken, { day, steps: 17 });
  await post(stepInput, token, { day: previous, steps: 250 });
  assert.equal(await read(token, day), null);
  for (const steps of [123, 123, 999999, 0, null, null]) {
    const result = await post(stepInput, token, { day, steps, userId: owner });
    assert.deepEqual(result.json(), { day, steps });
    assert.equal(await read(token, day), steps);
    assert.equal(await read(token, previous), 250);
    assert.equal(await read(adminToken, day), 17);
  }
});

test('для шагов обязательна корректная дата до местного сегодня включительно и целый итог или null', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 31, 18, 30) });
  const { sessionFor, post } = client(t);
  const token = await sessionFor(member);
  const day = '2027-01-01';
  assert.equal((await post(stepInput, token, { day, steps: 9 })).statusCode, 200);
  for (const steps of [undefined, -1, 1.5, 1_000_000, '1', false, [], {}]) {
    const response = await post(stepInput, token, { day, steps });
    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), { error: 'steps' });
  }
  await sessionFor(member, undefined, moscow);
  for (const invalid of [day, undefined, null, '2026-02-29', '2026-1-2', '2026-12-30T12:00Z', 123, []]) {
    const response = await post(stepInput, token, { day: invalid, timeZone: barnaul, steps: null });
    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), { error: 'day' });
  }
  await sessionFor(member);
  assert.equal((await post(diary, token)).json<{ steps: number }>().steps, 9);
});

const now = Date.UTC(2026, 11, 28, 18);
const today = '2026-12-29'; // Барнаул
const goals = { goal: 1900, macroGoals: { protein: 110, fat: 60, carbs: 230 }, fiberGoal: 28, stepsGoal: 8500 };
const form = { sex: 'f', age: 31, height: 171.5, weight: 75.25, level: 2, intent: 'keep' };
const initial = { ...goals, revision: 0, effectiveDay: today, answers: form, initialWeightG: 75250, targetG: 70000 };
const settings = { mode: 'keep', calorieSource: 'dri2023-v1', ratios: { protein: 217, fat: 330, carbs: 453 } };
const calculated = { ...initial, goal: 2540, macroGoals: { protein: 138, fat: 93, carbs: 288 }, settings };
const composition = { fatPercent: 30, day: today, method: 'scale' };
const measured = {
  ...initial, answers: { ...form, age: 40, height: 170, weight: 80, level: 0 }, composition,
  initialWeightG: 80000, goal: 2390, macroGoals: noMacros, settings: { ...settings, calorieSource: 'dri2023-fm-v1', ratios: null },
};

test('замер связан с весом анкеты и доступен только автору при явном чтении ответов', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  const other = await sessionFor(owner);
  const saved = await post(goal, token, { ...measured, userId: owner });
  assert.equal(saved.statusCode, 200);
  assert.deepEqual(saved.json(), { ...goals, goal: measured.goal, macroGoals: noMacros });
  const state = await readDiary(token);
  assert.deepEqual(state.plan.settings, measured.settings);
  assert.doesNotMatch(JSON.stringify(state), /fatPercent|composition|scale/);
  assert.deepEqual((await post(answers, other, { userId: member })).json(), { answers: null });
  assert.deepEqual((await post(answers, await sessionFor(member))).json(), { answers: measured.answers, composition });
  assert.equal((await post(weight, token, { day: today, revision: 1, weightG: 76000 })).statusCode, 200);
  assert.equal((await readDiary(token)).plan.suggestReview, true);
  assert.deepEqual((await post(weights, token)).json(), { entries: [{ day: today, weightG: 76000 }] });
  assert.deepEqual((await post(answers, token)).json(), { answers: measured.answers, composition });
  assert.equal((await post(setup, token, { action: 'forget', revision: 2 })).statusCode, 200);
  assert.deepEqual((await post(answers, token)).json(), { answers: null });
  assert.equal(db.prepare('SELECT goal_answers FROM user_profiles WHERE user_id = ?').get(member)?.goal_answers, null);
  assert.deepEqual((await readDiary(token)).plan.settings, measured.settings);
});

test('правка цели сохраняет замер, замена анкеты требует явного решения о замере', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  assert.equal((await post(goal, token, measured)).statusCode, 200);
  const update = { ...goals, goal: measured.goal, macroGoals: noMacros, stepsGoal: 6000 };
  assert.equal((await post(goal, token, update)).statusCode, 200);
  assert.equal((await post(goal, token, { ...update, revision: 2, effectiveDay: today, settings: measured.settings })).statusCode, 200);
  const before = await readDiary(token);
  for (const patch of [
    { ...initial, revision: 3 }, { ...calculated, revision: 3 }, { ...calculated, composition: null, revision: 2 },
    { ...measured, revision: 3, answers: { ...measured.answers, weight: 79 }, composition: undefined },
  ]) {
    assert.equal((await post(goal, token, patch)).statusCode, 409);
  }
  assert.deepEqual(await readDiary(token), before);
  assert.deepEqual((await post(answers, token)).json(), { answers: measured.answers, composition });
  assert.equal((await post(goal, token, { ...calculated, revision: 3, composition: null })).statusCode, 200);
  assert.deepEqual((await post(answers, token)).json(), { answers: form });
  assert.equal((await post(goal, token, { ...calculated, revision: 4, composition })).statusCode, 200);
  assert.deepEqual((await post(answers, token)).json(), { answers: form, composition });
  assert.equal((await post(goal, token, { ...calculated, revision: 5, answers: null })).statusCode, 200);
  assert.deepEqual((await post(answers, token)).json(), { answers: null });
});

test('состав тела можно учесть при расчёте без хранения замера или всей анкеты', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  const privatePlan = { ...measured, initialWeightG: undefined, targetG: undefined, composition: undefined };
  assert.equal((await post(goal, token, { ...privatePlan, answers: undefined })).statusCode, 200);
  assert.deepEqual((await post(answers, token)).json(), { answers: null });
  assert.equal((await post(goal, token, { ...privatePlan, revision: 1 })).statusCode, 200);
  assert.deepEqual((await post(answers, token)).json(), { answers: measured.answers });
  assert.deepEqual((await readDiary(token)).plan.settings, measured.settings);
  assert.deepEqual((await post(weights, token)).json(), { entries: [] });
});

test('некорректный замер или расчёт не изменяет план, анкету и историю', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  const before = await readDiary(token);
  for (const patch of [
    { answers: undefined }, { answers: null }, { settings: undefined },
    { answers: undefined, composition: null }, { answers: { ...measured.answers, composition } },
    { composition: { ...composition, day: '2026-12-30' } }, { composition: { ...composition, day: '2026-02-29' } },
    { composition: { ...composition, fatPercent: 100 } }, { composition: { ...composition, note: 'extra' } },
    { composition: { ...composition, method: 'estimate' } }, { composition: { ...composition, method: 'unknown' } },
    { goal: measured.goal + 10 }, { settings: { ...measured.settings, calorieSource: 'dri2023-v1' } },
    { settings: { ...measured.settings, mode: 'gain' }, composition: undefined },
    { answers: { ...measured.answers, weight: 40 }, composition: undefined },
  ]) {
    const response = await post(goal, token, { ...measured, ...patch });
    assert.equal(response.statusCode, 400, JSON.stringify(patch));
    assert.doesNotMatch(response.body, /fatPercent|composition/);
  }
  assert.deepEqual(await readDiary(token), before);
  assert.deepEqual((await post(answers, token)).json(), { answers: null });
  assert.equal(db.prepare('SELECT count(*) n FROM goal_versions').get()?.n, 0);
});

test('режим, доли и цель по весу независимы от удаления анкеты, сегодняшние нормы не меняют вчерашние', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const first = await sessionFor(member);
  const other = await sessionFor(owner);
  assert.equal((await post(goal, first, calculated)).statusCode, 200);
  assert.deepEqual((await readDiary(other)).plan.settings, noSettings);
  assert.equal((await post(setup, first, { action: 'forget', revision: 1 })).statusCode, 200);
  const previous = await readDiary(await sessionFor(member));
  assert.deepEqual(previous.plan.settings, settings);
  assert.deepEqual((await post(answers, first)).json(), { answers: null });
  assert.equal(previous.plan.hasAnswers, false);
  assert.equal(previous.plan.targetG, 70000);
  assert.deepEqual(previous.plan.start, { day: today, weightG: 75250 });
  assert.deepEqual(previous.dayGoals, { ...goals, goal: calculated.goal, macroGoals: calculated.macroGoals });

  t.mock.timers.tick(dayMs);
  const second = await sessionFor(member);
  const changed = { ...calculated, revision: 2, effectiveDay: '2026-12-30', goal: 2290,
    answers: undefined, targetG: undefined, initialWeightG: undefined,
    macroGoals: { protein: 124, fat: 84, carbs: 260 }, settings: { ...settings, mode: 'lose' } };
  assert.equal((await post(goal, second, { ...changed, effectiveDay: today })).statusCode, 409);
  assert.equal((await post(goal, second, changed)).statusCode, 200);
  assert.equal((await post(goal, second, changed)).statusCode, 409);
  const current = await readDiary(second);
  assert.deepEqual(current.plan.settings, changed.settings);
  assert.equal(current.plan.hasAnswers, false);
  assert.deepEqual(current.plan.start, previous.plan.start);
  assert.equal(current.plan.targetG, previous.plan.targetG);
  assert.deepEqual((await readDiary(second, today)).dayGoals, previous.dayGoals);
  assert.deepEqual((await post(weights, second)).json(), { entries: [previous.plan.start] });

  const clear = { goal: null, macroGoals: noMacros, fiberGoal: null, stepsGoal: null, settings: noSettings,
    revision: 3, effectiveDay: changed.effectiveDay };
  assert.equal((await post(goal, second, clear)).statusCode, 200);
  const cleared = await readDiary(second);
  assert.equal(cleared.dayGoals, null);
  assert.deepEqual(cleared.plan.settings, noSettings);
  assert.equal(cleared.plan.targetG, previous.plan.targetG);
  assert.deepEqual((await readDiary(second, today)).dayGoals, previous.dayGoals);
});

test('старый редактор меняет шаги без потери долей, но не может рассогласовать калории и БЖУ', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  const update = { ...goals, goal: calculated.goal, macroGoals: calculated.macroGoals, stepsGoal: 6000 };
  assert.equal((await post(goal, token, calculated)).statusCode, 200);
  assert.equal((await post(goal, token, update)).statusCode, 200);
  const current = await readDiary(token);
  assert.deepEqual(current.dayGoals, update);
  assert.deepEqual(current.plan.settings, settings);
  for (const patch of [{ goal: 2300 }, { ...update, macroGoals: noMacros }, { ...initial, revision: 2 }]) {
    assert.equal((await post(goal, token, patch)).statusCode, 409);
  }
  assert.deepEqual(await readDiary(token), current);
  const manual = { ...noSettings, mode: 'gain', calorieSource: 'manual' };
  assert.equal((await post(goal, token, { ...initial, revision: 2, settings: manual })).statusCode, 200);
  assert.deepEqual((await readDiary(token)).plan.settings, manual);
  assert.deepEqual((await post(answers, token)).json(), { answers: form });
});

test('изменение только БЖУ сохраняет неизвестный источник прежней нормы, изменение калорий требует источник', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  assert.equal((await post(goal, token, initial)).statusCode, 200);
  const update = { ...goals, revision: 1, effectiveDay: today, settings: noSettings, macroGoals: noMacros };
  assert.equal((await post(goal, token, update)).statusCode, 200);
  assert.deepEqual((await readDiary(token)).plan.settings, noSettings);
  assert.equal((await post(goal, token, { ...update, revision: 2, goal: 1800 })).statusCode, 400);
});

test('неполные и противоречивые настройки отклоняются до записи профиля и снимка целей', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  const before = await readDiary(token);
  for (const bad of [null, {}, false, { ...settings, age: 31 }, { ...settings, mode: 'other' },
    { ...settings, mode: null }, { ...settings, calorieSource: 'model' }, { ...settings, mode: 'lose' },
    { ...settings, ratios: { ...settings.ratios, fat: 329 } }, { ...settings, ratios: null, calorieSource: null }]) {
    assert.equal((await post(goal, token, { ...calculated, settings: bad })).statusCode, 400);
  }
  for (const patch of [{ goal: null }, { goal: 2541, settings: { ...settings, ratios: null } }, { macroGoals: noMacros },
    { answers: { ...form, weight: 150 } }, { macroGoals: { ...calculated.macroGoals, carbs: 290 } },
    { revision: undefined }, { effectiveDay: undefined }]) {
    assert.equal((await post(goal, token, { ...calculated, ...patch })).statusCode, 400);
  }
  assert.equal((await post(goal, token, { ...goals, settings })).statusCode, 400);
  assert.deepEqual(await readDiary(token), before);
  assert.equal(db.prepare('SELECT count(*) n FROM goal_versions').get()?.n, 0);
});

test('пропуск переживает новый вход, не меняет чужой профиль, очистка целей не повторяет анкету', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const first = await sessionFor(member);
  const adminToken = await sessionFor(owner);
  assert.deepEqual((await post(setup, first, { action: 'skip', revision: 0, userId: owner })).json(), { ok: true });
  const second = await sessionFor(member);
  assert.equal((await readDiary(second)).plan.setup, 'skipped');
  assert.equal((await readDiary(adminToken)).plan.setup, 'new');
  assert.equal((await post(goal, second, { ...initial, revision: 1 })).statusCode, 200);
  assert.equal((await readDiary(first)).plan.setup, 'done');
  assert.equal((await post(setup, first, { action: 'skip', revision: 0 })).statusCode, 409);
  const removed = { goal: null, macroGoals: noMacros, fiberGoal: null, stepsGoal: null };
  await post(goal, first, removed);
  const cleared = await readDiary(second);
  assert.equal(cleared.plan.setup, 'done');
  assert.equal(cleared.dayGoals, null);
  assert.equal(cleared.plan.weightG, initial.initialWeightG);
  assert.equal(cleared.plan.suggestReview, false);
});

test('анкета доступна только автору по запросу, удаляется независимо от целей и измерений', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  const other = await sessionFor(owner);
  const saved = await post(goal, token, { ...initial, userId: owner });
  assert.deepEqual(saved.json(), goals);
  const state = await readDiary(token);
  const point = { day: today, weightG: 75250 };
  assert.deepEqual(state.plan, { setup: 'done', revision: 1, hasAnswers: true, suggestReview: false,
    weightG: 75250, latest: point, start: point, targetG: 70000, settings: noSettings });
  assert.ok(!JSON.stringify(state).includes('"intent"'));
  assert.deepEqual((await post(answers, token)).json(), { answers: form });
  assert.deepEqual((await post(answers, other, { userId: member })).json(), { answers: null });
  assert.deepEqual((await post(weights, other, { userId: member })).json(), { entries: [] });
  assert.equal((await readDiary(other)).plan.latest, null);
  assert.equal((await post(setup, token, { action: 'forget', revision: 1 })).statusCode, 200);
  assert.deepEqual((await post(answers, token)).json(), { answers: null });
  const afterForget = await readDiary(token);
  assert.deepEqual(afterForget.plan, { ...state.plan, revision: 2, hasAnswers: false });
  assert.deepEqual(afterForget.dayGoals, goals);
  assert.equal((await post(goal, token, { ...initial, revision: 2 })).statusCode, 200);
  assert.equal((await post(goal, token, { ...goals, revision: 3, effectiveDay: today, answers: null })).statusCode, 200);
  assert.deepEqual((await post(answers, token)).json(), { answers: null });
});

test('версия плана действует с местной даты до следующей, правка в тот же день заменяет её, отмена сохраняет прошлое', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const first = await sessionFor(member);
  await post(goal, first, initial);
  assert.equal((await readDiary(first, '2026-12-28')).dayGoals, null);
  const changed = { ...goals, goal: 2000 };
  assert.deepEqual((await post(goal, first, { goal: 2000 })).json(), { goal: 2000 });
  assert.deepEqual((await readDiary(first)).dayGoals, changed);
  assert.equal(db.prepare('SELECT count(*) n FROM goal_versions').get()?.n, 1);
  t.mock.timers.tick(2 * dayMs);
  const second = await sessionFor(member);
  assert.equal((await post(goal, second, { ...initial, revision: 2 })).statusCode, 409);
  assert.deepEqual((await readDiary(second)).dayGoals, changed);
  assert.equal((await post(goal, second, { ...goals, revision: 2, effectiveDay: '2026-12-31' })).statusCode, 200);
  const current = await readDiary(second);
  assert.deepEqual(current.dayGoals, goals);
  assert.deepEqual(current.days.map(d => d.goal), [null, null, null, null, 2000, 2000, 1900]);
  assert.equal(current.plan.weightG, null);
  assert.equal(current.plan.latest?.day, today);
  assert.deepEqual((await readDiary(second, '2026-12-30')).dayGoals, changed);
  assert.equal((await readDiary(second, '2026-12-30')).goal, 1900);
  assert.deepEqual((await post(answers, second)).json(), { answers: form });
  t.mock.timers.tick(8 * dayMs);
  const third = await sessionFor(member);
  await post(goal, third, { goal: null, macroGoals: noMacros, fiberGoal: null, stepsGoal: null });
  assert.deepEqual((await readDiary(third)).days.map(d => d.goal), [1900, 1900, 1900, 1900, 1900, 1900, null]);
  assert.deepEqual((await readDiary(third, '2027-01-07')).dayGoals, goals);
  assert.equal((await readDiary(third)).dayGoals, null);
});

test('старая ревизия и смена местной даты блокируют устаревшие правки, повторы не восстанавливают старый план', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const first = await sessionFor(member);
  const next = await sessionFor(member, undefined, moscow);
  assert.equal((await post(goal, first, initial)).statusCode, 409);
  assert.equal((await post(weight, first, { revision: 0, day: today, weightG: 50000 })).statusCode, 400);
  assert.equal((await readDiary(first)).plan.revision, 0);
  const previous = { ...initial, effectiveDay: '2026-12-28' };
  assert.equal((await post(goal, next, previous)).statusCode, 200);
  for (const [path, body] of [
    [goal, previous], [target, { revision: 0, targetG: null }], [weight, { revision: 0, day: '2026-12-28', weightG: 70000 }],
    [setup, { action: 'forget', revision: 0 }],
  ] as const) {
    const result = await post(path, first, body);
    assert.equal(result.statusCode, 409);
    assert.deepEqual(result.json(), { error: 'changed' });
  }
  assert.equal((await post(goal, next, { goal: 2100 })).statusCode, 200);
  assert.equal((await post(goal, next, previous)).statusCode, 409);
  assert.deepEqual((await readDiary(first)).dayGoals, { ...goals, goal: 2100 });
  assert.equal((await readDiary(first)).plan.revision, 2);
});

test('при переходе в предыдущую дату сохраняются сегодняшние цели без переноса измерений и истории', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  assert.equal((await post(goal, token, initial)).statusCode, 200);
  await sessionFor(member, undefined, moscow);
  const local = await readDiary(token);
  assert.deepEqual(local.dayGoals, goals);
  assert.deepEqual(local.days.map(d => d.goal), [null, null, null, null, null, null, goals.goal]);
  assert.equal(local.plan.weightG, null);
  assert.equal(local.plan.latest, null);
  assert.equal((await readDiary(token, '2026-12-27')).dayGoals, null);
  await sessionFor(member);
  assert.equal((await readDiary(token, '2026-12-28')).dayGoals, null);
  assert.equal((await readDiary(token)).plan.weightG, initial.initialWeightG);
});

test('измерения в граммах независимы от плана, в списке только 90 последних календарных дней', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  const [outside, oldest] = lastDays(91, today);
  const yesterday = '2026-12-28';
  let revision = 0;
  const measure = async (day: string, weightG: number | null) => {
    const res = await post(weight, token, { revision: revision++, day, weightG, userId: owner });
    assert.deepEqual(res.json(), { ok: true });
  };
  const setTarget = async (targetG: number | null) => {
    assert.deepEqual((await post(target, token, { revision: revision++, targetG })).json(), { ok: true });
  };
  await setTarget(70000);
  assert.equal((await readDiary(token)).plan.start, null);
  await measure(outside, 82250);
  assert.deepEqual((await readDiary(token)).plan.start, { day: outside, weightG: 82250 });
  await measure(yesterday, 79500);
  await measure(oldest, 80000);
  await setTarget(75000);
  await measure(today, 79250);
  await measure(yesterday, 79750);
  const point = { day: yesterday, weightG: 79750 };
  const last = { day: today, weightG: 79250 };
  assert.deepEqual((await post(weights, token)).json(), { entries: [{ day: oldest, weightG: 80000 }, point, last] });
  const entry = await readDiary(token, yesterday);
  assert.equal(entry.plan.weightG, point.weightG);
  assert.deepEqual(entry.plan.latest, last);
  assert.deepEqual(entry.plan.start, point);
  await measure(yesterday, null);
  assert.deepEqual((await readDiary(token)).plan.start, last);
  await measure(today, null);
  assert.equal((await readDiary(token)).plan.start, null);
  await setTarget(null);
  assert.equal((await readDiary(token)).plan.targetG, null);
  assert.equal((await readDiary(token)).dayGoals, null);
  assert.equal((await readDiary(token, outside)).plan.weightG, 82250);
  assert.equal(db.prepare('SELECT count(*) n FROM goal_versions').get()?.n, 0);
});

test('подсказка при изменении веса на 3 кг не меняет цели и не повторяется после отказа до нового изменения', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  let token = await sessionFor(member);
  await post(goal, token, initial);
  let revision = 1;
  async function measure(day: string, weightG: number, suggest: boolean) {
    assert.equal((await post(weight, token, { revision: revision++, day, weightG })).statusCode, 200);
    const diaryState = await readDiary(token);
    assert.equal(diaryState.plan.suggestReview, suggest);
    assert.deepEqual(diaryState.dayGoals, goals);
  }
  await measure(today, 72260, false);
  await measure(today, 72250, true);
  assert.equal((await post(setup, token, { revision: revision++, action: 'dismiss' })).statusCode, 200);
  assert.equal((await readDiary(token)).plan.suggestReview, false);
  t.mock.timers.tick(dayMs);
  token = await sessionFor(member);
  const tomorrow = '2026-12-30';
  await measure(tomorrow, 69260, false);
  await measure(tomorrow, 69250, true);
  assert.equal((await post(setup, token, { revision: revision++, action: 'dismiss' })).statusCode, 200);
  assert.equal((await readDiary(token)).plan.suggestReview, false);
  await measure(tomorrow, 78250, true);
  assert.equal((await post(goal, token, { ...goals, effectiveDay: tomorrow, revision: revision++,
    answers: { ...form, weight: 78.25 } })).statusCode, 200);
  assert.equal((await readDiary(token)).plan.suggestReview, false);
  await measure(tomorrow, 81250, true);
  await post(setup, token, { revision: revision++, action: 'forget' });
  assert.equal((await readDiary(token)).plan.suggestReview, false);
});

test('ручной режим совместим с прежними настройками видимости без веса', async t => {
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  await post(visibility, token, { visible: hidden });
  const old = { kcal: true, fat: true, protein: true, carbs: true, steps: true, fiber: true };
  assert.deepEqual((await post(visibility, token, { visible: old })).json(), { visible: old });
  assert.deepEqual((await readDiary(token)).visible, { ...old, weight: false });
});

test('некорректные данные не изменяют ни вес, ни цели, ни анкету', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  const original = await readDiary(token);
  for (const grams of [0, -1000, 990, 1_000_000, 70000.5, 75101, '75000', [], true]) {
    assert.equal((await post(goal, token, { ...initial, initialWeightG: grams })).statusCode, 400);
    assert.equal((await post(goal, token, { ...initial, targetG: grams })).statusCode, 400);
    assert.equal((await post(weight, token, { revision: 0, day: today, weightG: grams })).statusCode, 400);
    assert.equal((await post(target, token, { revision: 0, targetG: grams })).statusCode, 400);
  }
  for (const bad of [false, 'text', {}, [], { ...form, age: 18 }, { ...form, secret: 'x' }]) {
    assert.equal((await post(goal, token, { ...initial, answers: bad })).statusCode, 400);
  }
  for (const revision of [-1, 0.1, '0', null, undefined]) {
    assert.equal((await post(goal, token, { ...initial, revision })).statusCode, 400);
    assert.equal((await post(setup, token, { action: 'skip', revision })).statusCode, 400);
  }
  for (const effectiveDay of ['2026-02-29', '2026-2-2', undefined]) {
    assert.equal((await post(goal, token, { ...initial, effectiveDay })).statusCode, 400);
  }
  assert.deepEqual(await readDiary(token), original);
});

test('сбой записи измерения откатывает цели, анкету, историю, ревизию и допускает повтор', async t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const { sessionFor, post, readDiary } = client(t);
  const token = await sessionFor(member);
  const before = await readDiary(token);
  db.exec(`CREATE TEMP TRIGGER fail_weight BEFORE INSERT ON weight_entries
    BEGIN SELECT RAISE(ABORT, 'test'); END;`);
  try {
    assert.equal((await post(goal, token, calculated)).statusCode, 500);
    assert.equal((await post(goal, token, measured)).statusCode, 500);
  } finally { db.exec('DROP TRIGGER fail_weight'); }
  assert.deepEqual(await readDiary(token), before);
  assert.deepEqual((await post(answers, token)).json(), { answers: null });
  assert.equal(db.prepare('SELECT count(*) n FROM goal_versions').get()?.n, 0);
  assert.equal((await post(goal, token, initial)).statusCode, 200);
  assert.deepEqual((await readDiary(token)).dayGoals, goals);
});
