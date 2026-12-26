import { config } from '../config.ts';
import { createHash } from 'node:crypto';
import { db } from './connection.ts';

const read = db.prepare('SELECT time_zone FROM user_profiles WHERE user_id = ?');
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
export function profileTimeZone(userId: number): string | null {
  const zone = read.get(userId)?.time_zone;
  return typeof zone === 'string' ? zone : null;
}

export function getUserTimeZone(userId: number): string {
  return profileTimeZone(userId) ?? config.timeZone;
}

export function saveUserTimeZone(userId: number, timeZone: string): void {
  if (!isTimeZone(timeZone)) throw new Error('Неизвестный часовой пояс');
  write.run(userId, timeZone);
}
