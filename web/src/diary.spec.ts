import { expect, test } from 'vitest'
import { h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import type { Day, Entry, Goals } from './api'
import DayCard from './components/DayCard.vue'
import WeekChart from './components/WeekChart.vue'
import { calories, dailyAverage, dailyProgress, dateLabel, entryTotal, goalProgress, goalsSummary, quantity, shiftDay } from './diary'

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
  expect(dailyAverage([day(0, 0), day(30, 2, 1), day(100)])).toBeNull()
  expect(dailyAverage([day(0, 0), day(1800), day(1700), day(50, 2, 1), day(100)])).toBe(1750)
})

const targets: Goals = {
  goal: 1800, macroGoals: { protein: 90, fat: 60, carbs: 225 }, fiberGoal: 25, stepsGoal: 8000,
}

function visibleText(html: string) {
  return html.replace(/<[^>]*>/g, ' ').replace(/[\u00a0\u202f]/g, '').replace(/\s+/g, ' ')
}

async function cardText(value: Day, dayGoals: Goals | null, today = value.day) {
  const visible = { kcal: true, protein: true, fat: true, carbs: true, fiber: true, steps: true, weight: true }
  const html = await renderToString(h(DayCard, { day: value, diary: { today, visible, dayGoals, steps: null } }))
  return visibleText(html)
}

test('карточка показывает норму, остаток или превышение только для выбранного дня', async () => {
  const today = await cardText(day(1200), targets)
  expect(today).toContain('Съедено 1200 ккал Осталось 600 ккал')
  expect(today).toContain('Цель 1800')
  expect(await cardText(day(1800), targets)).toContain('Цель достигнута')
  expect(await cardText(day(1875), targets)).toContain('Сверх цели 75 ккал')
  const past = await cardText(day(1200), { ...targets, goal: 1700 }, '2026-12-28')
  expect(past).toContain('Ниже цели 500 ккал')
  expect(past).toContain('Цель 1700')
  expect(past).not.toContain('Осталось')
})

test('нет ложных процентов и остатка при отсутствии цели, еды за прошлую дату или части калорий', async () => {
  const noGoal = await cardText(day(600), null)
  expect(noGoal).toContain('600 ккал Цель не задана')
  const partial = await cardText(day(600, 2, 1), targets)
  expect(partial).toContain('600 ккал По известным данным')
  expect(partial).toContain('Блюд с известной калорийностью — 1 из 2')
  const unknown = await cardText(day(0, 1, 0), targets)
  expect(unknown).toContain('— ккал Калорийность неизвестна')
  const empty = await cardText(day(0, 0), targets, '2026-12-28')
  expect(empty).toContain('— ккал Нет записей')
  for (const text of [noGoal, partial, unknown, empty]) {
    expect(text).not.toMatch(/Осталось|Сверх цели|Ниже цели|%/)
  }
})

test('недельный график отмечает неполные данные и показывает верную цель на каждую дату', async () => {
  const days = [day(600), day(950), day(800, 2, 1), day(0, 1, 0), day(0, 0), day(0, 0), day(100)]
    .map((d, i) => ({ ...d, day: shiftDay(d.day, i), goal: i === 0 ? null : i === 1 ? 1700 : 1800 }))
  const text = visibleText(await renderToString(h(WeekChart, { days })))
  expect(text).toContain('600 ккал')
  expect(text).not.toContain('600 из')
  expect(text).toContain('950 из 1700 ккал')
  expect(text).toContain('Часть данных · 800 ккал')
  expect(text).toContain('100 из 1800 ккал')
  expect(text).toContain('775 ккал')
  expect(text).toContain('* Учтены только блюда с известной калорийностью.')
})

test.each([30, 90])('за %i дней у каждой даты своя норма, среднее учитывает и ранние записи', async period => {
  const days = Array.from({ length: period }, (_, i) => ({
    ...day(0, 0), day: shiftDay('2027-01-03', i + 1 - period),
  }))
  Object.assign(days[0], { kcal: 1990, foodCount: 2, kcalKnown: 2, goal: 2200 })
  Object.assign(days[period - 2], { kcal: 1810, foodCount: 1, kcalKnown: 1, goal: 1850 })
  Object.assign(days[period - 1], { kcal: 250, foodCount: 1, kcalKnown: 1, goal: 1850 })
  const html = await renderToString(h(WeekChart, { days }))
  expect(html).toContain('За ' + period + ' дней')
  expect(html).toMatch(/1\s?990 из 2\s?200 ккал/)
  expect(html).toMatch(/1\s?810 из 1\s?850 ккал/)
  expect(html).toContain('Все дни за период (' + period + ')')
  expect(visibleText(html)).toContain('В среднем 1900 ккал в день')
})
