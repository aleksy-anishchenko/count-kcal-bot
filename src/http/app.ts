import { randomBytes } from 'node:crypto';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { hasAccess, type AccessPolicy } from '../access.ts';
import { getDayEntries, getDaySummaries } from '../db/entries.ts';
import { acceptInvite, createInvite, listInvites, pendingInvite, previewInvite, revokeInvite } from '../db/invites.ts';
import {
  claimLogin, getUserProfile, isTimeZone, metrics, profileTimeZone, saveGoals, saveUserTimeZone, saveVisibility,
  type DiaryGoals, type GoalUpdate, type MacroGoals, type Visibility,
} from '../db/profiles.ts';
import { getDaySteps, saveDaySteps } from '../db/steps.ts';
import { dayKey, formatTime, isDayKey, lastDays } from '../utils/days.ts';
import { MAX_AGE_SECONDS, verifyTelegramInitData } from './telegram.ts';

type Options = {
  botUsername: string;
  botToken: string;
  policy: AccessPolicy;
  hasMainApp?: boolean;
  dist?: string;
};

type Session = { id: number; zone: string; until: number; inviteHash?: string; readyToken?: string };

function isGoal(value: unknown, max: number): value is number | null {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max);
}

function isMacroGoals(value: unknown): value is MacroGoals {
  return value !== null && typeof value === 'object' && Object.keys(value).length === 3
    && 'protein' in value && isGoal(value.protein, 9_999)
    && 'fat' in value && isGoal(value.fat, 9_999)
    && 'carbs' in value && isGoal(value.carbs, 9_999);
}

type GoalBody = Partial<Record<keyof DiaryGoals, unknown>>;

function parseGoals({ goal, macroGoals, fiberGoal, stepsGoal }: GoalBody): GoalUpdate | null {
  if (!isGoal(goal, 99_999)) return null;
  if (macroGoals === undefined && fiberGoal === undefined && stepsGoal === undefined) return { goal };
  if (!isMacroGoals(macroGoals)) return null;
  if (fiberGoal === undefined && stepsGoal === undefined) return { goal, macroGoals };
  if (!isGoal(fiberGoal, 9_999) || !isGoal(stepsGoal, 999_999)) return null;
  return { goal, macroGoals, fiberGoal, stepsGoal };
}

function isVisibility(value: unknown): value is Visibility {
  return value !== null && typeof value === 'object' && Object.keys(value).length === metrics.length
    && metrics.every(key => Object.hasOwn(value, key))
    && Object.values(value).every(flag => typeof flag === 'boolean');
}

// Браузер держит случайный ключ в памяти только до закрытия страницы.
// После перезапуска процесса для нового сеанса придётся заново открыть Mini App.
function createSessions() {
  const sessions = new Map<string, Session>();
  function open(id: number, zone: string, inviteHash?: string) {
    const now = Date.now();
    for (const [key, record] of sessions) {
      if (record.until > now && sessions.size < 1000) break;
      sessions.delete(key);
    }
    const token = randomBytes(32).toString('base64url');
    sessions.set(token, { id, zone, inviteHash, until: now + 600_000 });
    return token;
  }
  function read(request: FastifyRequest) {
    const token = /^Bearer ([\w-]{43})$/.exec(request.headers.authorization ?? '')?.[1];
    const record = token && sessions.get(token);
    return record && record.until > Date.now() ? record : null;
  }
  return { open, read };
}

