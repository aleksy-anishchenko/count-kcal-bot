import { Composer, GrammyError, InlineKeyboard } from 'grammy';
import { createDraft, draftForMessage, readDraft, updateDraft, type Draft } from '../../db/drafts.ts';
import { cancelDraft } from '../../db/entries.ts';
import { readIndex } from '../../menu/cache.ts';
import { matchMeal } from '../../menu/match.ts';
import { chooseDish, fillKnownDishes, looksLikeMenu, mealFood, unanswered, type MenuMeal } from '../../menu/meal.ts';
import { recognizeFood } from '../../recognition/recognize-food.ts';
import { diaryDate } from '../../utils/days.ts';
import { truncate } from '../../utils/text.ts';
import type { BotContext } from '../context.ts';
import { formatFoodList, formatMealTotals } from '../format.ts';
import { saveAndReply } from '../save-entry.ts';
import { editText, getUserId, messageKey, MESSAGE_MAX_LENGTH, removeKeyboard, replyLong } from '../telegram-helpers.ts';

export const menuFeature = new Composer<BotContext>();
type Input = { mode: 'menu' | 'home' | 'auto'; query: string };
const cafe = /^(?:(?:я\s+)?(?:в|из|на)\s+)?вилк[аеуи](?:[\s–—-]+ложк[аеуи])?(?:\s+барнаул)?(?=$|[\s,:.–—-])[\s,:.]*(?:[–—-]\s+)?/i;
const intro = /^(?:сегодня[\s,:]+)?(?:(?:на\s+)?(?:обед|ужин|завтрак|перекус)[\s,:–—-]+)?/i;
const actionWord = /^(?:я\s+)?(?:съел[аи]?|поел[аи]?|взял[аи]?|заказал[аи]?|ел[аи]?)[\s,:]+/i;

export function parseMenuText(text: string, username: string): Input {
  const cmd = /^\/vl(?:@(\w+))?(?:\s+|$)/i.exec(text);
  if (cmd && (!cmd[1] || cmd[1].toLowerCase() === username.toLowerCase())) {
    return { mode: 'menu', query: text.slice(cmd[0].length) };
  }
  const query = text.replace(intro, '').replace(actionWord, '');
  if (cafe.test(query)) return { mode: 'menu', query: query.replace(cafe, '').replace(actionWord, '') };
  const home = /^дома[\s,:.–—-]+/i;
  if (home.test(query)) return { mode: 'home', query: query.replace(home, '') };
  return { mode: 'auto', query };
}

const expired = 'Этот вариант уже изменён, записан или устарел. Проверь /today.';
const shortDate = (day: string) => day.split('-').reverse().join('.');
const period = ({ from, to }: { from: string; to: string }) => `${shortDate(from)} — ${shortDate(to)}`;

function preview({ id, revision, meal }: Draft) {
  const buttons = new InlineKeyboard();
  const key = `vl:${id}:${revision}:`;
  const lines = [`🍽 Вилка-Ложка · Барнаул · ${period(meal)}`];
  if (meal.stale) lines.push('⚠️ Это сохранённое меню. Данные могут быть устаревшими.');
  lines.push('');
  for (const line of meal.lines) {
    if (line.food?.length) {
      lines.push(formatFoodList(line.food, { showCafe: false }));
      if (line.issue) lines.push(`⚠️ ${line.issue}`);
    } else if (line.food) {
      lines.push(`Пропущено: ${line.fragment}`);
    } else {
      lines.push(`❔ ${line.fragment} — ${line.issue || 'нужно выбрать блюдо'}`);
    }
  }
  const food = mealFood(meal);
  const next = unanswered(meal);
  if (food.length) lines.push('', `${next ? 'Пока' : 'За этот приём пищи'}: ${formatMealTotals(food)}`);
  if (next) {
    lines.push('', `Что делать с «${next.fragment}»?`);
    for (const [i, item] of next.candidates.slice(0, 6).entries()) {
      buttons.text(truncate(item.name, 55), key + i).row();
    }
    if (next.candidates.length > 6) lines.push('Здесь первые 6 вариантов. Можно отменить и написать точнее.');
    if (next.quantity && !next.candidates.length) {
      buttons.text(`≈ Оценить «${truncate(next.fragment, 29)}»`, key + 'estimate').row();
    }
    if (food.length || meal.lines.some(line => line !== next && !line.food)) {
      buttons.text(`Пропустить «${truncate(next.fragment, 25)}»`, key + 'skip').row();
    }
  } else {
    lines.push('Записать в дневник?');
    buttons.text('✅ Записать', key + 'save').row();
  }
  if (!meal.explicit && revision === 1) buttons.text('🏠 Оценить всё без меню', key + 'home').row();
  buttons.text('Отмена', key + 'cancel');
  for (const line of meal.lines) {
    const source = line.food?.[0]?.details;
    if (line.issue && source?.kind === 'vilka') {
      buttons.row().url(`Проверить «${truncate(source.card.name, 28)}»`, source.card.url);
    }
  }
  return { text: lines.join('\n'), buttons };
}

async function showDraft(ctx: BotContext, draft: Draft): Promise<void> {
  const { text, buttons } = preview(draft);
  if (ctx.callbackQuery && text.length <= MESSAGE_MAX_LENGTH) {
    try {
      await ctx.editMessageText(text, { reply_markup: buttons, link_preview_options: { is_disabled: true } });
      return;
    } catch (error) {
      if (error instanceof GrammyError && error.description.includes('message is not modified')) return;
      // Предыдущее сообщение могли удалить. Новые кнопки нужны в любом случае.
    }
  }
  await replyLong(ctx, text, buttons);
  if (ctx.callbackQuery) await removeKeyboard(ctx);
}

