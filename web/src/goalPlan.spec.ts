import { expect, test } from 'vitest'
import type { Plan } from './api'
import { compareModes, planUpdate, previewPlan, targetConflict } from './goalPlan'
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
