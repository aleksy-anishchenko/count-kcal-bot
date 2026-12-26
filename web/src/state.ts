import { computed, ref, shallowRef, watch } from 'vue'
import { showConfirmDialog, showToast } from 'vant'
import { demoApi, deviceZone, storageKey } from './demo/api'
import { guestId, ownerId, participantId } from './demo/data'
import type { Action, Directory } from './types'

export const data = shallowRef<Directory>({ people: [], invites: [] })
export const pending = computed(() => data.value.people.filter(p => p.status === 'pending'))
export const role = ref<'owner' | 'participant' | 'guest'>('owner')
// Тестовая роль действует только в текущей вкладке. Список пользователей общий для вкладок.
try {
  const saved = sessionStorage.getItem('kcal-demo-role')
  if (saved === 'guest' || saved === 'participant') role.value = saved
  watch(role, value => {
    try { sessionStorage.setItem('kcal-demo-role', value) } catch { /* Хранилище недоступно. */ }
  })
} catch { /* Об ошибке хранилища сообщит refresh(). */ }
const viewerId = computed(() => ({ owner: ownerId, participant: participantId, guest: guestId })[role.value])
export const me = computed(() => data.value.people.find(p => p.id === viewerId.value))
export const busy = ref(false)
export const loading = ref(true)
export const failed = ref(false)
export const now = ref(Date.now())

watch(role, () => {
  if (me.value?.autoZone && me.value.zone !== deviceZone()) void refresh()
})

export async function refresh(reset = false, syncDevice = true) {
  failed.value = false
  loading.value = true
  try {
    if (reset) localStorage.removeItem(storageKey)
    data.value = await demoApi.load(syncDevice ? viewerId.value : undefined)
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}

export async function commit(action: Action, message?: string) {
  if (busy.value) return false
  busy.value = true
  try {
    data.value = await demoApi.apply(action)
    now.value = Date.now()
    if (message) showToast(message)
    return true
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'Не удалось сохранить')
    await refresh()
    return false
  } finally {
    busy.value = false
  }
}

export function confirmChange(title: string, message: string, confirmButtonText: string) {
  return showConfirmDialog({
    title, message, confirmButtonText, cancelButtonText: 'Отмена',
    confirmButtonColor: 'var(--danger)', closeOnPopstate: true,
  }).then(() => true, () => false)
}

export const date = (ms: number) => new Date(ms).toLocaleDateString('ru', { day: 'numeric', month: 'long', year: 'numeric' })
export const dateTime = (ms: number) => new Date(ms).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
export const clock = (zone: string) => new Date(now.value).toLocaleTimeString('ru', { timeZone: zone, hour: '2-digit', minute: '2-digit' })
export { cities, city } from './cities'
