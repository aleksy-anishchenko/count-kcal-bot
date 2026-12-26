import { randomBytes } from 'node:crypto';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyRequest } from 'fastify';
import { hasAccess, type AccessPolicy } from '../access.ts';
import { acceptInvite, createInvite, listInvites, pendingInvite, previewInvite, revokeInvite } from '../db/invites.ts';
import { claimLogin, isTimeZone, saveUserTimeZone } from '../db/profiles.ts';
import { MAX_AGE_SECONDS, verifyTelegramInitData } from './telegram.ts';

type Options = {
  botUsername: string;
  botToken: string;
  policy: AccessPolicy;
  hasMainApp?: boolean;
  dist?: string;
};

type Session = { id: number; zone: string; until: number; inviteHash?: string };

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
    const admin = id === ownerId ? { invites: listInvites(id), session: sessions.open(id, timeZone) } : {};
    return { status: 'ready', chatUrl, ...admin };
  });

  app.post('/api/invites/accept', (request, reply) => {
    const session = sessions.read(request);
    if (!session) return reply.code(401).send({ error: 'auth' });
    if (!ownerId || !session.inviteHash) return reply.code(403).send({ error: 'invite' });
    // Повтор после потери ответа не выдаёт доступ другому человеку и не расходует вторую ссылку.
    if (!hasAccess(session.id, policy) && !acceptInvite(ownerId, session.inviteHash, session.id, session.zone)) {
      return reply.code(409).send({ error: 'invite' });
    }
    return { status: 'ready', chatUrl };
  });

  app.post('/api/admin/invites', (request, reply) => {
    const session = sessions.read(request);
    if (!session) return reply.code(401).send({ error: 'auth' });
    if (session.id !== ownerId) return reply.code(403).send({ error: 'private' });
    const link = createInvite(ownerId);
    const url = chatUrl + (hasMainApp ? '?startapp=' : '?start=') + link.code;
    return { url, id: link.id, invites: listInvites(ownerId) };
  });

  app.post<{ Params: { id: string }; Body: { usedBy?: number | null } }>('/api/admin/invites/:id/revoke', (request, reply) => {
    const session = sessions.read(request);
    if (!session) return reply.code(401).send({ error: 'auth' });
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
