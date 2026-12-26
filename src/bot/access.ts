import { InlineKeyboard, type NextFunction } from 'grammy';
import { hasAccess, type AccessPolicy } from '../access.ts';
import { config } from '../config.ts';
import { pendingInvite, rememberInvite } from '../db/invites.ts';
import { markBeforeSetup, profileTimeZone } from '../db/profiles.ts';
import type { BotContext } from './context.ts';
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
      await ctx.answerCallbackQuery({ text: allowed ? 'Сначала открой Mini App через /start.' : '⛔ Доступ закрыт' });
    } else if (ctx.message) {
      // Повтор /start восстанавливает кнопку, даже если Telegram не доставил первый ответ.
      if (!allowed && policy.ownerId && ctx.message.text && ctx.hasCommand('start')) {
        const code = ctx.match.trim();
        const invited = code ? rememberInvite(policy.ownerId, id, code) : pendingInvite(policy.ownerId, id);
        if (invited) {
          await ctx.reply('Открой Mini App и подтверди приглашение. Часовой пояс определится автоматически.', {
            reply_markup: new InlineKeyboard().webApp('Открыть Mini App', policy.miniAppUrl),
          });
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
      await ctx.reply(intro + '\n\n' + tip, {
        reply_markup: new InlineKeyboard().webApp('Открыть Mini App', policy.miniAppUrl),
      });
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
