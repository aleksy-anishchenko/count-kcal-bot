import type { BotError } from 'grammy';
import { AiError, IncompleteResponseError, TruncatedResponseError } from '../recognition/recognize-food.ts';
import type { BotContext } from './context.ts';
import { formatDayLabel } from './format.ts';
import { ImageSizeError } from './photo-files.ts';

function errorMessage(error: unknown): string {
  if (error instanceof ImageSizeError) return error.message;
  if (error instanceof IncompleteResponseError) {
    return 'Не смог распознать часть блюд. Ничего не записал. Пришли блюда по отдельности или уточни названия.';
  }
  if (error instanceof TruncatedResponseError) {
    return '😕 Слишком длинный список — не успел разобрать целиком. Раздели его на несколько сообщений.';
  }
  if (error instanceof AiError) {
    return '😕 Не удалось разобрать запись (ошибка нейросети). Попробуй ещё раз чуть позже.';
  }
  return '😕 Что-то пошло не так. Попробуй ещё раз.';
}

export async function handleBotError({ ctx, error }: BotError<BotContext>): Promise<void> {
  // В полной ошибке могут быть текст дневника, фрагмент ответа модели или адрес с токеном.
  const stage = ctx.committed ? 'после записи в базу' : 'при обработке сообщения';
  console.error(`Ошибка ${stage}:`, error instanceof Error ? error.name : 'неизвестная ошибка');
  try {
    if (ctx.committed) {
      const { kind, day } = ctx.committed;
      const change = {
        saved: 'Запись уже сохранена',
        removed: 'Запись уже удалена',
        cleared: 'Выбранные записи уже удалены',
      }[kind];
      const label = formatDayLabel(day, ctx.timeZone);
      await ctx.reply(`${change} за ${label}. Повторять действие не нужно.` +
        (label === 'сегодня' ? ' Проверь /today.' : ''));
    } else if (ctx.callbackQuery?.data?.startsWith('vl:')) {
      // Индикатор кнопки погасили до долгого запроса. Повторный ответ на неё не дойдёт.
      await ctx.reply(error instanceof IncompleteResponseError
        ? 'Не смог распознать часть блюд. Обед пока не записан. Можно повторить оценку или отменить обед.'
        : errorMessage(error) + ' Обед пока не записан.');
    } else if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery({ text: '😕 Что-то пошло не так' });
    } else if (ctx.message) {
      await ctx.reply(errorMessage(error));
    }
  } catch {
    // Ответ тоже не ушёл — ошибка уже в логе.
  }
}
