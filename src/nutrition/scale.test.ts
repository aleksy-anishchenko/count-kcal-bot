import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scale } from './scale.ts';

test('сохраняет точность до вывода, неизвестный показатель отличается от нулевого', () => {
  assert.equal(scale(90, 85), 76.5);
  assert.equal(scale(90, 85) * 2, 153);
  assert.equal(scale(200, 100, 250), 80);
  assert.equal(scale(0, 150), 0);
  assert.equal(scale(null, 150), null);
});

test('не пропускает отрицательные, бесконечные и нулевые величины порций', () => {
  for (const n of [0, -1, NaN, Infinity]) {
    assert.throws(() => scale(1, n), RangeError);
    assert.throws(() => scale(1, 100, n), RangeError);
    if (n !== 0) assert.throws(() => scale(n, 100), RangeError);
  }
});
