import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeDb } from '../db/connection.ts';
import { parsePortion } from '../nutrition/portion.ts';
import { matchMeal } from './match.ts';
import { calculateDish, looksLikeMenu } from './meal.ts';
import type { MenuCard } from './types.ts';

after(() => closeDb());

const card: MenuCard = {
  name: 'Чай', url: 'https://vilka-lozhka.ru/catalog/detail/chai/', unit: 'ml',
  portion: 250, kcal: 34.7, protein: null, fat: 0, carbs: 8.2,
};
const week = { from: '2026-12-23', to: '2026-12-29', stale: false };
function calculate(text: string, values: Partial<MenuCard> = {}) {
  const portion = parsePortion(text);
  assert.ok(portion);
  return calculateDish({ ...card, ...values }, portion, week);
}

test('миллилитры, доли, дробные значения и неизвестный белок', () => {
  const half = calculate('полпорции');
  assert.equal(half?.amount, '0,5 × 250 мл = 125 мл');
  assert.equal(half?.kcal, 43.375);
  assert.equal(half?.protein, null);
  assert.equal(half?.fat, 0);
  assert.equal(half?.carbs, 10.25);
  assert.equal(calculate('2 по 150 мл')?.kcal, 104.1);
  assert.equal(calculate('100 г'), null);
});

test('без известной массы нужно количество в граммах, штука и порция различаются', () => {
  const weighed = { name: 'Рёбра, кг', unit: 'g' as const, portion: 100 };
  assert.equal(calculate('1 порция', weighed), null);
  assert.equal(calculate('200 г', weighed)?.kcal, 69.4);
  assert.equal(calculate('2 шт', { name: 'Вареники', unit: 'g', portion: 180 }), null);
  assert.equal(calculate('1 порция', { portion: null }), null);
  assert.equal(calculate('100 мл', { portion: null })?.kcal, 34.7);
});

test('разные массы в названии и карточке требуют уточнения до умножения порций', () => {
  const fries = { name: 'Картофель фри 100 гр', unit: 'g' as const, portion: 150 };
  assert.equal(calculate('2 порции', fries), null);
  assert.equal(calculate('120 г', fries)?.amount, '120 г');
});

test('сочетание блюд из столовой распознаётся и при нескольких вариантах, одиночный кофе не перехватывается', () => {
  const items = ['Борщ с говядиной', 'Котлета из говядины', 'Котлета куриная', 'Латте']
    .map((name, i) => ({ name, category: ['Супы', 'Горячие блюда', 'Горячие блюда', 'Кофе'][i], url: String(i) }));
  assert.equal(looksLikeMenu(matchMeal('борщ и котлета', items)), true);
  assert.equal(looksLikeMenu(matchMeal('борщ', items)), true);
  assert.equal(looksLikeMenu(matchMeal('латте и банан', items)), false);
});
