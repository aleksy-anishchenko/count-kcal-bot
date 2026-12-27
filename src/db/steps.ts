import { db } from './connection.ts';

const read = db.prepare('SELECT steps FROM daily_steps WHERE user_id = ? AND day = ?');
const write = db.prepare(`
  INSERT INTO daily_steps(user_id, day, steps) VALUES (?, ?, ?)
  ON CONFLICT(user_id, day) DO UPDATE SET steps = excluded.steps
`);
const remove = db.prepare('DELETE FROM daily_steps WHERE user_id = ? AND day = ?');

export function getDaySteps(userId: number, day: string): number | null {
  const row = read.get(userId, day);
  return row ? Number(row.steps) : null;
}

/** Пользователь вводит итог за день. Ноль хранится, null удаляет запись. */
export function saveDaySteps(userId: number, day: string, steps: number | null): void {
  if (steps === null) remove.run(userId, day);
  else write.run(userId, day, steps);
}
