import { Drumstick, Droplet, Flame, Footprints, Leaf, Scale, Wheat } from '@lucide/vue'
import type { Visibility } from './api'

export const metrics = [
  { key: 'kcal', name: 'Калории', icon: Flame, unit: 'ккал', max: 99999 },
  { key: 'protein', name: 'Белки', icon: Drumstick, unit: 'г', max: 9999 },
  { key: 'fat', name: 'Жиры', icon: Droplet, unit: 'г', max: 9999 },
  { key: 'carbs', name: 'Углеводы', icon: Wheat, unit: 'г', max: 9999 },
  { key: 'fiber', name: 'Клетчатка', icon: Leaf, unit: 'г', max: 9999 },
  { key: 'steps', name: 'Шаги', icon: Footprints, unit: 'шаг.', max: 999999 },
] as const

export const displayedMetrics = [...metrics, { key: 'weight', name: 'Вес', icon: Scale }] as const

export function visibilitySummary(visible: Visibility) {
  const count = displayedMetrics.filter(m => visible[m.key]).length
  if (!count) return 'Только записи о еде'
  return count === displayedMetrics.length ? 'Показаны все' : 'Показано ' + count + ' из ' + displayedMetrics.length
}
