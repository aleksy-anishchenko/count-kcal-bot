import { config } from '../config.ts';
import { createHash } from 'node:crypto';
import { db } from './connection.ts';

export type MacroGoals = { protein: number | null; fat: number | null; carbs: number | null };
export type DiaryGoals = { goal: number | null; macroGoals: MacroGoals; fiberGoal: number | null; stepsGoal: number | null };
export type GoalUpdate = { goal: number | null; macroGoals?: MacroGoals } | DiaryGoals;
export const metrics = ['kcal', 'protein', 'fat', 'carbs', 'fiber', 'steps'] as const;
export type Visibility = Record<typeof metrics[number], boolean>;

const readZone = db.prepare('SELECT time_zone FROM user_profiles WHERE user_id = ?');
const read = db.prepare(`
  SELECT time_zone AS timeZone, kcal_goal AS goal, protein_goal AS protein, fat_goal AS fat, carbs_goal AS carbs,
         fiber_goal AS fiberGoal, steps_goal AS stepsGoal, show_kcal, show_protein, show_fat, show_carbs, show_fiber, show_steps
  FROM user_profiles WHERE user_id = ?
`);
const writeGoal = db.prepare('UPDATE user_profiles SET kcal_goal = ? WHERE user_id = ?');
const writeMacroGoals = db.prepare(`
  UPDATE user_profiles SET kcal_goal = ?, protein_goal = ?, fat_goal = ?, carbs_goal = ? WHERE user_id = ?
`);
const writeGoals = db.prepare(`
  UPDATE user_profiles SET kcal_goal = ?, protein_goal = ?, fat_goal = ?, carbs_goal = ?, fiber_goal = ?, steps_goal = ?
  WHERE user_id = ?
`);
const writeVisibility = db.prepare(`
  UPDATE user_profiles SET show_kcal = ?, show_protein = ?, show_fat = ?, show_carbs = ?, show_fiber = ?, show_steps = ?
  WHERE user_id = ?
`);
const expireLogin = db.prepare('DELETE FROM app_logins WHERE expires_at < ?');
const insertLogin = db.prepare('INSERT OR IGNORE INTO app_logins(digest, expires_at) VALUES (?, ?)');

// Сохраняем только отпечаток, чтобы один запуск Telegram нельзя было обменять повторно даже после рестарта.
export function claimLogin(signature: string, expiresAt: number): boolean {
  expireLogin.run(Math.floor(Date.now() / 1000));
  return !!insertLogin.run(createHash('sha256').update(signature).digest('hex'), expiresAt).changes;
}

const ignored = db.prepare('INSERT OR IGNORE INTO processed_actions(user_id, action_key) VALUES (?, ?)');

export function markBeforeSetup(userId: number, key: string): boolean {
  return !!ignored.run(userId, key).changes;
}

const write = db.prepare(`
  INSERT INTO user_profiles(user_id, time_zone) VALUES (?, ?)
  ON CONFLICT(user_id) DO UPDATE SET time_zone = excluded.time_zone
  WHERE user_profiles.time_zone <> excluded.time_zone
`);

export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || zone.length > 80 || !/^[A-Za-z][A-Za-z0-9._+/-]*$/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('ru', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Отсутствие профиля означает, что первый вход ещё не состоялся. */
export function getUserProfile(userId: number) {
  type Row = { timeZone: string } & Omit<DiaryGoals, 'macroGoals'> & MacroGoals & Record<`show_${keyof Visibility}`, number>;
  const row = read.get(userId) as Row | undefined;
  if (!row) return null;
  const { timeZone, goal, protein, fat, carbs, fiberGoal, stepsGoal } = row;
  const visible: Visibility = {
    kcal: !!row.show_kcal, protein: !!row.show_protein, fat: !!row.show_fat, carbs: !!row.show_carbs,
    fiber: !!row.show_fiber, steps: !!row.show_steps,
  };
  return { timeZone, goal, macroGoals: { protein, fat, carbs }, fiberGoal, stepsGoal, visible };
}

export function profileTimeZone(userId: number): string | null {
  const zone = readZone.get(userId)?.time_zone;
  return typeof zone === 'string' ? zone : null;
}

export function getUserTimeZone(userId: number): string {
  return profileTimeZone(userId) ?? config.timeZone;
}

export function saveUserTimeZone(userId: number, timeZone: string): void {
  if (!isTimeZone(timeZone)) throw new Error('Неизвестный часовой пояс');
  write.run(userId, timeZone);
}

/** Старые клиенты меняют только известные им цели. Каждый вариант сохраняется одним запросом. */
export function saveGoals(userId: number, update: GoalUpdate): boolean {
  const { goal, macroGoals } = update;
  if (macroGoals === undefined) return !!writeGoal.run(goal, userId).changes;
  const { protein, fat, carbs } = macroGoals;
  if (!('fiberGoal' in update)) return !!writeMacroGoals.run(goal, protein, fat, carbs, userId).changes;
  return !!writeGoals.run(goal, protein, fat, carbs, update.fiberGoal, update.stepsGoal, userId).changes;
}

export function saveVisibility(userId: number, visible: Visibility): boolean {
  return !!writeVisibility.run(...metrics.map(key => Number(visible[key])), userId).changes;
}
