import type { DaySummary, EntryRow } from '../db/entries.ts';
import type { Product } from '../products/product.ts';
import type { FoodItem, NutritionSource } from '../recognition/types.ts';
import { dayKey, formatterByZone } from '../utils/days.ts';
import { truncate } from '../utils/text.ts';

// Ключ дня — дата без времени, поэтому форматируем как UTC-полночь.
const dayFormatter = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' });

export const formatDay = (day: string): string => dayFormatter.format(new Date(`${day}T00:00:00Z`));

// А created_at — настоящий момент. Для старых записей без time_zone сохраняем прежний TZ.
const timeFormatter = formatterByZone('ru-RU', { hour: '2-digit', minute: '2-digit' });

export const formatTime = (date: Date, timeZone?: string): string => timeFormatter(timeZone).format(date);

export const formatDayLabel = (day: string, timeZone?: string): string =>
  day === dayKey(new Date(), timeZone) ? 'сегодня' : formatDay(day);

export const formatNumber = (value: number | null | undefined): string =>
  (value == null ? '?' : String(Math.round(value)));

export function formatTotals(summary: Omit<DaySummary, 'day'>): string {
  const macro = (value: number | null, known: number) => {
    const partial = known > 0 && known < summary.foodCount ? ` (по ${known} из ${summary.foodCount})` : '';
    return formatNumber(value) + partial;
  };
  return `${formatNumber(summary.kcal)} ккал · Б ${macro(summary.protein, summary.proteinKnown)} / ` +
    `Ж ${macro(summary.fat, summary.fatKnown)} / У ${macro(summary.carbs, summary.carbsKnown)}`;
}

/** Складываем исходные значения до округления, как в дневной сводке SQLite. */
export function formatMealTotals(food: FoodItem[]): string {
  const macro = (key: 'protein' | 'fat' | 'carbs') => {
    const values = food.map(item => item[key]).filter(n => n !== null);
    return { sum: values.length ? values.reduce((a, b) => a + b, 0) : null, count: values.length };
  };
  const protein = macro('protein'), fat = macro('fat'), carbs = macro('carbs');
  return formatTotals({
    kcal: food.reduce((sum, item) => sum + (item.kcal ?? 0), 0), foodCount: food.length,
    protein: protein.sum, proteinKnown: protein.count, fat: fat.sum, fatKnown: fat.count,
    carbs: carbs.sum, carbsKnown: carbs.count,
  });
}

export function formatFoodList(food: FoodItem[], { showCafe = true } = {}): string {
  return food
    .map((item) => {
      const amount = item.amount ? ` — ${item.amount}` : '';
      const source = showCafe && item.details?.kind === 'vilka' ? ' · Вилка-Ложка'
        : item.details?.kind === 'estimate' ? ' · оценка' : '';
      return `• ${item.name}${source}${amount} — ${formatNumber(item.kcal)} ккал ` +
        `(Б${formatNumber(item.protein)} / Ж${formatNumber(item.fat)} / У${formatNumber(item.carbs)})`;
    })
    .join('\n');
}

/** Для текста — null. Для Роскачества — обязательно со ссылкой: условие их API. */
export function formatSourceNote(source: NutritionSource, product: Product | null): string | null {
  if (source === 'label') {
    const link = product?.origin === 'rskrf' ? ` Товар в Роскачестве — ${product.link ?? 'https://rskrf.ru'}` : '';
    return '📷 По этикетке.' + link;
  }
  if (product) {
    const estimated = source === 'name';
    if (product.origin === 'rskrf') {
      return (estimated
        ? '🏅 Товар опознан по штрихкоду в базе Роскачества, калории оценены по названию. '
        : '🏅 Числа с упаковки по данным Роскачества. ') + (product.link ?? 'https://rskrf.ru');
    }
    return estimated
      ? '📦 Товар опознан по штрихкоду в Open Food Facts, калории оценены по названию.'
      : '📦 Числа с упаковки по базе Open Food Facts.';
  }
  switch (source) {
    case 'estimate': return '📷 Оценка по фото, приблизительная. Подпись с граммовкой сделает её точнее.';
    default: return null;
  }
}

/** `summary` — сводка дня уже после удаления. */
export function formatRemovedEntry(removed: EntryRow, summary: DaySummary, timeZone?: string): string {
  const when = `${formatDay(removed.day)} ${formatTime(new Date(removed.createdAt), removed.timeZone ?? undefined)}`;
  const dayLabel = formatDayLabel(removed.day, timeZone);
  return [
    // Без кавычек вокруг текста: в нём бывают свои «». Длинный текст без обрезки не ушёл бы в Telegram.
    `↩️ Удалил запись от ${when}:\n${truncate(removed.text, 300)}`,
    '',
    summary.foodCount === 0
      ? `За ${dayLabel} записей больше нет.`
      : `Итого за ${dayLabel}: ${formatTotals(summary)}`,
  ].join('\n');
}
