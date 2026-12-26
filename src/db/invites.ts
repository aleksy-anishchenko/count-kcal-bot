import { createHash, randomBytes } from 'node:crypto';
import { db, transaction } from './connection.ts';
import { saveUserTimeZone } from './profiles.ts';

const digest = (code: string) => createHash('sha256').update(code).digest('hex');
const inviteCode = /^join_[A-Za-z0-9_-]{32}$/;
const available = 'owner_id = ? AND used_by IS NULL AND revoked_at IS NULL AND expires_at > ?';
const queries = {
  grant: db.prepare('SELECT 1 FROM app_invites WHERE owner_id = ? AND used_by = ? AND revoked_at IS NULL'),
  create: db.prepare('INSERT INTO app_invites(code_hash, owner_id, created_at, expires_at) VALUES (?, ?, ?, ?)'),
  lookup: db.prepare(`SELECT expires_at AS expires FROM app_invites WHERE code_hash = ? AND ${available}`),
  remember: db.prepare(`INSERT INTO pending_app_invites(user_id, invite_id)
    SELECT ?, id FROM app_invites WHERE code_hash = ? AND ${available}
    ON CONFLICT(user_id) DO UPDATE SET invite_id = excluded.invite_id`),
  pending: db.prepare(`SELECT code_hash AS hash, expires_at AS expires FROM app_invites
    WHERE id = (SELECT invite_id FROM pending_app_invites WHERE user_id = ?) AND ${available}`),
  expire: db.prepare(`DELETE FROM pending_app_invites WHERE invite_id IN
    (SELECT id FROM app_invites WHERE expires_at <= ?)`),
  accept: db.prepare(`UPDATE app_invites SET used_by = ? WHERE code_hash = ? AND ${available}`),
  list: db.prepare(`SELECT id, created_at AS created, expires_at AS expires, used_by AS usedBy
    FROM app_invites WHERE owner_id = ? AND revoked_at IS NULL AND (expires_at > ? OR used_by IS NOT NULL)
    ORDER BY id DESC`),
  revoke: db.prepare(`UPDATE app_invites SET revoked_at = ?
    WHERE id = ? AND owner_id = ? AND revoked_at IS NULL AND used_by IS ?`),
};

export function hasInvitationAccess(ownerId: number, userId: number): boolean {
  return !!queries.grant.get(ownerId, userId);
}

export function createInvite(ownerId: number) {
  const now = Date.now();
  queries.expire.run(now);
  const expires = now + 86_400_000;
  const code = 'join_' + randomBytes(24).toString('base64url');
  const result = queries.create.run(digest(code), ownerId, now, expires);
  return { id: Number(result.lastInsertRowid), code, expires };
}

/** Возвращаем только отпечаток проверенного start_param. Открытие не расходует ссылку. */
export function previewInvite(ownerId: number, startParam?: string) {
  if (!startParam || !inviteCode.test(startParam)) return null;
  const hash = digest(startParam);
  const row = queries.lookup.get(hash, ownerId, Date.now());
  return row ? { hash, expires: Number(row.expires) } : null;
}

/** В чате запоминаем только номер действительной ссылки. Подтверждение остаётся в Mini App. */
export function rememberInvite(ownerId: number, userId: number, code: string): boolean {
  return inviteCode.test(code) && !!queries.remember.run(userId, digest(code), ownerId, Date.now()).changes;
}

export function pendingInvite(ownerId: number, userId: number) {
  const row = queries.pending.get(userId, ownerId, Date.now());
  return row ? { hash: String(row.hash), expires: Number(row.expires) } : null;
}

export function acceptInvite(ownerId: number, hash: string, userId: number, zone: string): boolean {
  return transaction(() => {
    if (hasInvitationAccess(ownerId, userId)) return false;
    if (!queries.accept.run(userId, hash, ownerId, Date.now()).changes) return false;
    saveUserTimeZone(userId, zone);
    return true;
  });
}

export function listInvites(ownerId: number) {
  return queries.list.all(ownerId, Date.now());
}

/** Приглашение могли принять, пока владелец подтверждал отзыв ещё не использованной ссылки. */
export function revokeInvite(ownerId: number, id: number, expectedUser: number | null): boolean {
  return !!queries.revoke.run(Date.now(), id, ownerId, expectedUser).changes;
}
