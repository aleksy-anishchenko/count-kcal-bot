import type { Product } from './product.ts';

/** Оцениваем только основу, съеденное количество рассчитывается в коде. */
export function buildEstimatePrompt(product: Product, withPhotos = false): string {
  const basis = product.basisUnit === 'ml' ? '100 мл' : '100 г';
  return [
    `Продукт по штрихкоду: ${product.name}.`,
    `Упаковка: ${product.quantity ?? 'вес не указан'}.`,
    ...(product.composition ? [`Состав: ${product.composition}.`] : []),
    ...(withPhotos ? [
      'Сначала прочитай таблицу на фото. Если она видна, используй её и укажи source «label».',
      'Только если таблицы не видно, оцени по названию и составу, укажи source «estimate».',
    ] : ['Пищевой ценности в базе нет. Оцени калории и БЖУ по названию и составу.']),
    `Верни калории и БЖУ на ${basis}.`,
    `Ответь одним продуктом: название возьми как есть, amount — «${basis}».`,
  ].join('\n');
}
