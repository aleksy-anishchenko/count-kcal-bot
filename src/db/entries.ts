import type { FoodItem } from '../recognition/types.ts';
import { diaryDate, type DiaryDate } from '../utils/days.ts';
import { db, transaction } from './connection.ts';
import { consumeDraft, type DraftRef } from './drafts.ts';
import { getUserTimeZone } from './profiles.ts';

export type FoodRow = FoodItem & { id: number };

export type EntryRow = {
  id: number;
  day: string;
  /** Момент отправки сообщения, ISO-строка в UTC. */
  createdAt: string;
  /** До схемы 11 часовой пояс был общим и отдельно не сохранялся. */
  timeZone: string | null;
  text: string;
};

export type DaySummary = {
  day: string;
  kcal: number;
  protein: number | null;
  fat: number | null;
  carbs: number | null;
  proteinKnown: number;
  fatKnown: number;
  carbsKnown: number;
  foodCount: number;
};

const ENTRY_COLUMNS = 'id, day, created_at AS createdAt, time_zone AS timeZone, text';

const queries = {
  processed: db.prepare('SELECT 1 FROM processed_actions WHERE user_id = ? AND action_key = ?'),
  claimAction: db.prepare(`
    INSERT INTO processed_actions (user_id, action_key) VALUES (?, ?)
    ON CONFLICT (user_id, action_key) DO NOTHING
  `),
  insertEntry: db.prepare('INSERT INTO entries (user_id, day, created_at, time_zone, text) VALUES (?, ?, ?, ?, ?)'),
  insertFood: db.prepare(
    `INSERT INTO food (entry_id, name, amount, kcal, protein, fat, carbs, source_details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ),

  selectFoodOfDay: db.prepare(`
    SELECT f.id, f.name, f.amount, f.kcal, f.protein, f.fat, f.carbs, f.source_details AS sourceDetails
    FROM food f JOIN entries e ON e.id = f.entry_id
    WHERE e.user_id = ? AND e.day = ?
    ORDER BY f.id
  `),

  selectTotalsByDay: db.prepare(`
    SELECT e.day,
           COALESCE(SUM(f.kcal), 0) AS kcal,
           SUM(f.protein) AS protein, COUNT(f.protein) AS proteinKnown,
           SUM(f.fat)     AS fat,     COUNT(f.fat)     AS fatKnown,
           SUM(f.carbs)   AS carbs,   COUNT(f.carbs)   AS carbsKnown,
           COUNT(*)       AS foodCount
    FROM food f JOIN entries e ON e.id = f.entry_id
    WHERE e.user_id = ? AND e.day BETWEEN ? AND ?
    GROUP BY e.day
  `),

  deleteLastEntry: db.prepare(`
    DELETE FROM entries
    WHERE id = (SELECT MAX(id) FROM entries WHERE user_id = ?)
    RETURNING ${ENTRY_COLUMNS}
  `),
  deleteEntryOfUser: db.prepare(`DELETE FROM entries WHERE id = ? AND user_id = ? RETURNING ${ENTRY_COLUMNS}`),
  selectLastEntryIdOfDay: db.prepare('SELECT MAX(id) AS id FROM entries WHERE user_id = ? AND day = ?'),
  openClear: db.prepare('INSERT INTO clear_requests (user_id, day, last_id) VALUES (?, ?, ?)'),
  closeClear: db.prepare('DELETE FROM clear_requests WHERE user_id = ? AND id = ? RETURNING day, last_id AS lastId'),
  // `id <= ?` — записи, добавленные после вопроса «Удалить все записи?», не трогаем.
  deleteDayEntries: db.prepare('DELETE FROM entries WHERE user_id = ? AND day = ? AND id <= ?'),

  // ISO-строки одного формата можно сравнивать как строки.
  selectDuplicate: db.prepare(`
    SELECT ${ENTRY_COLUMNS} FROM entries
    WHERE user_id = ? AND text = ? AND created_at BETWEEN ? AND ?
    ORDER BY id DESC LIMIT 1
  `),
};

/** Ранняя проверка экономит сетевые запросы. От гонок защищает INSERT в транзакции. */
export function isProcessed(userId: number, key: string): boolean {
  return queries.processed.get(userId, key) !== undefined;
}

function applyOnce<T>(userId: number, key: string, change: () => T): T | undefined {
  return transaction(() => {
    if (!queries.claimAction.run(userId, key).changes) return undefined;
    return change();
  });
}

/** У повторной доставки альбома те же снимки. У опоздавшего фото — новый номер. */
export function registerLatePhotos(userId: number, memberKeys: string[]): boolean {
  return transaction(() => {
    let late = false;
    for (const key of memberKeys) {
      if (queries.claimAction.run(userId, key).changes) late = true;
    }
    return late;
  });
}

/** undefined — уже обработанное сообщение. Ключ и все блюда сохраняются одним действием. */
export function addEntry(
  userId: number, text: string, food: FoodItem[], sentAt: Date, key: string,
  { memberKeys = [], draft, localDate }: { memberKeys?: string[]; draft?: DraftRef; localDate?: DiaryDate } = {},
) {
  const { day, timeZone } = localDate ?? diaryDate(sentAt, getUserTimeZone(userId));
  return applyOnce(userId, key, () => {
    if (draft) consumeDraft(userId, key, draft);
    if (food.length === 0) throw new Error('В записи нет блюд');
    for (const memberKey of memberKeys) queries.claimAction.run(userId, memberKey);
    const { lastInsertRowid } = queries.insertEntry.run(userId, day, sentAt.toISOString(), timeZone, text);
    const id = Number(lastInsertRowid);
    for (const item of food) {
      if (item.kcal === null || !Number.isFinite(item.kcal) || item.kcal < 0) {
        throw new Error('Некорректная калорийность блюда');
      }
      queries.insertFood.run(id, item.name, item.amount, item.kcal, item.protein, item.fat, item.carbs,
        item.details ? JSON.stringify(item.details) : null);
    }
    return { id, day };
  });
}

export function cancelDraft(userId: number, key: string, draft: DraftRef): void {
  applyOnce(userId, key, () => consumeDraft(userId, key, draft));
}

export function getDayFood(userId: number, day: string): FoodRow[] {
  const rows = queries.selectFoodOfDay.all(userId, day) as (Omit<FoodRow, 'details'> & { sourceDetails: string | null })[];
  return rows.map(({ sourceDetails, ...row }) => sourceDetails
    ? { ...row, details: JSON.parse(sourceDetails) as FoodItem['details'] }
    : row);
}

/**
 * Сводка по каждому дню, дни без записей — с нулями.
 * Контракт: `days` по возрастанию и подряд, как их отдаёт lastDays — внутри один запрос с BETWEEN.
 */
export function getDaySummaries(userId: number, days: string[]): DaySummary[] {
  const from = days[0];
  const to = days[days.length - 1];

  // SUM от одних NULL даёт NULL. Сохраняем его для неизвестных БЖУ.
  const totalsByDay = new Map(
    (queries.selectTotalsByDay.all(userId, from, to) as DaySummary[]).map((row) => [row.day, row]),
  );

  return days.map((day) => totalsByDay.get(day) ?? {
    day, kcal: 0, protein: 0, fat: 0, carbs: 0, foodCount: 0,
    proteinKnown: 0, fatKnown: 0, carbsKnown: 0,
  });
}

export function getDaySummary(userId: number, day: string): DaySummary {
  return getDaySummaries(userId, [day])[0];
}

/** Повтор такого же текста в заданном интервале, включая обе границы. */
export function findDuplicateEntry(userId: number, text: string, since: Date, until: Date): EntryRow | null {
  const row = queries.selectDuplicate.get(userId, text, since.toISOString(), until.toISOString());
  return (row as EntryRow | undefined) ?? null;
}

/** null — нечего удалять. Даже в этом случае запоминаем команду. undefined — повтор. */
export function deleteLastEntry(userId: number, key: string): EntryRow | null | undefined {
  return applyOnce(userId, key, () => (queries.deleteLastEntry.get(userId) as EntryRow | undefined) ?? null);
}

export function deleteEntryById(userId: number, entryId: number): EntryRow | null {
  // entryId приходит из данных кнопки, а их присылает клиент — по чужому id чужую запись не удалить.
  return (queries.deleteEntryOfUser.get(entryId, userId) as EntryRow | undefined) ?? null;
}

export function getLastEntryIdOfDay(userId: number, day: string): number | null {
  const row = queries.selectLastEntryIdOfDay.get(userId, day) as { id: number | null };
  return row.id;
}

/** Удаляет записи дня с id ≤ upToId, возвращает их количество. */
export function deleteDayEntries(userId: number, day: string, upToId: number): number {
  return Number(queries.deleteDayEntries.run(userId, day, upToId).changes);
}

/** Сводка и верхняя граница удаления относятся к одному состоянию дневника. */
export function requestDayClear(userId: number, day: string, key: string) {
  return applyOnce(userId, key, () => {
    const lastId = getLastEntryIdOfDay(userId, day);
    if (lastId === null) return null;
    const summary = getDaySummary(userId, day);
    if (!summary.foodCount) return null;
    const { lastInsertRowid } = queries.openClear.run(userId, day, lastId);
    return { id: Number(lastInsertRowid), summary };
  });
}

/** Забираем вопрос один раз. При сбое удаления откатится и закрытие вопроса. */
export function resolveDayClear(userId: number, id: number, confirm: boolean) {
  return transaction(() => {
    const request = queries.closeClear.get(userId, id) as { day: string; lastId: number } | undefined;
    if (!request) return null;
    const { day, lastId } = request;
    return { day, removedCount: confirm ? deleteDayEntries(userId, day, lastId) : 0 };
  });
}
