import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareMaintenance, compositionEnergy, compositionMasses, defaultRatios, emptySettings,
  estimate, isAnswers, isBodyComposition, isPlanSettings, isRatios,
  macroEnergy, macrosFromRatios, type Answers, type BodyComposition,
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

const profile: Answers = { sex: 'f', age: 41, height: 171.3, weight: 81.25, level: 1, intent: 'keep' };
const measurement: BodyComposition = { fatPercent: 29.3, method: 'scale', day: '2024-02-29' };

test('DRI 2023, приложение Q, разделы 3.1 и 4.1 — расход по составу тела до и после округления', () => {
  // Отдельный расчёт по таблицам для 23,80625 кг жира и 57,44375 кг безжировой массы.
  const expected = {
    f: [[2423.6506875, 2420], [2640.18275, 2640], [2818.290125, 2820], [3089.620625, 3090]],
    m: [[2636.895875, 2640], [2803.4945625, 2800], [2984.425625, 2980], [3245.4279375, 3250]],
  };
  for (const sex of ['f', 'm'] as const) {
    for (const level of [0, 1, 2, 3] as const) {
      const input = { ...profile, sex, level };
      const [raw, rounded] = expected[sex][level];
      assert.ok(Math.abs(compositionEnergy(input, measurement.fatPercent) - raw) < 1e-9, `${sex}, ${level}`);
      const plan = estimate(input, measurement);
      assert.ok('goal' in plan);
      assert.equal(plan.maintenance, rounded);
      assert.equal(plan.goal, rounded);
    }
  }
});

test('жировая и безжировая массы сохраняют общий вес без промежуточного округления', () => {
  for (const weight of [35, profile.weight, 250]) {
    for (const fatPercent of [1, measurement.fatPercent, 75]) {
      const { fatKg, leanKg } = compositionMasses(weight, fatPercent);
      assert.ok(Math.abs(fatKg + leanKg - weight) < 1e-10);
      assert.ok(Math.abs(leanKg - weight * (100 - fatPercent) / 100) < 1e-10);
    }
  }
});

test('состав тела требует допустимых доли, способа замера и календарной даты', () => {
  for (const method of ['scale', 'dxa', 'caliper', 'estimate']) {
    assert.ok(isBodyComposition({ ...measurement, method }));
  }
  for (const fatPercent of [1, 75]) assert.ok(isBodyComposition({ ...measurement, fatPercent }));
  for (const fatPercent of [0.9, 75.1, 28.55, '20', NaN, Infinity, null]) {
    assert.equal(isBodyComposition({ ...measurement, fatPercent }), false);
  }
  for (const patch of [
    { day: '2025-02-29' }, { day: '2024-2-29' }, { day: '2024-02-29T00:00:00Z' },
    { method: 'unknown' }, { leanKg: 50 },
  ]) assert.equal(isBodyComposition({ ...measurement, ...patch }), false);
  const settings = { mode: 'keep', calorieSource: 'dri2023-fm-v1', ratios: defaultRatios };
  assert.ok(isPlanSettings(settings));
  assert.equal(isPlanSettings({ ...settings, mode: null }), false);
});

test('оценка на глаз доступна только для сравнения поддержания с изменением на ±2 п. п.', () => {
  const rough = { ...measurement, method: 'estimate' } as const;
  assert.ok('error' in estimate(profile, rough));
  assert.deepEqual(compareMaintenance({ ...profile, intent: 'lose' }, rough), {
    standard: 2410, byComposition: 2640,
    examples: [{ percent: 27.3, kcal: 2680 }, { percent: 31.3, kcal: 2600 }],
  });
  for (const [fatPercent, percent] of [[1, 3], [75, 73]]) {
    const result = compareMaintenance(profile, { ...rough, fatPercent });
    assert.deepEqual(result?.examples.map(item => item.percent), [percent]);
  }
  assert.equal(compareMaintenance(profile, { ...rough, fatPercent: 0 }), undefined);
});

test('поправка на цель и БЖУ считаются по выбранному замеру с тем же лимитом в 300 ккал', () => {
  assert.deepEqual(estimate({ ...profile, intent: 'lose' }, { ...measurement, method: 'dxa' }), {
    maintenance: 2640, goal: 2380, shift: -260, macroGoals: { protein: 119, fat: 79, carbs: 298 },
  });
  assert.deepEqual(estimate({ ...profile, sex: 'm', level: 3, intent: 'gain' }, { ...measurement, method: 'caliper' }), {
    maintenance: 3250, goal: 3550, shift: 300, macroGoals: { protein: 178, fat: 118, carbs: 444 },
  });
});

test('состав тела не отменяет ограничения обоих способов расчёта', () => {
  const lose = { ...profile, intent: 'lose' } as const;
  const elderly = { ...lose, age: 83, height: 155, weight: 62, level: 0 } as const;
  // По составу тела вышло бы 1720 ккал, но обычный расчёт даёт меньше 1600.
  assert.ok('error' in estimate(elderly, { ...measurement, fatPercent: 20 }));
  assert.ok('goal' in estimate(lose));
  assert.ok('error' in estimate(lose, { ...measurement, fatPercent: 75 }));
  const low = { ...profile, age: 90, height: 150, weight: 50, level: 0 } as const;
  const highFat = { ...measurement, fatPercent: 62 };
  assert.ok('goal' in estimate(low));
  assert.ok('error' in estimate(low, highFat));
  assert.equal(compareMaintenance(low, highFat)?.byComposition, null);
  for (const patch of [{ age: 18 }, { weight: 48 }, { weight: 120 }]) {
    assert.ok('error' in estimate({ ...profile, ...patch }, measurement));
    assert.equal(compareMaintenance({ ...profile, ...patch }, measurement), undefined);
  }
});
