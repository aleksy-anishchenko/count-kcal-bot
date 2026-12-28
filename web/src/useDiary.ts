import { onUnmounted, ref, shallowRef, watch, type Ref } from 'vue'
import { showToast } from 'vant'
import { api, AppError, type Diary, type Measurement } from './api'
import type { Period } from './weights'

/** Дневник, данные графика и сохранение работают с одной сессией Telegram. */
export function useDiary(session: string, chosen: Ref<string | undefined>, showWeights: Ref<boolean>,
  denied: (reason: 'auth' | 'private') => void) {
  const data = shallowRef<Diary>()
  const busy = ref(false)
  const failed = ref(false)
  const saving = ref(false)
  const saveError = ref('')
  const weights = shallowRef<Measurement[] | null>(null)
  const weightsError = ref('')
  const period = ref<Period>(7)
  let reading = 0
  let chart = 0
  let closed = false

  function lostAccess(e: unknown) {
    if (!(e instanceof AppError) || (e.message !== 'auth' && e.message !== 'private')) return false
    data.value = undefined
    weights.value = null
    denied(e.message)
    return true
  }

  async function load() {
    const request = ++reading
    busy.value = true
    failed.value = false
    try {
      const next = await api.diary(session, chosen.value, period.value)
      if (request === reading) data.value = next
    } catch (e) {
      if (request === reading && !lostAccess(e)) failed.value = true
    } finally {
      if (request === reading) busy.value = false
    }
  }

  async function loadWeights() {
    const request = ++chart
    weightsError.value = ''
    weights.value = null
    if (!showWeights.value || !data.value) return
    try {
      const result = await api.weights(session)
      if (request === chart) weights.value = result.entries
    } catch (e) {
      if (request === chart && !lostAccess(e)) weightsError.value = 'Не удалось загрузить измерения.'
    }
  }
  // Минутное обновление дневника не должно каждый раз скачивать измерения.
  watch([showWeights, () => data.value?.plan.revision, () => data.value?.today], loadWeights)

  async function save(write: () => Promise<unknown>, message?: string) {
    if (saving.value || !data.value) return false
    saving.value = true
    ++reading
    busy.value = false
    saveError.value = ''
    try {
      await write()
      if (closed) return false
      // Дата, версия, цели и последнее измерение определяются на сервере.
      // Ошибка этого чтения не означает, что нужно повторно записать данные.
      await load()
      if (message && !closed) showToast(message)
      return true
    } catch (e) {
      if (!closed && !lostAccess(e)) {
        if (e instanceof AppError && e.message === 'changed') {
          saveError.value = 'Данные или дата изменились. Закройте форму и проверьте актуальные значения.'
          await load()
        } else {
          saveError.value = 'Не удалось сохранить. Попробуйте ещё раз.'
        }
      }
      return false
    } finally {
      saving.value = false
    }
  }
  onUnmounted(() => {
    closed = true
    ++reading
    ++chart
  })
  function changePeriod(days: Period) {
    if (days === period.value && !failed.value) return
    period.value = days
    void load()
  }
  return { data, busy, saving, failed, saveError, weights, weightsError, load, loadWeights, changePeriod, save, lostAccess }
}
