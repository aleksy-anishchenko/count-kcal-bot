// Первым: патч консоли должен встать раньше, чем остальные импорты что-нибудь напечатают.
import './hide-token-in-logs.ts';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { access } from 'node:fs/promises';
import { run } from '@grammyjs/runner';
import { createMiniAppServer } from './http/app.ts';
import { COMMAND_MENU } from './bot/command-menu.ts';
import { createBot } from './bot/create-bot.ts';
import { config } from './config.ts';
import { closeDb } from './db/connection.ts';
import { clearExpiredDrafts } from './db/drafts.ts';
import { refreshIndex } from './menu/cache.ts';
import { installStarterMenu } from './menu/starter.ts';
import { withDeadline } from './utils/deadline.ts';

// Оставляем 10 с для ответа пользователю после остановки сетевых запросов распознавания.
const SHUTDOWN_TIMEOUT_MS = 70_000;

if (!config.miniAppUrl && config.allowedUserIds.length === 0) {
  console.warn('⚠️ ALLOWED_USER_IDS пуст — ботом может пользоваться кто угодно и тратить баланс DeepSeek.');
}

const shutdown = new AbortController();
const bot = createBot(config.botToken, shutdown.signal);
await bot.init();
const app = config.miniAppUrl ? createMiniAppServer({
  botToken: config.botToken, botUsername: bot.botInfo.username, policy: config,
  hasMainApp: bot.botInfo.has_main_web_app === true,
  dist: fileURLToPath(new URL('../web/dist/', import.meta.url)),
}) : null;
if (app) {
  await access(new URL('../web/dist/index.html', import.meta.url));
  await app.listen({ port: 3080, host: '0.0.0.0' });
}
await bot.api.setMyCommands(COMMAND_MENU)
  .catch((err) => console.error('Не удалось обновить меню команд:', err));

// Сайт не блокирует запуск Telegram. Раз в час проверяем, пора ли обновить меню.
const stopSync = new AbortController();
installStarterMenu();
function syncMenu(): void {
  clearExpiredDrafts();
  const signal = AbortSignal.any([stopSync.signal, AbortSignal.timeout(120_000)]);
  void withDeadline(signal, () => refreshIndex()).catch((error: unknown) => {
    if (!stopSync.signal.aborted) {
      console.warn('Не обновил меню Барнаула, оставил прежнее.', error instanceof Error ? error.message : '');
    }
  });
}
syncMenu();
const syncTimer = setInterval(syncMenu, 60 * 60_000).unref();
const runner = run(bot);
console.log(`Бот запущен как @${bot.botInfo.username}, TZ=${config.timeZone}`);

let stoppingAt: number | undefined;
let closingApp: Promise<void> | undefined;
const beginShutdown = () => {
  if (stoppingAt !== undefined) return;
  clearInterval(syncTimer);
  stopSync.abort();
  closingApp = app?.close();
  stoppingAt = Date.now();
  setTimeout(() => shutdown.abort(), SHUTDOWN_TIMEOUT_MS - 10_000).unref();
};
const stopRunner = () => {
  beginShutdown();
  if (runner.isRunning()) void runner.stop();
};
process.once('SIGINT', stopRunner);
process.once('SIGTERM', stopRunner);

// Если runner упал (например, 409 — запущен второй экземпляр), не выходим сразу:
// сначала дорабатываем начатое и закрываем базу.
let crashed = false;
try {
  await runner.task();
} catch (err) {
  console.error('Runner упал:', err);
  crashed = true;
}

// stop() в runner 2.x не ждёт работающие обработчики, а они ещё могут писать в базу.
beginShutdown();
const deadline = (stoppingAt ?? Date.now()) + SHUTDOWN_TIMEOUT_MS;
while (runner.size() > 0 && Date.now() < deadline) {
  await sleep(100);
}
await closingApp;
closeDb();

// Зависший запрос держал бы процесс живым — выходим явно.
if (crashed || runner.size() > 0) process.exit(1);