export function createMiniAppServer({ botUsername, botToken, policy, dist, hasMainApp = true }: Options) {
  if (!policy.miniAppUrl) throw new Error('Для Mini App нужен MINI_APP_URL');
  const app = Fastify({ logger: false, bodyLimit: 20 * 1024, requestTimeout: 15_000 });
  const sessions = createSessions();
  const chatUrl = 'https://t.me/' + botUsername;
  const ownerId = policy.ownerId;

  // Приглашение можно только подтвердить. Отзыв доступа действует и на уже открытый дневник.
  function memberSession(request: FastifyRequest, reply: FastifyReply) {
    const session = sessions.read(request);
    if (!session) void reply.code(401).send({ error: 'auth' });
    else if (session.inviteHash || !hasAccess(session.id, policy)) void reply.code(403).send({ error: 'private' });
    else return session;
    return null;
  }

  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Content-Security-Policy', "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; object-src 'none'; base-uri 'none'");
    if (request.method === 'POST' && request.headers.origin && request.headers.origin !== policy.miniAppUrl) {
      return reply.code(403).send({ error: 'origin' });
    }
  });
  app.setErrorHandler((error, _request, reply) => {
    const status = error instanceof Error && 'statusCode' in error ? Number(error.statusCode) : 500;
    if (status >= 400 && status < 500) return reply.code(status).send({ error: 'request' });
    console.error('Ошибка Mini App', error instanceof Error ? error.name : 'unknown');
    return reply.code(500).send({ error: 'server' });
  });
  if (dist) app.register(fastifyStatic, { root: dist, cacheControl: false, index: 'index.html' });

  app.post<{ Body: { initData?: string; timeZone?: string } }>('/api/auth/telegram', (request, reply) => {
    const { initData, timeZone } = request.body ?? {};
    const identity = initData && verifyTelegramInitData(initData, botToken);
    if (!identity) return reply.code(401).send({ error: 'auth' });
    if (!isTimeZone(timeZone)) return reply.code(400).send({ error: 'timeZone' });
    const { id, startParam, hash, authDate } = identity;
    const claim = () => claimLogin(hash, authDate + MAX_AGE_SECONDS);
    if (!hasAccess(id, policy)) {
      // Кнопка в чате не передаёт start_param. Если он подписан, проверяем только его.
      const direct = startParam !== undefined;
      const invite = ownerId && (direct ? previewInvite(ownerId, startParam) : pendingInvite(ownerId, id));
      if (!invite) return reply.code(403).send({ error: direct ? 'invite' : 'private', id });
      if (!claim()) return reply.code(401).send({ error: 'auth' });
      return { status: 'invited', expires: invite.expires, session: sessions.open(id, timeZone, invite.hash) };
    }
    if (!claim()) return reply.code(401).send({ error: 'auth' });
    saveUserTimeZone(id, timeZone);
    const admin = id === ownerId ? { invites: listInvites(id) } : {};
    return { status: 'ready', chatUrl, session: sessions.open(id, timeZone), ...admin };
  });

  app.post('/api/invites/accept', (request, reply) => {
    const session = sessions.read(request);
    if (!session) return reply.code(401).send({ error: 'auth' });
    if (!ownerId || !session.inviteHash) return reply.code(403).send({ error: 'invite' });
    // Повтор после потери ответа не выдаёт доступ другому человеку и не расходует вторую ссылку.
    if (!hasAccess(session.id, policy) && !acceptInvite(ownerId, session.inviteHash, session.id, session.zone)) {
      return reply.code(409).send({ error: 'invite' });
    }
    session.readyToken ??= sessions.open(session.id, session.zone);
    return { status: 'ready', chatUrl, session: session.readyToken };
  });

  app.post<{ Body: { day?: unknown } }>('/api/diary', (request, reply) => {
    const session = memberSession(request, reply);
    if (!session) return reply;
    const body = request.body;
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body))) {
      return reply.code(400).send({ error: 'request' });
    }
    const profile = getUserProfile(session.id);
    if (!profile) return reply.code(403).send({ error: 'private' });
    const { timeZone, goal, macroGoals, fiberGoal, stepsGoal, visible } = profile;
    const today = dayKey(new Date(), timeZone);
    const { day = today } = body ?? {};
    if (!isDayKey(day) || day > today) return reply.code(400).send({ error: 'day' });

    const days = getDaySummaries(session.id, lastDays(7, day));
    const entries = getDayEntries(session.id, day).map(({ id, createdAt, timeZone, food }) => ({
      id, time: formatTime(new Date(createdAt), timeZone ?? undefined), food,
    }));
    const steps = getDaySteps(session.id, day);
    return { today, timeZone, goal, macroGoals, fiberGoal, stepsGoal, visible, steps, days, entries };
  });

  app.post<{ Body: GoalBody }>('/api/diary/goal', (request, reply) => {
    const session = memberSession(request, reply);
    if (!session) return reply;
    const update = parseGoals(request.body ?? {});
    if (!update) return reply.code(400).send({ error: 'goal' });
    if (!saveGoals(session.id, update)) return reply.code(403).send({ error: 'private' });
    return update;
  });

  app.post<{ Body: { visible?: unknown } }>('/api/diary/visibility', (request, reply) => {
    const session = memberSession(request, reply);
    if (!session) return reply;
    const visible = request.body?.visible;
    if (!isVisibility(visible)) return reply.code(400).send({ error: 'visible' });
    if (!saveVisibility(session.id, visible)) return reply.code(403).send({ error: 'private' });
    return { visible };
  });

  app.post<{ Body: { day?: unknown; steps?: unknown } }>('/api/diary/steps', (request, reply) => {
    const session = memberSession(request, reply);
    if (!session) return reply;
    const timeZone = profileTimeZone(session.id);
    if (!timeZone) return reply.code(403).send({ error: 'private' });
    const { day, steps } = request.body ?? {};
    if (!isDayKey(day) || day > dayKey(new Date(), timeZone)) return reply.code(400).send({ error: 'day' });
    if (steps !== null && (typeof steps !== 'number' || !Number.isInteger(steps) || steps < 0 || steps > 999_999)) {
      return reply.code(400).send({ error: 'steps' });
    }
    saveDaySteps(session.id, day, steps);
    return { day, steps };
  });

  app.post('/api/admin/invites', (request, reply) => {
    const session = memberSession(request, reply);
    if (!session) return reply;
    if (session.id !== ownerId) return reply.code(403).send({ error: 'private' });
    const link = createInvite(ownerId);
    const url = chatUrl + (hasMainApp ? '?startapp=' : '?start=') + link.code;
    return { url, id: link.id, invites: listInvites(ownerId) };
  });

  app.post<{ Params: { id: string }; Body: { usedBy?: number | null } }>('/api/admin/invites/:id/revoke', (request, reply) => {
    const session = memberSession(request, reply);
    if (!session) return reply;
    if (session.id !== ownerId) return reply.code(403).send({ error: 'private' });
    const id = Number(request.params.id);
    const expected = request.body?.usedBy ?? null;
    if (expected !== null && (!Number.isSafeInteger(expected) || expected < 1)) return reply.code(400).send({ error: 'request' });
    if (!Number.isSafeInteger(id) || id < 1 || !revokeInvite(ownerId, id, expected)) {
      return reply.code(409).send({ error: 'changed' });
    }
    return { invites: listInvites(ownerId) };
  });

  return app;
}
