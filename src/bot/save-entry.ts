import { InlineKeyboard } from 'grammy';
import type { Draft } from '../db/drafts.ts';
import { addEntry, findDuplicateEntry, getDaySummary } from '../db/entries.ts';
import type { Product } from '../products/product.ts';
import type { Recognition } from '../recognition/types.ts';
import { diaryDate } from '../utils/days.ts';
import { formatDayLabel, formatFoodList, formatMealTotals, formatSourceNote, formatTime, formatTotals } from './format.ts';
import type { BotContext } from './context.ts';
import { albumMemberKeys, getUserId, messageKey, replyLong } from './telegram-helpers.ts';

const DUPLICATE_WINDOW_MS = 30 * 60_000;

export type EntryMeta = {
  /** Текст или «📷 подпись» — его показывает /undo. */
  entryText: string;
  /** По нему считается день записи. */
  sentAt: Date;
  kind: 'text' | 'photo';
  product?: Product | null;
  draft?: Draft;
  skippedFragments?: string[];
};

/**
 * Ждёт хотя бы один продукт с калориями: на «ничего не оценил» отвечают обработчики — советы у текста и фото разные.
 * Продукт без калорий не записываем — он испортил бы итог дня, — но называем, чтобы он не пропал молча.
 */
export async function saveAndReply(
  ctx: BotContext,
  recognition: Recognition,
  { entryText, sentAt, kind, product = null, draft, skippedFragments = [] }: EntryMeta,
): Promise<void> {
  // Ответ на прошлое сообщение мог не дойти, и человек отправил текст снова. Записываем всё равно
  // (вдруг это второй кофе), но предупреждаем. Ищем до сохранения, иначе найдём саму эту запись.
  // Фото не проверяем: без подписи все они «📷 фото».
  const duplicate = kind === 'text'
    ? findDuplicateEntry(getUserId(ctx), entryText, new Date(sentAt.getTime() - DUPLICATE_WINDOW_MS), sentAt)
    : null;

  const food = recognition.food.filter((item) => item.kcal !== null);
  const skipped = recognition.food.filter((item) => item.kcal === null).map((item) => item.name);
  // Черновик до схемы 11 создавался в общем TZ. Переезд не сдвигает дату исходного обеда.
  const localDate = draft ? draft.meal.localDate ?? diaryDate(sentAt) : diaryDate(sentAt, ctx.timeZone);
  const entry = addEntry(getUserId(ctx), entryText, food, sentAt, draft?.key ?? messageKey(ctx), {
    memberKeys: albumMemberKeys(ctx), draft, localDate,
  });
  if (!entry) return;
  const { id, day } = entry;
  ctx.committed = { kind: 'saved', day };

  const lines = [
    '✅ Записал',
    '',
    formatFoodList(food),
    ...(food.some(item => item.details) ? [`За этот приём пищи: ${formatMealTotals(food)}`] : []),
    '',
    `Итого за ${formatDayLabel(day, ctx.timeZone)}: ${formatTotals(getDaySummary(getUserId(ctx), day))}`,
  ];
  if (skippedFragments.length) lines.push('', `Пропустил по твоему выбору: ${skippedFragments.join(', ')}.`);
  if (skipped.length > 0) {
    lines.push('', `⚠️ Не записал — не смог оценить калории: ${skipped.join(', ')}. ` +
      'Напиши отдельно, что это и сколько, — посчитаю.');
  }
  const sourceNote = formatSourceNote(recognition.source, product);
  if (sourceNote) lines.push('', sourceNote);
  if (product && ctx.album && ctx.album.length > 1) {
    lines.push('Учёл фото как ракурсы одного товара. Если были и другие блюда, пришли их отдельно.');
  }
  if (duplicate) {
    const when = formatTime(new Date(duplicate.createdAt), duplicate.timeZone ?? undefined);
    lines.push('', `⚠️ Точно такое же сообщение уже записано в ${when}. ` +
      'Если это повтор — нажми «↩️ Отменить».');
  }

  // id в кнопке: она отменит именно эту запись, когда бы её ни нажали.
  await replyLong(ctx, lines.join('\n'), new InlineKeyboard().text('↩️ Отменить', `undo:${id}`));
}
