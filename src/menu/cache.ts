import { db } from '../db/connection.ts';
import type { MenuCard, MenuIndex, MenuItem } from './types.ts';
import { fetchCard, fetchIndex } from './vilka.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const INDEX_KEY = 'index';
// sv-SE даёт YYYY-MM-DD. Период меню меняется в полночь по местному времени Барнаула.
const barnaulDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Barnaul' });

const select = db.prepare('SELECT payload, fetched_at AS fetchedAt FROM menu_cache WHERE cache_key = ?');
const save = db.prepare('INSERT OR REPLACE INTO menu_cache (cache_key, payload, fetched_at) VALUES (?, ?, ?)');

function read<T>(key: string) {
  const row = select.get(key) as { payload: string; fetchedAt: number } | undefined;
  return row ? { value: JSON.parse(row.payload) as T, fetchedAt: row.fetchedAt } : null;
}

export function storeIndex(index: MenuIndex, fetchedAt = Date.now()): void {
  save.run(INDEX_KEY, JSON.stringify(index), fetchedAt);
}

export function storeCard(card: MenuCard, fetchedAt = Date.now()): void {
  save.run(card.url, JSON.stringify(card), fetchedAt);
}

function active(index: MenuIndex, today: string): boolean {
  return index.from <= today && today <= index.to;
}

export function readIndex(sentAt = new Date()): { index: MenuIndex; stale: boolean } | null {
  const cached = read<MenuIndex>(INDEX_KEY);
  if (!cached) return null;
  const now = Date.now();
  const stale = now - cached.fetchedAt >= DAY_MS || !active(cached.value, barnaulDate.format(now))
    || !active(cached.value, barnaulDate.format(sentAt));
  return { index: cached.value, stale };
}

let indexRequest: Promise<void> | undefined;

export async function refreshIndex(load = fetchIndex): Promise<void> {
  if (indexRequest) return indexRequest;
  const cached = readIndex();
  if (cached && !cached.stale) return;

  indexRequest = load().then(index => {
    const today = barnaulDate.format(Date.now());
    // Пока шла загрузка, могла смениться неделя или появиться более свежая копия.
    const previous = readIndex()?.index;
    if (previous && (index.from < previous.from || (active(previous, today) && !active(index, today)))) {
      throw new Error('Вилка-Ложка вернула меню за другую неделю');
    }
    storeIndex(index);
  });
  try {
    await indexRequest;
  } finally {
    indexRequest = undefined;
  }
}

type CardResult = { card: MenuCard; stale: boolean };
const cardRequests = new Map<string, Promise<CardResult>>();

export async function getCard(item: MenuItem, load = fetchCard): Promise<CardResult> {
  // Если на том же URL появилось другое блюдо, его нельзя считать по старой карточке.
  const key = JSON.stringify([item.url, item.name]);
  const pending = cardRequests.get(key);
  if (pending) return pending;
  const row = read<MenuCard>(item.url);
  const cached = row?.value.name === item.name ? row : null;
  if (cached && Date.now() - cached.fetchedAt < 7 * DAY_MS) return { card: cached.value, stale: false };

  const request = load(item).then(
    card => {
      storeCard(card);
      return { card, stale: false };
    },
    (error: unknown) => {
      // При сбое сайта не меняем дату загрузки, чтобы в следующий раз повторить запрос.
      if (!cached) throw error;
      return { card: cached.value, stale: true };
    },
  );
  cardRequests.set(key, request);
  try {
    return await request;
  } finally {
    cardRequests.delete(key);
  }
}
