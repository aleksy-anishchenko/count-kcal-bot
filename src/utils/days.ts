import { config } from '../config.ts';

// Форматтеры неизменяемые. Храним по одному для каждой зоны, не трогаем TZ процесса.
export function formatterByZone(locale: string, options: Intl.DateTimeFormatOptions) {
  const cache = new Map<string, Intl.DateTimeFormat>();
  return (timeZone = config.timeZone) => {
    let formatter = cache.get(timeZone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone });
      cache.set(timeZone, formatter);
    }
    return formatter;
  };
}

const dayKeyFormatter = formatterByZone('en-US', {
  year: 'numeric', month: '2-digit', day: '2-digit',
});

/** 'YYYY-MM-DD' в таймзоне пользователя, а не сервера. */
export function dayKey(date: Date = new Date(), timeZone?: string): string {
  const parts = Object.fromEntries(dayKeyFormatter(timeZone).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export type DiaryDate = { day: string; timeZone: string };

/** Оба значения фиксируются на момент отправки, в том числе для черновика. */
export function diaryDate(sentAt: Date, timeZone = config.timeZone): DiaryDate {
  return { day: dayKey(sentAt, timeZone), timeZone };
}

/**
 * Последние count дней, от старых к новым. `today` передают, если «сегодня» уже вычислено:
 * ровно в полночь два вызова dayKey() могли бы вернуть разные дни.
 */
export function lastDays(count: number, today: string = dayKey()): string[] {
  // В UTC от ключа дня — так не мешает перевод часов.
  const [year, month, day] = today.split('-').map(Number);
  const todayMs = Date.UTC(year, month - 1, day);
  return Array.from({ length: count }, (_, i) =>
    new Date(todayMs - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10),
  );
}
