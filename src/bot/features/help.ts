import { Composer, InlineKeyboard } from 'grammy';
import { COMMAND_MENU } from '../command-menu.ts';
import type { BotContext } from '../context.ts';
import { replyWithMenu } from '../entry-reply.ts';

const START_TEXT = 'Я считаю калории и БЖУ. Напиши, что съел, или отправь фото блюда.\n\n' +
  'Например, «2 яйца и тост с сыром». Выбери действие ниже или введи / для списка команд.';

const HELP_TEXT = `Я считаю калории. Напиши, что съел:
• «овсянка 80 г на молоке, банан, кофе с молоком»
• «банка тунца, 3 варёных яйца»
Граммовки необязательны — если их нет, порцию оценю сам.

Обед из «Вилки-Ложки» в Барнауле можно написать как обычно, например «2 филе минтая, цезарь и пюре». Покажу найденные блюда и спрошу, записывать ли их.
Начни с «Вилка» для поиска по меню или с «Дома» для обычной оценки. Если не указать вес, возьму порцию из меню.

Можешь прислать фото блюда, этикетки или штрихкода. В подписи можно указать «150 г», «2 по 125 г», «половина упаковки» или «330 мл».
Несколько ракурсов одной упаковки отправляй альбомом. Товары с разными штрихкодами присылай отдельно.`;

const COMMAND_LIST = COMMAND_MENU.map(({ command, description }) => `/${command} — ${description}`).join('\n');

function actions(ctx: BotContext) {
  const keyboard = new InlineKeyboard()
    .text('Сегодня', 'nav:today').text('За неделю', 'nav:week').row()
    .text('Вилка-Ложка', 'nav:vl').text('Все команды', 'nav:menu');
  if (ctx.miniAppUrl) keyboard.row().webApp('Открыть Mini App', ctx.miniAppUrl);
  return keyboard;
}

function showCommands(ctx: BotContext) {
  return replyWithMenu(ctx, 'Нажми на команду в списке\n\n' + COMMAND_LIST, actions(ctx));
}

export const helpFeature = new Composer<BotContext>();

helpFeature.command('start', ctx => replyWithMenu(ctx, START_TEXT, actions(ctx)));
helpFeature.command('help', ctx => {
  const zone = ctx.miniAppUrl ? '\n\nЕсли сменился часовой пояс, снова открой Mini App. Прошлые записи останутся на своих датах.' : '';
  return replyWithMenu(ctx, HELP_TEXT + zone + '\n\n' + COMMAND_LIST, actions(ctx));
});

// Даже если клиент не развернул подсказки Telegram, отправленный «/» покажет меню.
helpFeature.on('message:text').hears(/^\/\s*$/, showCommands);
helpFeature.callbackQuery('nav:menu', async ctx => {
  await ctx.answerCallbackQuery();
  await showCommands(ctx);
});
