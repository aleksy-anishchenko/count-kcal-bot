// Единственное место, где читается process.env: всё проверяется при старте, а не при первом сообщении.

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} не задан в .env (см. .env.example)`);
  return value;
}

function parseUserIds(raw: string): number[] {
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      // Иначе опечатка вроде «@me» дала бы NaN и закрыла бы бота даже для владельца.
      if (!/^\d+$/.test(part) || !Number.isSafeInteger(Number(part)) || Number(part) <= 0) {
        throw new Error(`ALLOWED_USER_IDS: «${part}» — не user id. Нужны числа через запятую, например 12345678,87654321`);
      }
      return Number(part);
    });
}

function validateTimeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    throw new Error(`Неизвестная таймзона TZ="${timeZone}". Пример: TZ=Europe/Moscow`);
  }
  return timeZone;
}

export function parseMiniAppUrl(raw?: string): string | null {
  if (!raw?.trim()) return null;
  const url = URL.parse(raw.trim());
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/'
    || url.search || url.hash) {
    throw new Error('Для MINI_APP_URL нужен HTTPS-адрес без пути и параметров');
  }
  return url.origin;
}

function parseOwnerId(raw?: string): number | null {
  if (!raw?.trim()) return null;
  const id = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(id) || id <= 0) {
    throw new Error('OWNER_TELEGRAM_ID должен содержать один числовой Telegram ID');
  }
  return id;
}

export const config = {
  botToken: requireEnv('BOT_TOKEN'),
  deepseekApiKey: requireEnv('DEEPSEEK_API_KEY'),
  timeZone: validateTimeZone(process.env.TZ || 'UTC'),
  /** ':memory:' — база в памяти, так запускаются тесты. */
  dbPath: process.env.DB_PATH || './kcal.db',
  /** Пустой список открывает общий доступ только в старом режиме без приложения. */
  allowedUserIds: parseUserIds(process.env.ALLOWED_USER_IDS ?? ''),
  miniAppUrl: parseMiniAppUrl(process.env.MINI_APP_URL),
  ownerId: parseOwnerId(process.env.OWNER_TELEGRAM_ID),
} as const;

if (config.miniAppUrl && !config.ownerId && !config.allowedUserIds.length) {
  throw new Error('Для первого входа укажи OWNER_TELEGRAM_ID или ALLOWED_USER_IDS');
}
