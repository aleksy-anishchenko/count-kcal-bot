import { computed, reactive, ref, watch } from 'vue'
import { isBodyComposition, isFatPercent, type BodyComposition } from './planning'
import { parseWeight } from './weights'

export const methods = {
  estimate: 'На глаз',
  scale: 'Умные весы',
  caliper: 'Калипер (кожные складки)',
  dxa: 'Денситометрия (DXA)',
} as const

// Массы получены из процента, для показа достаточно одной цифры после запятой.
const massFormat = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
export const massKg = (kg: number) => massFormat.format(kg)

export function readFatPercent(raw: string) {
  const number = Number(raw.replace(',', '.'))
  return /^\d{1,2}([.,]\d)?$/.test(raw.trim()) && isFatPercent(number) ? number : null
}

export function useComposition(today: string, weight: () => string, saved?: BodyComposition, previousKg?: number) {
  const draft = reactive({
    enabled: !!saved,
    percent: saved?.fatPercent.toLocaleString('ru-RU') ?? '',
    method: saved?.method ?? 'estimate',
    day: saved?.day ?? today,
  })
  const weightG = computed(() => parseWeight(weight()))
  const boundG = ref(saved && previousKg ? Math.round(previousKg * 1000) : null)
  const percent = computed(() => readFatPercent(draft.percent))
  function confirmWeight() {
    boundG.value = weightG.value
  }
  // Менять дату или способ замера недостаточно для переноса процента на другой вес.
  watch(percent, (value) => {
    if (value !== null) confirmWeight()
  }, { flush: 'sync' })
  watch(weightG, value => {
    if (boundG.value === null && percent.value !== null && value && value >= 35000) confirmWeight()
  })
  const stale = computed(() => draft.enabled && percent.value !== null && boundG.value !== null && weightG.value !== boundG.value)
  const measurement = computed<BodyComposition | undefined>(() => {
    if (!draft.enabled || stale.value || percent.value === null) return
    const value = { fatPercent: percent.value, method: draft.method, day: draft.method === 'estimate' ? today : draft.day }
    if (isBodyComposition(value) && value.day <= today) return value
  })
  const error = computed(() => {
    if (!draft.enabled) return ''
    if (percent.value === null) return 'Укажите процент жира от 1 до 75 с точностью до 0,1%.'
    if (stale.value) return 'Вес изменился. Уточните процент жира или подтвердите прежний.'
    return measurement.value ? '' : 'Укажите дату замера не позднее сегодняшнего дня.'
  })
  return { draft, weightG, stale, confirmWeight, measurement, error }
}

export type CompositionDraft = ReturnType<typeof useComposition>['draft']
