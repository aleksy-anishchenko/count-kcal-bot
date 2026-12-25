import type { Product } from './product.ts';

/** Оцениваем только основу, съеденное количество рассчитывается в коде. */
export function buildEstimatePrompt(product: Product): string {
  const basis = product.basisUnit === 'ml' ? '100 мл' : '100 г';
  return [
    `Продукт по штрихкоду: ${product.name}.`,
    `Упаковка: ${product.quantity ?? 'вес не указан'}.`,
    ...(product.composition ? [`Состав: ${product.composition}.`] : []),
    `Пищевой ценности в базе нет: оцени калории и БЖУ на ${basis} по названию и составу.`,
    `Ответь одним продуктом: название возьми как есть, amount — «${basis}».`,
  ].join('\n');
}
