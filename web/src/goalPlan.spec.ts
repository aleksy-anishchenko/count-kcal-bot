import { expect, test } from 'vitest'
import type { Plan } from './api'
import { compareModes, planUpdate, previewPlan, targetConflict, type PlanConsent } from './goalPlan'
import { defaultRatios, emptySettings, type Answers } from './planning'

const answers: Answers = { sex: 'f', age: 34, height: 168, weight: 78, level: 1, intent: 'lose' }
const today = '2026-03-04'
const plan: Plan = {
  setup: 'done', settings: emptySettings, hasAnswers: false, revision: 3, targetG: 73000,
  start: { day: '2026-02-01', weightG: 79000 }, weightG: null, latest: null, suggestReview: false,
}
const blank = { protein: null, fat: null, carbs: null }
const goals = { goal: null, macroGoals: blank, fiberGoal: 30, stepsGoal: 8000 }
const initial = { goals, settings: emptySettings }

test('недоступность одного режима не мешает сравнению остальных', () => {
  const [lose, keep, gain] = compareModes({ ...answers, weight: 62 })
  expect(lose.result).toHaveProperty('error')
  expect(keep.result).toMatchObject({ shift: 0 })
  expect(gain.result).toHaveProperty('goal')
  expect(targetConflict('lose', 78000, 80000)).toBe(true)
  expect(targetConflict('keep', 78000, 73000)).toBe(false)
})

test('значения по умолчанию не восстанавливаются поверх явной очистки БЖУ или частичных граммов', () => {
  const start = previewPlan(initial, 'lose', 2150)
  expect(start.settings.ratios).toEqual(defaultRatios)
  expect(start.goals).toMatchObject({ fiberGoal: 30, stepsGoal: 8000 })
  expect(previewPlan(initial, 'keep', 2390, true).goals.macroGoals).toEqual(blank)
  const one = { ...blank, protein: 98 }
  const saved = { ...initial, goals: { ...goals, macroGoals: one } }
  expect(previewPlan(saved, 'gain', 2630).goals.macroGoals).toEqual(one)
  expect(previewPlan(start, 'keep', 2390).goals.macroGoals).toEqual({ protein: 120, fat: 80, carbs: 298 })
})

test('запись веса, сохранение анкеты и изменение цели требуют независимого выбора', () => {
  const keep = previewPlan(initial, 'keep', 2390)
  const changed = { ...keep, goals: { ...keep.goals, entries: [{ personal: true }] } }
  const consent = { answers: { ...answers, intent: 'keep' as const }, remember: false, logWeight: false, targetG: plan.targetG }
  const expected = { ...keep.goals, settings: keep.settings, revision: 3, effectiveDay: today }
  expect(planUpdate(changed, plan, today, consent)).toEqual(expected)
  expect(planUpdate(keep, { ...plan, hasAnswers: true }, today, consent)).toEqual({ ...expected, answers: null })
  expect(planUpdate(keep, plan, today, { ...consent, targetG: null, logWeight: true }))
    .toEqual({ ...expected, targetG: null, initialWeightG: 78000 })
  expect(planUpdate(keep, plan, today, { ...consent, remember: true })).toEqual({ ...expected, answers: consent.answers })
})

test('замер передаётся только вместе с анкетой и отдельным согласием, прежний можно удалить', () => {
  const composition = { fatPercent: 33.5, day: today, method: 'scale' } as const
  const byComposition = previewPlan(initial, 'lose', 2270, false, 'dri2023-fm-v1')
  const consent = { answers, composition, remember: true, logWeight: false, targetG: plan.targetG }
  const update = (patch: Partial<PlanConsent>) =>
    planUpdate(byComposition, { ...plan, hasAnswers: true }, today, { ...consent, ...patch })
  expect(update({})).not.toHaveProperty('composition')
  expect(update({ rememberComposition: true })).toMatchObject({ answers, composition })
  expect(update({ rememberComposition: true, remember: false })).not.toHaveProperty('composition')
  expect(update({ rememberComposition: true, composition: { ...composition, method: 'estimate' } })).not.toHaveProperty('composition')
  expect(update({ hadComposition: true })).toMatchObject({ answers, composition: null })
  expect(update({ hadComposition: true, remember: false })).toMatchObject({ answers: null })
  expect(planUpdate(byComposition, plan, today)).not.toHaveProperty('composition')
})

test('смена формулы сохраняет граммы, но пересчитывает пропорциональные цели', () => {
  const source = 'dri2023-fm-v1'
  const current = previewPlan(initial, 'lose', 2150)
  const alternative = previewPlan(current, 'lose', 2270, false, source)
  expect(alternative.settings).toEqual({ mode: 'lose', calorieSource: source, ratios: defaultRatios })
  expect(alternative.goals.macroGoals).toEqual({ protein: 114, fat: 76, carbs: 283 })
  const fixed = { ...current, settings: { ...current.settings, ratios: null } }
  expect(previewPlan(fixed, 'lose', 2270, false, source).goals.macroGoals).toEqual(fixed.goals.macroGoals)
})
