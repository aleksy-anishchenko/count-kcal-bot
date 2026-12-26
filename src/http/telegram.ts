import { createHmac, timingSafeEqual } from 'node:crypto';

export const MAX_AGE_SECONDS = 5 * 60;
const CLOCK_SKEW_SECONDS = 30;

type TelegramIdentity = { id: number; startParam?: string; authDate: number; hash: string };

/** https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app */
export function verifyTelegramInitData(raw: string, token: string, nowMs = Date.now()): TelegramIdentity | null {
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 16 * 1024 || !token || !Number.isFinite(nowMs)) return null;

  const fields = new URLSearchParams(raw);
  if (fields.size !== new Set(fields.keys()).size) return null;
  const hash = fields.get('hash')?.toLowerCase();
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;

  // При проверке ключом бота signature участвует в подписи вместе с остальными полями.
  fields.delete('hash');
  fields.sort();
  const lines: string[] = [];
  for (const [key, value] of fields) {
    if (!/^[a-zA-Z0-9_]+$/.test(key) || /[\r\n]/.test(value)) return null;
    lines.push(key + '=' + value);
  }
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = createHmac('sha256', secret).update(lines.join('\n')).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;

  const date = fields.get('auth_date');
  if (!date || !/^[1-9]\d*$/.test(date)) return null;
  const authDate = Number(date);
  const age = Math.floor(nowMs / 1000) - authDate;
  if (!Number.isSafeInteger(authDate) || age < -CLOCK_SKEW_SECONDS || age > MAX_AGE_SECONDS) return null;

  const json = fields.get('user');
  if (!json) return null;
  try {
    const user: unknown = JSON.parse(json);
    if (!user || typeof user !== 'object' || !('id' in user)) return null;
    if ('is_bot' in user && user.is_bot !== false) return null;
    const { id } = user;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
    const startParam = fields.get('start_param');
    return { id, authDate, hash, ...(startParam !== null && { startParam }) };
  } catch {
    return null;
  }
}
