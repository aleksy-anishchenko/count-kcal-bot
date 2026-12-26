import { setTimeout as sleep } from 'node:timers/promises';
import { HttpError, InlineKeyboard } from 'grammy';
import { currentDeadline, networkSignal } from '../utils/deadline.ts';
import type { BotContext } from './context.ts';

export function setupKeyboard(url: string) {
  return new InlineKeyboard()
    .webApp('Открыть Mini App', url).row()
    .text('Команды', 'nav:menu');
}

// Не выводим причину целиком: в сообщении сетевой ошибки может быть адрес с токеном.
export function networkFailure(error: HttpError): string {
  const cause = error.error;
  if (cause instanceof Error && cause.name === 'AbortError') return 'timeout';
  if (cause instanceof SyntaxError) return 'invalid-json';
  if (cause && typeof cause === 'object' && 'code' in cause && typeof cause.code === 'string'
    && /^(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH)$/.test(cause.code)) {
    return cause.code;
  }
  return 'transport';
}

// Повторяем только отправку статической подсказки. Вход, приглашения и дневник не трогаем.
export async function replyWithMenu(ctx: BotContext, text: string, keyboard: InlineKeyboard): Promise<void> {
  // В типах grammY указан AbortSignal из abort-controller, на практике подходит сигнал Node.
  const send = () => ctx.reply(text, { reply_markup: keyboard },
    networkSignal(8_000) as Parameters<typeof ctx.reply>[2]);
  try {
    await send();
  } catch (error) {
    if (!(error instanceof HttpError) || currentDeadline()?.aborted) throw error;
    console.warn('Повтор отправки меню Telegram', networkFailure(error));
    await sleep(250, undefined, { signal: currentDeadline() });
    await send();
  }
}
