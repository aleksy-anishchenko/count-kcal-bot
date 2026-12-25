import type { MenuMeal } from '../menu/meal.ts';
import { db } from './connection.ts';

export type DraftRef = { id: number; revision: number };
export type Draft = DraftRef & { key: string; meal: MenuMeal };
const LIFETIME_MS = 30 * 60_000;
const columns = 'id, revision, action_key AS key, payload';
const read = db.prepare(`SELECT ${columns} FROM menu_drafts
  WHERE user_id = ? AND id = ? AND revision = ? AND expires_at > ?`);
const byMessage = db.prepare(`SELECT ${columns} FROM menu_drafts
  WHERE user_id = ? AND action_key = ? AND expires_at > ?`);
const create = db.prepare(`INSERT INTO menu_drafts (user_id, action_key, expires_at, payload)
  VALUES (?, ?, ?, ?) RETURNING id, revision`);
const update = db.prepare(`UPDATE menu_drafts SET revision = revision + 1, payload = ?
  WHERE user_id = ? AND id = ? AND revision = ? AND expires_at > ? RETURNING revision`);
const remove = db.prepare(`DELETE FROM menu_drafts
  WHERE user_id = ? AND action_key = ? AND id = ? AND revision = ? AND expires_at > ?`);
const expire = db.prepare('DELETE FROM menu_drafts WHERE expires_at <= ?');

export function clearExpiredDrafts(): void {
  expire.run(Date.now());
}

function decode(row: unknown): Draft | null {
  if (!row) return null;
  const { payload, ...ref } = row as DraftRef & { key: string; payload: string };
  return { ...ref, meal: JSON.parse(payload) as MenuMeal };
}

export function readDraft(userId: number, ref: DraftRef): Draft | null {
  return decode(read.get(userId, ref.id, ref.revision, Date.now()));
}

export function draftForMessage(userId: number, key: string): Draft | null {
  return decode(byMessage.get(userId, key, Date.now()));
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
