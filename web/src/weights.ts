import type { Measurement, Plan } from './api'
import { dateLabel, shiftDay } from './diary'

const kilograms = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
export const kg = (grams: number) => kilograms.format(grams / 1000)

/** До двух знаков после запятой, без округления лишней точности. */
export function parseWeight(value: string) {
  const match = /^(\d{1,3})(?:[,.](\d{1,2}))?$/.exec(value.trim())
  if (!match || +match[1] < 1) return null
  return +match[1] * 1000 + Number((match[2] ?? '').padEnd(2, '0')) * 10
}

export function shortDate(day: string, today: string) {
  const year = day.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric'
  return dateLabel(day, { day: 'numeric', month: 'short', year }).replace('.', '')
}

export function weightProgress(start: number | undefined, target: number | null, latest: number | undefined) {
  if (start == null || target == null || latest == null) return null
  if (start === target) return { percent: null, label: 'Поддержание веса' }
  const left = (target - latest) * Math.sign(target - start)
  const ratio = (latest - start) / (target - start)
  return {
    percent: Math.min(100, Math.max(0, 100 * ratio)),
    label: left > 0 ? 'До цели ' + kg(left) + ' кг' : 'Цель достигнута',
  }
}

// Режим питания и направление к цели могут различаться, например после смены плана.
export function offerMaintenance({ start, targetG, latest, settings }: Pick<Plan, 'start' | 'targetG' | 'latest' | 'settings'>) {
  if (!start || !latest || targetG === null) return false
  if (settings.mode === 'lose') return start.weightG >= targetG && latest.weightG <= targetG
  if (settings.mode === 'gain') return start.weightG <= targetG && latest.weightG >= targetG
  return false
}

export type Period = 7 | 30 | 90

/** Время по горизонтали соответствует календарю. В пропусках нет измерений. */
export function weightSeries(entries: Measurement[], today: string, period: Period) {
  const start = shiftDay(today, 1 - period)
  const items = entries.filter(e => e.day >= start && e.day <= today)
  if (!items.length) return null

  const values = items.map(e => e.weightG)
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  const padding = Math.max(500, (hi - lo) * 0.1)
  const floor = Math.max(0, Math.floor((lo - padding) / 100) * 100)
  const ceil = Math.ceil((hi + padding) / 100) * 100
  const y = (g: number) => 9 + 115 * (ceil - g) / (ceil - floor)
  const x = (day: string) => 6 + 255 * (Date.parse(day) - Date.parse(start)) / 86_400_000 / (period - 1)
  const points = items.map(e => ({ ...e, x: x(e.day), y: y(e.weightG) }))
  const first = points[0]
  const last = points[points.length - 1]
  return {
    start, points, first, last,
    line: points.map(p => p.x + ',' + p.y).join(' '),
    ticks: [floor, (floor + ceil) / 2, ceil].map(g => ({ g, y: y(g) })),
    delta: points.length > 1 ? last.weightG - first.weightG : null,
  }
}
