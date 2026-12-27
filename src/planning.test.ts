import assert from 'node:assert/strict';
import test from 'node:test';
import { estimate, isAnswers, type Answers } from './planning.ts';

const example: Answers = { sex: 'f', age: 34, height: 168, weight: 78, level: 1, intent: 'keep' };

test('DRI: четыре уровня активности для каждого пола, округление калорий и граммов', () => {
  const expected = { f: [2220, 2390, 2530, 2780], m: [2580, 2770, 2970, 3230] };
  for (const sex of ['f', 'm'] as const) {
    for (const level of [0, 1, 2, 3] as const) {
      const result = estimate({ ...example, sex, level });
      assert.ok('goal' in result);
      assert.equal(result.maintenance, expected[sex][level]);
      assert.equal(result.goal, result.maintenance);
      const { protein, fat, carbs } = result.macroGoals;
      assert.ok(Math.abs(protein * 4 + fat * 9 + carbs * 4 - result.goal) <= 2);
    }
  }
});

test('поправка на цель применяется один раз, с ограничением и пересчётом БЖУ', () => {
  assert.deepEqual(estimate({ ...example, intent: 'lose' }), {
    goal: 2150, maintenance: 2390, shift: -240, macroGoals: { protein: 108, fat: 72, carbs: 268 },
  });
  assert.deepEqual(estimate({ ...example, intent: 'gain', sex: 'm', level: 3 }), {
    goal: 3530, maintenance: 3230, shift: 300, macroGoals: { protein: 177, fat: 118, carbs: 440 },
  });
});

test('специальные случаи и некорректные данные не дают автоматического плана', () => {
  for (const patch of [
    { age: 18 }, { age: 34.5 }, { weight: 140 }, { height: 20 }, { weight: 47 },
    { height: 155, weight: 62, age: 92, level: 0, intent: 'lose' }, { weight: 62, intent: 'lose' },
  ] as const) {
    assert.ok('error' in estimate({ ...example, ...patch }));
  }
  for (const patch of [
    { sex: '' }, { level: 4 }, { level: -1 }, { level: 1.1 }, { age: '20' }, { intent: null },
    { weight: NaN }, { weight: 70.001 }, { height: 164.01 }, { name: 'не сохранять' },
  ]) assert.equal(isAnswers({ ...example, ...patch }), false);
  assert.ok(isAnswers({ ...example, height: 167.3, weight: 75.51 }));
});
