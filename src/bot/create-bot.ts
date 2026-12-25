// Порядок bot.use() важен: апдейт идёт по цепочке, и первый подходящий обработчик его забирает.

import { Bot } from 'grammy';
import { sequentialize } from '@grammyjs/runner';
import { registerLatePhotos, isProcessed } from '../db/entries.ts';
import { withDeadline } from '../utils/deadline.ts';
import { accessMiddleware } from './access.ts';
import { collectAlbums } from './album.ts';
import { albumMemberKeys, getUserId, messageKey } from './telegram-helpers.ts';
import type { BotContext } from './context.ts';
import { handleBotError } from './error-handler.ts';
import { clearFeature } from './features/clear.ts';
import { helpFeature } from './features/help.ts';
import { menuFeature } from './features/menu-entry.ts';
import { photoEntryFeature } from './features/photo-entry.ts';
import { textEntryFeature } from './features/text-entry.ts';
import { todayFeature } from './features/today.ts';
import { undoFeature } from './features/undo.ts';
import { unhandledFeature } from './features/unhandled.ts';
import { weekFeature } from './features/week.ts';

export function createBot(token: string, shutdown?: AbortSignal): Bot<BotContext> {
  const bot = new Bot<BotContext>(token);

  bot.use(accessMiddleware);
  bot.use(collectAlbums());

  // Runner обрабатывает апдейты параллельно, но сообщения одного человека — строго по очереди:
  // иначе «банан» и сразу /undo обогнали бы друг друга.
  bot.use(sequentialize((ctx) => ctx.from?.id.toString()));
  bot.use(async (ctx, next) => {
    if (ctx.albumReady) ctx.album = await ctx.albumReady;
    if (ctx.message && isProcessed(getUserId(ctx), messageKey(ctx))) {
      if (ctx.album && registerLatePhotos(getUserId(ctx), albumMemberKeys(ctx))) {
        await ctx.reply('Часть фото пришла позже и не вошла в запись. Проверь /today и пришли пропущенные блюда отдельно.');
      }
      return;
    }
    // Загрузка фото, поиск товара, нейросеть и её повтор делят одну минуту.
    const timeout = AbortSignal.timeout(60_000);
    await withDeadline(shutdown ? AbortSignal.any([timeout, shutdown]) : timeout, next);
  });

  // Команды раньше текста, иначе /today ушёл бы в нейросеть как еда.
  bot.use(helpFeature, todayFeature, weekFeature, undoFeature, clearFeature);
  bot.use(menuFeature, textEntryFeature, photoEntryFeature);
  bot.use(unhandledFeature); // последним

  bot.catch(handleBotError);
  return bot;
}
