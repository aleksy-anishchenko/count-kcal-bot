// Node с --env-file оставляет в силе переменные оболочки. Загружаем настройки
// до импортов проекта и явно исключаем запись в файл даже при ошибке в .env.test.
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const settings = parseEnv(readFileSync(new URL('../.env.test', import.meta.url), 'utf8'));
Object.assign(process.env, settings, { DB_PATH: ':memory:', MINI_APP_URL: '', OWNER_TELEGRAM_ID: '' });
