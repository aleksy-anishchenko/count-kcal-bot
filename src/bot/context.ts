import type { Context } from 'grammy';
import type { Message } from 'grammy/types';

export type AlbumFlavor = {
  /** Таймер запускается при поступлении первого снимка, ожидание идёт внутри очереди. */
  albumReady?: Promise<Message[]>;
  /** Все сообщения альбома по порядку — у первого сообщения альбома (см. album.ts). */
  album?: Message[];
};

export type BotContext = Context & AlbumFlavor & {
  miniAppUrl?: string;
  /** Зона пользователя при поступлении сообщения, до ожидания очереди и распознавания. */
  timeZone?: string;
  /** После фиксации в SQLite при сбое доставки нельзя предлагать выполнить команду повторно. */
  committed?: { kind: 'saved' | 'removed' | 'cleared'; day: string };
};