async function saveMeal(ctx: BotContext, meal: MenuMeal, draft?: Draft): Promise<void> {
  const food = mealFood(meal);
  await saveAndReply(ctx, { food, barcode: null, source: 'text' }, {
    entryText: meal.text, sentAt: new Date(meal.sentAt), kind: 'text', draft,
    skippedFragments: meal.lines.filter(line => !line.food?.length).map(line => line.fragment),
  });
  if (draft) await removeKeyboard(ctx);
}

async function showCafe(ctx: BotContext, cached: ReturnType<typeof readIndex>) {
  if (!cached) {
    await ctx.reply('Меню Барнаула пока недоступно. Попробуй /vl позже или начни с «Дома» для обычной оценки.');
    return;
  }
  const { index, stale } = cached;
  await ctx.reply(`🍽 Вилка-Ложка · Барнаул · все кафе\n${period(index)} · позиций: ${index.items.length}\n` +
    (stale ? '⚠️ Это сохранённая копия, актуальность не подтверждена.\n' : '') +
    '\nНапиши «2 филе минтая, цезарь и пюре» или «/vl пюре 100 г». ' +
    'Без веса возьму порцию из меню. Начни с «Дома» для обычной оценки.',
  { reply_markup: new InlineKeyboard().url('Меню на сайте', 'https://vilka-lozhka.ru/catalog/') });
}

menuFeature.callbackQuery('nav:vl', async ctx => {
  await ctx.answerCallbackQuery();
  await showCafe(ctx, readIndex());
});

/** false — сообщение остаётся в обычном распознавании текста. */
export async function handleMenuText(ctx: BotContext, text: string, input: Input, sentAt: Date): Promise<boolean> {
  const user = getUserId(ctx);
  const key = messageKey(ctx);
  const existing = draftForMessage(user, key);
  if (existing === 'expired') return true;
  if (existing) {
    await showDraft(ctx, existing);
    return true;
  }
  const explicit = input.mode === 'menu';
  const cached = readIndex(sentAt);
  if (!cached) {
    if (!explicit) return false;
    await showCafe(ctx, cached);
    return true;
  }
  const { index, stale } = cached;
  const lines = matchMeal(input.query, index.items);
  if (!explicit && !looksLikeMenu(lines)) return false;
  if (!lines.length) {
    await showCafe(ctx, cached);
    return true;
  }
  if (lines.length > 12) {
    await ctx.reply('Могу проверить по меню до 12 позиций за раз. Раздели список на несколько сообщений.');
    return true;
  }
  const meal: MenuMeal = {
    text, sentAt: sentAt.toISOString(), localDate: diaryDate(sentAt, ctx.timeZone),
    from: index.from, to: index.to, stale, explicit, lines,
  };
  await fillKnownDishes(meal);
  if (explicit && !stale && meal.lines.every(line => line.food?.length && !line.issue)) {
    await saveMeal(ctx, meal);
  } else {
    await showDraft(ctx, createDraft(user, key, meal));
  }
  return true;
}

menuFeature.callbackQuery(/^vl:(\d+):(\d+):(\d|save|cancel|skip|estimate|home)$/, async ctx => {
  const user = getUserId(ctx);
  const draft = readDraft(user, { id: Number(ctx.match[1]) });
  const revision = Number(ctx.match[2]);
  if (!draft || revision < 1 || revision > draft.revision) return ctx.answerCallbackQuery({ text: expired });
  if (revision < draft.revision) {
    // Новые кнопки могли не дойти. Показываем сохранённый результат без повтора действия.
    await ctx.answerCallbackQuery({ text: 'Этот вариант устарел. Показываю текущий обед.' });
    return showDraft(ctx, draft);
  }
  const { meal } = draft;
  const action = ctx.match[3];
  const next = unanswered(meal);
  // Данные кнопки присылает клиент. Допустимы только действия из текущего вопроса.
  const allowed = preview(draft).buttons.inline_keyboard.flat()
    .some(button => 'callback_data' in button && button.callback_data === ctx.callbackQuery.data);
  if (!allowed) return ctx.answerCallbackQuery({ text: expired });
  await ctx.answerCallbackQuery();
  if (action === 'cancel') {
    cancelDraft(user, draft.key, draft);
    await editText(ctx, 'Отменил. Ничего не записал.');
    return;
  }
  if (action === 'save') return saveMeal(ctx, meal, draft);
  if (action === 'home' || action === 'estimate') {
    // По кнопке «Оценить» нейросеть получает только спорную позицию.
    const text = action === 'home' ? meal.text : next!.fragment;
    const { food } = await recognizeFood({ text });
    if (!food.length || food.some(item => item.kcal === null)) {
      await ctx.reply('Не смог оценить калории. Ничего не записал. Можно отменить и прислать уточнение.');
      return;
    }
    if (action === 'home') {
      await saveAndReply(ctx, { food, source: 'text', barcode: null }, {
        entryText: meal.text, sentAt: new Date(meal.sentAt), kind: 'text', draft,
      });
      await removeKeyboard(ctx);
      return;
    }
    next!.food = food.map(item => ({ ...item, details: { kind: 'estimate' } }));
    next!.issue = undefined;
  } else if (next) {
    if (action === 'skip') next.food = [];
    else await chooseDish(meal, next, next.candidates[Number(action)]);
  }
  const updated = updateDraft(user, draft);
  if (!updated) return ctx.reply(expired);
  await showDraft(ctx, updated);
});
