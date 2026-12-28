import { expect, test } from 'vitest'
import type { Plan } from './api'
import { kg, offerMaintenance, parseWeight, shortDate, weightProgress, weightSeries } from './weights'

test('килограммы с точкой или запятой превращаются в целые граммы без потери точности', () => {
  for (const [input, grams] of [['1', 1000], [' 75,4 ', 75_400], ['69.01', 69_010], ['999,99', 999_990]] as const) {
    expect(parseWeight(input)).toBe(grams)
    expect(parseWeight(kg(grams))).toBe(grams)
  }
  for (const invalid of ['', ' ', '-30', '2.', '.2', '1e2', '0,99', '60.99.5', '75,001', '1000']) {
    expect(parseWeight(invalid)).toBeNull()
  }
  expect(kg(75_000)).toBe('75,0')
  expect(kg(10)).toBe('0,01')
})

test('прогресс одинаково учитывает набор и снижение, поддержание веса обходится без процентов', () => {
  expect(weightProgress(80_000, 70_000, 75_000)).toEqual({ percent: 50, label: 'До цели 5,0 кг' })
  expect(weightProgress(70_000, 80_000, 75_000)).toEqual({ percent: 50, label: 'До цели 5,0 кг' })
  expect(weightProgress(80_000, 70_000, 68_000)).toEqual({ percent: 100, label: 'Цель достигнута' })
  expect(weightProgress(70_000, 80_000, 69_000)).toEqual({ percent: 0, label: 'До цели 11,0 кг' })
  expect(weightProgress(70_000, 70_000, 69_000)).toEqual({ percent: null, label: 'Поддержание веса' })
  expect(weightProgress(70_000, null, 69_000)).toBeNull()
  expect(weightProgress(undefined, 80_000, 69_000)).toBeNull()
  expect(weightProgress(70_000, 80_000, undefined)).toBeNull()
})

test('предложение поддержания учитывает режим, направление и только последний замер', () => {
  const plan = (mode: Plan['settings']['mode'], start: number, latest: number) => ({
    settings: { mode, calorieSource: null, ratios: null },
    start: { day: '2027-01-01', weightG: start },
    latest: { day: '2027-01-02', weightG: latest },
    targetG: 75_000,
  })
  expect(offerMaintenance(plan('lose', 78_000, 75_010))).toBe(false)
  expect(offerMaintenance(plan('lose', 78_000, 75_000))).toBe(true)
  expect(offerMaintenance(plan('lose', 78_000, 74_950))).toBe(true)
  expect(offerMaintenance(plan('gain', 73_000, 74_990))).toBe(false)
  expect(offerMaintenance(plan('gain', 73_000, 75_000))).toBe(true)
  expect(offerMaintenance(plan('gain', 73_000, 75_010))).toBe(true)
  expect(offerMaintenance(plan('lose', 73_000, 74_500))).toBe(false)
  expect(offerMaintenance(plan('gain', 78_000, 76_500))).toBe(false)
  expect(offerMaintenance(plan('keep', 78_000, 75_000))).toBe(false)
  expect(offerMaintenance(plan(null, 78_000, 75_000))).toBe(false)
  const reached = plan('lose', 78_000, 75_000)
  expect(offerMaintenance({ ...reached, targetG: null })).toBe(false)
  expect(offerMaintenance({ ...reached, start: null })).toBe(false)
  expect(offerMaintenance({ ...reached, latest: null })).toBe(false)
})

test('график показывает только реальные измерения за выбранные календарные дни', () => {
  const today = '2027-01-02'
  const data = [
    { day: '2026-10-04', weightG: 79_000 }, // 91 день, включая сегодняшний
    { day: '2026-10-05', weightG: 78_000 },
    { day: '2026-12-03', weightG: 77_500 },
    { day: '2026-12-04', weightG: 77_000 },
    { day: '2026-12-27', weightG: 76_050 },
    { day: '2026-12-29', weightG: 76_700 },
    { day: today, weightG: 76_000 },
    { day: '2027-01-03', weightG: 77_500 },
  ]
  const week = weightSeries(data, today, 7)!
  expect(week.points.map(p => p.day)).toEqual(['2026-12-27', '2026-12-29', today])
  const [a, b, c] = week.points
  expect(c.x - b.x).toBeCloseTo(2 * (b.x - a.x))
  expect(b.y).toBeLessThan(a.y)
  expect(week.delta).toBe(-50)
  expect(weightSeries(data, today, 30)?.first.day).toBe('2026-12-04')
  expect(weightSeries(data, today, 90)?.first.day).toBe('2026-10-05')
  expect(shortDate('2026-12-27', today)).toContain('2026')
})

test('нет измерений, одна точка и одинаковые значения не искажают изменение веса', () => {
  const first = { day: '2024-02-29', weightG: 72_050 }
  expect(weightSeries([], first.day, 7)).toBeNull()
  expect(weightSeries([first], '2024-03-07', 7)).toBeNull()
  const single = weightSeries([first], '2024-03-06', 7)!
  expect(single.delta).toBeNull()
  expect(single.points).toHaveLength(1)
  expect(single.first.y).toBeGreaterThan(0)
  expect(single.first.y).toBeLessThan(128)
  const pair = weightSeries([first, { ...first, day: '2024-03-01' }], '2024-03-04', 7)!
  expect(pair.delta).toBe(0)
  expect(pair.first.y).toBe(pair.last.y)
})
