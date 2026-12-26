import type { NextFunction } from 'grammy';
import { hasAccess, type AccessPolicy } from '../access.ts';
import { config } from '../config.ts';
import { pendingInvite, rememberInvite } from '../db/invites.ts';
import { markBeforeSetup, profileTimeZone } from '../db/profiles.ts';
import type { BotContext } from './context.ts';
import { replyWithMenu, setupKeyboard } from './entry-reply.ts';
import { messageKey } from './telegram-helpers.ts';

export async function accessMiddleware(ctx: BotContext, next: NextFunction, policy: AccessPolicy = config): Promise<void> {
  if (!ctx.from) return;
  // В группе чужой участник мог бы нажать кнопку /clear, а сообщения группы уходили бы в DeepSeek.
  if (ctx.chat?.type !== 'private') return;
  const id = ctx.from.id;
  const allowed = hasAccess(id, policy);
  const zone = profileTimeZone(id);
  if (policy.miniAppUrl && (!allowed || !zone)) {
    if (ctx.callbackQuery) {
      const waiting = ctx.callbackQuery.data === 'nav:menu' && policy.ownerId && pendingInvite(policy.ownerId, id);
      await ctx.answerCallbackQuery({ text: allowed || waiting ? 'Сначала открой Mini App, затем вернись к командам.' : '⛔ Доступ закрыт' });
    } else if (ctx.message) {
      // Повтор /start восстанавливает кнопку, даже если Telegram не доставил первый ответ.
      if (!allowed && policy.ownerId && ctx.message.text && ctx.hasCommand('start')) {
        const code = ctx.match.trim();
        const invited = code ? rememberInvite(policy.ownerId, id, code) : pendingInvite(policy.ownerId, id);
        if (invited) {
          await replyWithMenu(ctx, 'Открой Mini App и подтверди приглашение. Затем возвращайся к командам в чате.',
            setupKeyboard(policy.miniAppUrl));
          return;
        }
        if (code) {
          await ctx.reply('Приглашение недействительно. Попроси владельца прислать новую ссылку.');
          return;
        }
      }
      // Не обрабатываем заново старое фото или сообщение при повторной доставке после входа.
      if (!markBeforeSetup(id, messageKey(ctx))) return;
      if (!allowed) {
        await ctx.reply('Для первого входа открой ссылку-приглашение от владельца. Твой Telegram ID ' + id + '.');
        return;
      }
      const intro = 'Открой Mini App один раз. Определю часовой пояс устройства, чтобы считать день по твоему времени.';
      const tip = ctx.message.text?.startsWith('/') ? 'Затем еду можно отправлять прямо в чат.'
        : 'Пока ничего не записал. После входа пришли сообщение ещё раз.';
      await replyWithMenu(ctx, intro + '\n\n' + tip, setupKeyboard(policy.miniAppUrl));
    }
    return;
  }
  if (!allowed) {
    // На служебные апдейты (например, «пользователь заблокировал бота») ответ упал бы с 403.
    if (ctx.message) {
      await ctx.reply(`⛔ Доступ закрыт: это личный бот. Чтобы получить доступ, отправь владельцу бота свой id: ${ctx.from.id}`);
    } else if (ctx.callbackQuery) {
      await ctx.answerCallbackQuery({ text: '⛔ Доступ закрыт' });
    }
    return;
  }
  ctx.timeZone = zone ?? config.timeZone;
  ctx.miniAppUrl = policy.miniAppUrl ?? undefined;
  await next();
}
