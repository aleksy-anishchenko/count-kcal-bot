import type { Day, Entry, Goals } from './api'

const integer = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 })
export const quantity = (n: number | null) => n === null ? '—' : integer.format(n)
export const calories = (s: Day) => !s.foodCount || s.kcalKnown ? s.kcal : null
export const complete = (s: Day) => s.foodCount === s.kcalKnown
export const entryTotal = (e: Entry) => e.food.every(f => f.kcal !== null)
  ? e.food.reduce((n, f) => n + (f.kcal ?? 0), 0) : null

export function dailyProgress(day: Day, goal: number | null) {
  return complete(day) ? goalProgress(day.kcal, goal) : null
}

export function goalProgress(value: number | null, goal: number | null) {
  if (!goal || value === null) return null
  const consumed = Math.round(value)
  const left = goal - consumed
  const percent = Math.round(consumed * 100 / goal)
  // Не показываем 100 %, пока рядом ещё указано, сколько осталось до цели.
  return { left, percent: left > 0 ? Math.min(percent, 99) : percent }
}

export function goalsSummary({ goal, macroGoals: { protein, fat, carbs }, fiberGoal, stepsGoal }: Goals) {
  return [
    goal && quantity(goal) + ' ккал',
    protein && 'Б ' + quantity(protein) + ' г',
    fat && 'Ж ' + quantity(fat) + ' г',
    carbs && 'У ' + quantity(carbs) + ' г',
    fiberGoal && 'Клетчатка ' + quantity(fiberGoal) + ' г',
    stepsGoal && 'Шаги ' + quantity(stepsGoal),
  ].filter(Boolean).join(' · ') || 'Задайте свои цели на день'
}

// Последний день на графике ещё идёт. Дни без записей не считаются днями с нулём калорий.
export function weeklyAverage(days: Day[]) {
  const recorded = days.slice(0, -1).filter(d => d.foodCount && complete(d) && d.kcal !== null)
  return recorded.length ? recorded.reduce((sum, d) => sum + (d.kcal ?? 0), 0) / recorded.length : null
}

// Дата дневника уже учитывает зону пользователя. При выводе не сдвигаем её второй раз.
export function dateLabel(iso: string, options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' }) {
  return new Date(iso + 'T00:00:00Z').toLocaleDateString('ru-RU', { ...options, timeZone: 'UTC' })
}

export function shiftDay(day: string, offset: number) {
  const d = new Date(day + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}
