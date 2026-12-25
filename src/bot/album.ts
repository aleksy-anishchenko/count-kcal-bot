// Первый снимок сразу занимает место в очереди пользователя. Остальные пополняют
// альбом вне очереди, пока первое сообщение ждёт завершения сбора.

import { setTimeout as sleep } from 'node:timers/promises';
import type { NextFunction } from 'grammy';
import type { Message } from 'grammy/types';
import type { BotContext } from './context.ts';

const ALBUM_WAIT_MS = 1000;

export function collectAlbums() {
  const collecting = new Map<string, Map<number, Message>>();
  return async (ctx: BotContext, next: NextFunction): Promise<void> => {
    const message = ctx.message;
    if (!message?.media_group_id) return next();

    const key = `${message.chat.id}:${message.media_group_id}`;
    const album = collecting.get(key);
    if (album) {
      album.set(message.message_id, message);
      return;
    }

    const messages = new Map<number, Message>([[message.message_id, message]]);
    collecting.set(key, messages);
    ctx.albumReady = sleep(ALBUM_WAIT_MS).then(() => {
      collecting.delete(key);
      return [...messages.values()].sort((a, b) => a.message_id - b.message_id);
    });
    await next();
  };
}
