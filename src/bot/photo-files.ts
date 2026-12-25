import type { Context } from 'grammy';
import { config } from '../config.ts';
import type { Image } from '../recognition/types.ts';
import { networkSignal } from '../utils/deadline.ts';

const FILE_LIMIT = 10 * 1024 * 1024;
// Base64 увеличит размер примерно на треть. Оставляем запас до 48 МиБ на JSON и текст.
const ALBUM_LIMIT = 32 * 1024 * 1024;

export type ImageFile = { fileId: string; mime: Image['mime']; size: number | undefined };

export class ImageSizeError extends Error {
  constructor(single: boolean) {
    super(single
      ? 'Картинка больше 10 МБ. Уменьши её или пришли обычным фото.'
      : 'Альбом больше 32 МБ. Раздели его на несколько сообщений или уменьши фотографии.');
  }
}

function checkSize(fileBytes: number, totalBytes: number): void {
  if (fileBytes > FILE_LIMIT) throw new ImageSizeError(true);
  if (totalBytes > ALBUM_LIMIT) throw new ImageSizeError(false);
}

export async function downloadImages(ctx: Context, files: ImageFile[]): Promise<Image[]> {
  let declared = 0;
  for (const { size = 0 } of files) {
    declared += size;
    checkSize(size, declared);
  }

  // Telegram не всегда присылает размер. Читаем поток до лимита, по два файла за раз.
  let total = 0;
  const images: Image[] = [];
  const controller = new AbortController();
  async function download({ fileId, mime }: ImageFile): Promise<Image> {
    const signal = AbortSignal.any([controller.signal, networkSignal(30_000)]);
    // В типах grammY используется abort-controller. В рантайме достаточно стандартного сигнала Node.
    const file = await ctx.api.getFile(fileId, signal as Parameters<typeof ctx.api.getFile>[1]);
    if (!file.file_path) throw new Error('Telegram не вернул file_path');
    const res = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`, { signal });
    if (!res.ok || !res.body) throw new Error(`Telegram: ошибка скачивания, HTTP ${res.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
      size += chunk.length;
      total += chunk.length;
      checkSize(size, total);
      chunks.push(chunk);
    }
    return { bytes: Buffer.concat(chunks, size), mime };
  }

  try {
    for (let i = 0; i < files.length; i += 2) {
      images.push(...await Promise.all(files.slice(i, i + 2).map(download)));
    }
    return images;
  } finally {
    controller.abort();
  }
}
