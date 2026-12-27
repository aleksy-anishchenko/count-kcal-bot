import { expect, test } from 'vitest'
import type { Day, Entry } from './api'
import { calories, dailyProgress, dateLabel, entryTotal, goalProgress, goalsSummary, quantity, shiftDay, weeklyAverage } from './diary'

function day(kcal: number, foodCount = 1, kcalKnown = foodCount): Day {
  return {
    day: '2026-12-27', goal: null, kcal, foodCount, kcalKnown, fiber: null, fiberKnown: 0,
    protein: null, fat: null, carbs: null, proteinKnown: 0, fatKnown: 0, carbsKnown: 0,
  }
}

test('вчера и завтра не зависят от часового пояса устройства', () => {
  expect(shiftDay('2027-01-01', -1)).toBe('2026-12-31')
  expect(shiftDay('2024-02-28', 1)).toBe('2024-02-29')
  expect(dateLabel('2024-02-29')).toBe('29 февраля')
})

test('нулевые калории, пустой дневник и неизвестная калорийность различаются', () => {
  expect(calories(day(0, 0))).toBe(0)
  expect(calories(day(0, 1))).toBe(0)
  expect(calories(day(0, 1, 0))).toBeNull()
  expect(quantity(null)).toBe('—')
  expect(calories(day(55, 2, 1))).toBe(55)
})

test('для обеда складываем значения до округления, пропущенная калорийность не считается нулём', () => {
  const entry: Entry = {
    id: 1, time: '13:20', food: [153, 394.45, 120.45].map((kcal, id) => ({
      id, kcal, name: String(id), amount: null, protein: null, fat: null, carbs: null,
    })),
  }
  expect(quantity(entryTotal(entry))).toBe('668')
  entry.food[1].kcal = null
  expect(entryTotal(entry)).toBeNull()
})

test('остаток считаем только при заданной цели и известной калорийности всех блюд', () => {
  expect(dailyProgress(day(668), null)).toBeNull()
  expect(dailyProgress(day(668, 3, 2), 2000)).toBeNull()
  expect(dailyProgress(day(0, 0), 2000)).toEqual({ left: 2000, percent: 0 })
  expect(dailyProgress(day(1368), 2000)).toEqual({ left: 632, percent: 68 })
  expect(dailyProgress(day(1999), 2000)).toEqual({ left: 1, percent: 99 })
  expect(dailyProgress(day(1999.8), 2000)).toEqual({ left: 0, percent: 100 })
  expect(dailyProgress(day(2200), 2000)).toEqual({ left: -200, percent: 110 })
})

test('БЖУ используют свои цели в граммах, различают неизвестное значение, ноль и превышение', () => {
  expect(goalProgress(91, null)).toBeNull()
  expect(goalProgress(null, 120)).toBeNull()
  expect(goalProgress(0, 120)).toEqual({ left: 120, percent: 0 })
  expect(goalProgress(91.2, 120)).toEqual({ left: 29, percent: 76 })
  expect(goalProgress(70, 70)).toEqual({ left: 0, percent: 100 })
  expect(goalProgress(87, 70)).toEqual({ left: -17, percent: 124 })
})

test('в профиле можно оставить белки и углеводы без цели по калориям и жирам', () => {
  expect(goalsSummary({ goal: null, macroGoals: { protein: 120, fat: null, carbs: 220 }, fiberGoal: null, stepsGoal: null }))
    .toBe('Б 120 г · У 220 г')
})

test('среднее исключает сегодняшний день, дни без записей и неполные данные', () => {
  expect(weeklyAverage([day(0, 0), day(30, 2, 1), day(100)])).toBeNull()
  expect(weeklyAverage([day(0, 0), day(1800), day(1700), day(50, 2, 1), day(100)])).toBe(1750)
})
