import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultRatios, emptySettings, estimate, isAnswers, isPlanSettings, isRatios,
  macroEnergy, macrosFromRatios, type Answers,
} from './planning.ts';

const example: Answers = { sex: 'f', age: 34, height: 168, weight: 78, level: 1, intent: 'keep' };

test('БЖУ в тысячных сохраняют доли, расхождение в ручных граммах измеряется отдельно', () => {
  assert.deepEqual(macrosFromRatios(1800, defaultRatios), { protein: 90, fat: 60, carbs: 225 });
  assert.equal(1800 - macroEnergy({ protein: 75, fat: 50, carbs: 188 }), 298);
  for (const ratios of [defaultRatios, { protein: 234, fat: 276, carbs: 490 }]) {
    for (let kcal = 1300; kcal <= 5500; kcal++) {
      assert.ok(Math.abs(kcal - macroEnergy(macrosFromRatios(kcal, ratios))) <= 2);
    }
  }
});

test('настройки допускают старые цели без источника и отвергают некорректные доли и скрытые поля', () => {
  assert.ok(isPlanSettings(emptySettings));
  const valid = { mode: 'keep', calorieSource: 'dri2023-v1', ratios: defaultRatios };
  assert.ok(isPlanSettings(valid));
  for (const patch of [
    { protein: 201 }, { protein: '200' }, { protein: 200.5, fat: 299.5 }, { carbs: 0, fat: 800 }, { other: 0 },
  ]) {
    const ratios = { ...defaultRatios, ...patch };
    assert.equal(isRatios(ratios), false);
    assert.equal(isPlanSettings({ ...valid, ratios }), false);
  }
  for (const patch of [{ mode: null }, { mode: 'fast' }, { calorieSource: 'test' }, { age: 30 }]) {
    assert.equal(isPlanSettings({ ...valid, ...patch }), false);
  }
});

test('три режима одной анкеты используют одинаковое поддержание, без повторного учёта активности', () => {
  for (const [intent, goal] of [['lose', 2150], ['keep', 2390], ['gain', 2630]] as const) {
    const result = estimate({ ...example, intent });
    assert.ok('goal' in result);
    assert.equal(result.maintenance, 2390);
    assert.equal(result.goal, goal);
    assert.equal(result.shift, goal - 2390);
  }
});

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
