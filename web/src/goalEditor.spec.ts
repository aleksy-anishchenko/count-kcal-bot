import { expect, test } from 'vitest'
import type { Goals } from './api'
import { createDraft, fieldText, gramEnergy, readGoals, readMacros, setField, switchUnit } from './goalEditor'
import { defaultRatios, emptySettings, type PlanSettings } from './planning'

const initial: Goals = {
  goal: 1800, macroGoals: { protein: 75, fat: 50, carbs: 188 }, fiberGoal: 25, stepsGoal: 8400,
}
const calculated: PlanSettings = { mode: 'lose', calorieSource: 'dri2023-v1', ratios: defaultRatios }
const balanced = { protein: 90, fat: 60, carbs: 225 }

test('предпросмотр в процентах не портит ручные граммы при возврате', () => {
  const draft = createDraft(initial, emptySettings)
  expect(gramEnergy(initial.macroGoals)).toBe(1502)
  for (let i = 0; i < 10; i++) {
    switchUnit(draft, true)
    expect(readMacros(draft)).toEqual({ ratios: defaultRatios, grams: balanced })
    switchUnit(draft, false)
  }
  expect(readGoals(draft, initial, emptySettings)).toEqual({ goals: initial, settings: emptySettings })
})

test('переключение единиц сохраняет пустые поля и частичный ручной ввод', () => {
  const noMacros = { ...initial, macroGoals: { protein: null, fat: null, carbs: null } }
  const draft = createDraft(noMacros, emptySettings)
  switchUnit(draft, true)
  switchUnit(draft, false)
  expect(readGoals(draft, noMacros, emptySettings)).toEqual({ goals: noMacros, settings: emptySettings })
  setField(draft, 'protein', '121')
  setField(draft, 'steps', '3200')
  switchUnit(draft, true)
  setField(draft, 'protein', '18,5')
  expect(fieldText(draft, 'protein')).toBe('18,5')
  switchUnit(draft, false)
  expect(fieldText(draft, 'protein')).toBe('121')
  expect(readGoals(draft, noMacros, emptySettings)).toEqual({
    goals: { ...initial, stepsGoal: 3200, macroGoals: { protein: 121, fat: null, carbs: null } },
    settings: emptySettings,
  })
})

test('доли хранятся в тысячных независимо от округления граммов', () => {
  const draft = createDraft(initial, calculated)
  draft.shares = { protein: '20,5', fat: '30.4', carbs: '49,1' }
  const ratios = { protein: 205, fat: 304, carbs: 491 }
  const expected = { ratios, grams: { protein: 92, fat: 61, carbs: 221 } }
  expect(readMacros(draft)).toEqual(expected)
  draft.kcal = '2000'
  expect(readMacros(draft)).toEqual({ ratios, grams: { protein: 103, fat: 68, carbs: 244 } })
  switchUnit(draft, false)
  expect(readMacros(draft)).toEqual({ ratios: null, grams: { protein: 103, fat: 68, carbs: 244 } })
  switchUnit(draft, true)
  draft.kcal = '1800'
  expect(readMacros(draft)).toEqual(expected)
  expect(readGoals(draft, initial, calculated)).toEqual({
    goals: { ...initial, macroGoals: expected.grams }, settings: { ...calculated, ratios },
  })
})

test('источник калорий меняется при правке самих калорий, режим и прочие цели остаются', () => {
  const draft = createDraft(initial, calculated)
  draft.kcal = '2000'
  expect(readGoals(draft, initial, calculated)).toEqual({
    goals: { ...initial, goal: 2000, macroGoals: { protein: 100, fat: 67, carbs: 249 } },
    settings: { ...calculated, calorieSource: 'manual' },
  })
  draft.kcal = ''
  expect(readGoals(draft, initial, calculated)).toMatchObject({ key: 'kcal' })
  switchUnit(draft, false)
  draft.grams.fat = ''
  expect(readGoals(draft, initial, calculated)).toEqual({
    goals: { ...initial, goal: null, macroGoals: { ...initial.macroGoals, fat: null } },
    settings: { ...emptySettings, mode: 'lose' },
  })
  expect(gramEnergy({ ...initial.macroGoals, fat: null })).toBeNull()
})

test('показываем остаток и превышение, не разрешаем некорректные доли и граммы', () => {
  const draft = createDraft(initial, calculated)
  draft.shares.carbs = '49,9'
  expect(readMacros(draft)).toMatchObject({ message: 'Осталось распределить 0,1%, чтобы получить 100%.' })
  draft.shares.carbs = '52'
  expect(readMacros(draft)).toMatchObject({ message: 'Уберите 2%, чтобы получить 100%.' })
  for (const invalid of ['-2', '1e2', '2.', '0', '50.01', '101', '']) {
    draft.shares.carbs = invalid
    expect(readGoals(draft, initial, calculated)).toMatchObject({ key: 'carbs' })
  }
  draft.shares.carbs = '50'
  for (const kcal of ['1', '99999', '1e3', '-500', '']) {
    draft.kcal = kcal
    expect(readGoals(draft, initial, calculated)).toHaveProperty('message')
  }
  switchUnit(draft, false)
  draft.grams.protein = '10000'
  expect(readGoals(draft, initial, calculated)).toMatchObject({ key: 'protein' })
})
