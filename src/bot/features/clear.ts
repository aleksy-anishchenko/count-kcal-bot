import { Composer, InlineKeyboard } from 'grammy';
import { getDaySummary, requestDayClear, resolveDayClear } from '../../db/entries.ts';
import { dayKey } from '../../utils/days.ts';
import { pluralize } from '../../utils/text.ts';
import type { BotContext } from '../context.ts';
import { formatDay, formatNumber } from '../format.ts';
import { editText, getUserId, messageKey } from '../telegram-helpers.ts';

export const clearFeature = new Composer<BotContext>();

clearFeature.command('clear', async (ctx) => {
  const day = dayKey(new Date(), ctx.timeZone);
  const request = requestDayClear(getUserId(ctx), day, messageKey(ctx));
  if (request === undefined) return;
  if (request === null) {
    await ctx.reply(`📅 ${formatDay(day)}: записей нет — удалять нечего.`);
    return;
  }

  const { id, summary } = request;
  const keyboard = new InlineKeyboard()
    .text('🗑 Да, удалить', `clear:${id}:confirm`)
    .text('Отмена', `clear:${id}:cancel`);

  await ctx.reply(
    `Удалить все записи за ${formatDay(day)}?\n` +
    `Это ${summary.foodCount} ${pluralize(summary.foodCount, ['продукт', 'продукта', 'продуктов'])} ` +
      `на ${formatNumber(summary.kcal)} ккал. Вернуть их не получится.`,
    { reply_markup: keyboard },
  );
});

clearFeature.callbackQuery(/^clear:(\d+):(confirm|cancel)$/, async (ctx) => {
  const confirm = ctx.match[2] === 'confirm';
  const result = resolveDayClear(getUserId(ctx), Number(ctx.match[1]), confirm);
  if (!result) return ctx.answerCallbackQuery({ text: 'Этот вопрос уже закрыт или устарел.' });
  if (!confirm) {
    await ctx.answerCallbackQuery();
    return editText(ctx, 'Ок, ничего не удалял.');
  }
  const { day, removedCount } = result;
  if (removedCount > 0) ctx.committed = { kind: 'cleared', day };
  const leftCount = getDaySummary(getUserId(ctx), day).foodCount;
  // Без ответа на кнопке долго крутились бы «часики».
  await ctx.answerCallbackQuery();
  await editText(ctx, removedCount === 0
    ? `За ${formatDay(day)} удалять уже нечего.`
    : `🗑 Удалил записи за ${formatDay(day)}.` +
      (leftCount > 0 ? '\nЗаписи, добавленные после вопроса, оставил.' : ''));
});
