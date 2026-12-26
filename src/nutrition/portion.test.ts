import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFractions, parseMeasure, parsePortion, portionAmount, type Quantity } from './portion.ts';

const grams = (value: number): Quantity => ({ value, unit: 'g' });
const ml = (value: number): Quantity => ({ value, unit: 'ml' });

test('типографские дроби в массе, количестве и смешанных числах', () => {
  assert.equal(normalizeFractions('½ пюре, ¼ салата, 1½ филе'), '0.5 пюре, 0.25 салата, 1.5 филе');
  assert.equal(normalizeFractions('1 ¾ порции'), '1.75 порции');
  assert.deepEqual(parseMeasure('¼ кг'), grams(250));
  assert.deepEqual(parseMeasure('1½ л'), ml(1500));
  assert.deepEqual(parsePortion('½'), { kind: 'servings', unit: 'pack', count: 0.5 });
  assert.deepEqual(parsePortion('1½ порции'), { kind: 'servings', unit: 'serving', count: 1.5 });
  for (const text of ['½½ пачки', '1/2½ г', '½2 порции', '1,5½ кг']) assert.equal(parsePortion(text), null, text);
});

test('строгая масса и объём сохраняют единицы и дробные значения', () => {
  for (const [text, expected] of [
    ['100г', grams(100)], ['0,5 кг', grams(500)], ['200 граммов', grams(200)], ['500 гр.', grams(500)],
    ['1/2 кг', grams(500)], ['0.25 г', grams(0.25)], ['330 мл', ml(330)], ['1 л', ml(1000)],
    ['0.5 L', ml(500)], ['1,5 литра', ml(1500)], ['0,1 kg', grams(100)],
  ] as const) {
    assert.deepEqual(parseMeasure(text), expected, text);
  }
  for (const text of ['2 по 100 г', 'вес 100 г', '100 г и 100 мл', '100', null, undefined]) {
    assert.equal(parseMeasure(text), null);
  }
});

test('явная масса и множители имеют приоритет над стандартной порцией', () => {
  for (const [text, expected] of [
    ['я съела 150 г', grams(150)], ['съел 2 по 125 г', grams(250)], ['2 шт. по 85 г', grams(170)],
    ['2×125 г', grams(250)], ['2x0.125 kg', grams(250)], ['250 мл х 2', ml(500)],
    ['выпил 2 по 0,25 л', ml(500)], ['половину упаковки 250 г', grams(125)],
  ] as const) {
    const portion = parsePortion(text);
    assert.ok(portion, text);
    assert.deepEqual(portionAmount(portion, grams(900)), expected, text);
  }
});

test('для количества и доли нужна известная масса порции', () => {
  for (const [text, n] of [
    ['съел половину', 0.5], ['полпорции', 0.5], ['0,5 порции', 0.5],
    ['четверть пачки', 0.25], ['1/4 упаковки', 0.25], ['всю банку', 1], ['2 порции', 2],
  ] as const) {
    const portion = parsePortion(text);
    assert.ok(portion, text);
    assert.equal(portionAmount(portion), null);
    assert.deepEqual(portionAmount(portion, grams(250)), grams(250 * n));
  }
});

test('неизвестные единицы, отрицательные величины, диапазоны и противоречивое количество — уточнение', () => {
  for (const text of [
    '2', '0 г', '-10 г', '0/0 кг', '1/0 пачки', '150–200 г', '0 по 125 г', '2 по -125 г',
    '2 упаковки 250 г', '2 125 г', 'три ложки', '125 г и 150 г', '150 г, 300 мл', 'съел не 150 г', '1e100 г',
  ]) {
    assert.equal(parsePortion(text), null, text);
  }
});
