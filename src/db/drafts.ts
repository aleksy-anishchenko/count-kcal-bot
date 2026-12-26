import type { MenuMeal } from '../menu/meal.ts';
import { db, transaction } from './connection.ts';

export type DraftRef = { id: number; revision: number };
export type Draft = DraftRef & { key: string; meal: MenuMeal };
const LIFETIME_MS = 30 * 60_000;
const columns = 'id, revision, action_key AS key, payload';
const read = db.prepare(`SELECT ${columns} FROM menu_drafts
  WHERE user_id = ? AND id = ? AND expires_at > ?`);
const byMessage = db.prepare(`SELECT ${columns}, expires_at FROM menu_drafts
  WHERE user_id = ? AND action_key = ?`);
const create = db.prepare(`INSERT INTO menu_drafts (user_id, action_key, expires_at, payload)
  VALUES (?, ?, ?, ?) RETURNING id, revision`);
const update = db.prepare(`UPDATE menu_drafts SET revision = revision + 1, payload = ?
  WHERE user_id = ? AND id = ? AND revision = ? AND expires_at > ? RETURNING revision`);
const remove = db.prepare(`DELETE FROM menu_drafts
  WHERE user_id = ? AND action_key = ? AND id = ? AND revision = ? AND expires_at > ?`);
const rememberExpired = db.prepare(`INSERT INTO processed_actions (user_id, action_key)
  SELECT user_id, action_key FROM menu_drafts WHERE expires_at <= ?
  ON CONFLICT (user_id, action_key) DO NOTHING`);
const expire = db.prepare('DELETE FROM menu_drafts WHERE expires_at <= ?');

export function clearExpiredDrafts(): void {
  // Содержимое удаляем, ключ сохраняем: обновление меню не разрешает записать обед без согласия.
  const now = Date.now();
  transaction(() => {
    rememberExpired.run(now);
    expire.run(now);
  });
}

function decode(row: unknown): Draft | null {
  if (!row) return null;
  const { id, revision, key, payload } = row as DraftRef & { key: string; payload: string };
  return { id, revision, key, meal: JSON.parse(payload) as MenuMeal };
}

export function readDraft(userId: number, ref: { id: number; revision?: number }): Draft | null {
  const row = read.get(userId, ref.id, Date.now());
  if (ref.revision !== undefined && ref.revision !== row?.revision) return null;
  return decode(row);
}

export function draftForMessage(userId: number, key: string): Draft | 'expired' | null {
  const row = byMessage.get(userId, key);
  // Между истечением срока и очередной очисткой ключ ещё находится в menu_drafts.
  if (row && Number(row.expires_at) <= Date.now()) return 'expired';
  return decode(row);
}

export function createDraft(userId: number, key: string, meal: MenuMeal): Draft {
  clearExpiredDrafts();
  const ref = create.get(userId, key, Date.now() + LIFETIME_MS, JSON.stringify(meal)) as DraftRef;
  return { ...ref, key, meal };
}

// После сетевого запроса проверяем, что вопрос по-прежнему актуален.
export function updateDraft(userId: number, draft: Draft): Draft | null {
  const ref = update.get(JSON.stringify(draft.meal), userId, draft.id, draft.revision, Date.now());
  return ref ? { ...draft, revision: Number(ref.revision) } : null;
}

/** Вызывается внутри той же транзакции, что и запись обеда или отмена. */
export function consumeDraft(userId: number, key: string, ref: DraftRef): void {
  if (!remove.run(userId, key, ref.id, ref.revision, Date.now()).changes) {
    throw new Error('Время подтверждения истекло или обед уже изменён');
  }
}
