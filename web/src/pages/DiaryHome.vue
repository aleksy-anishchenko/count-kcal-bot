<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Loading as VanLoading, showToast } from 'vant'
import {
  BookOpen, CalendarDays, ChartNoAxesColumn, ChevronLeft, ChevronRight, CircleUserRound, Clock3,
  MessageCircle, Plus, RefreshCw, SlidersHorizontal, Target, Utensils,
} from '@lucide/vue'
import { api, AppError, type Access, type Diary, type Goals, type Visibility } from '../api'
import { visibilitySummary } from '../metrics'
import { city } from '../cities'
import { dateLabel, goalsSummary, shiftDay } from '../diary'
import { host } from '../theme'
import DayCard from '../components/DayCard.vue'
import MealList from '../components/MealList.vue'
import OwnerInvites from '../components/OwnerInvites.vue'
import WeekChart from '../components/WeekChart.vue'
import GoalsSheet from '../components/GoalsSheet.vue'
import StepsSheet from '../components/StepsSheet.vue'
import VisibilitySheet from '../components/VisibilitySheet.vue'
import logo from '../diary-logo.svg?inline'

const props = defineProps<{ access: Access }>()
const emit = defineEmits<{ chat: []; denied: [reason: 'private' | 'auth'] }>()
const tabs = [
  { name: 'Дневник', icon: BookOpen },
  { name: 'Статистика', icon: ChartNoAxesColumn },
  { name: 'Профиль', icon: CircleUserRound },
] as const
type Tab = typeof tabs[number]['name']
const tab = ref<Tab>('Дневник')
const data = ref<Diary>()
const chosen = ref<string>()
const day = computed(() => data.value?.days.at(-1))
const isToday = computed(() => day.value ? day.value.day === data.value?.today : !chosen.value)
const busy = ref(false)
const failed = ref(false)
const sheet = ref<'goals' | 'visibility' | 'steps'>()
const confirmOpen = ref(false)
const saveError = ref('')
const saving = ref(false)
const now = ref(new Date())
const time = computed(() => now.value.toLocaleTimeString('ru-RU', {
  timeZone: data.value?.timeZone, hour: '2-digit', minute: '2-digit',
}))
let requestId = 0

function denied(e: unknown) {
  if (!(e instanceof AppError) || (e.message !== 'auth' && e.message !== 'private')) return false
  data.value = undefined
  emit('denied', e.message)
  return true
}

async function load() {
  const request = ++requestId
  busy.value = true
  failed.value = false
  try {
    const next = await api.diary(props.access.session, chosen.value)
    if (request === requestId) data.value = next
  } catch (e) {
    if (request === requestId && !denied(e)) failed.value = true
  } finally {
    if (request === requestId) busy.value = false
  }
}

function navigate(to: Tab, date?: string) {
  const target = to === 'Дневник' && date && date !== data.value?.today ? date : undefined
  const changeDay = target !== chosen.value
  tab.value = to
  chosen.value = target
  window.scrollTo(0, 0)
  if (changeDay || failed.value) {
    // Не показываем вчерашние данные под заголовком «Сегодня» во время загрузки.
    data.value = undefined
    void load()
  }
}

function pickDate(event: Event) {
  const value = (event.target as HTMLInputElement).value
  if (value && data.value && value <= data.value.today) navigate('Дневник', value)
}

function edit(item: typeof sheet.value) {
  saveError.value = ''
  sheet.value = item
}

async function save(update: () => Promise<Partial<Diary>>, message: string) {
  if (saving.value || !data.value) return
  saving.value = true
  ++requestId
  busy.value = false
  saveError.value = ''
  try {
    const changes = await update()
    if (data.value) Object.assign(data.value, changes)
    sheet.value = undefined
    showToast(message)
  } catch (e) {
    if (!denied(e)) saveError.value = 'Не удалось сохранить. Попробуйте ещё раз.'
  } finally { saving.value = false }
}

function saveGoal(goals: Goals) {
  return save(() => api.goal(props.access.session, goals), 'Цели сохранены')
}
function saveVisibility(visible: Visibility) {
  return save(() => api.visibility(props.access.session, visible), 'Настройки сохранены')
}
function saveSteps(date: string, value: number | null) {
  return save(async () => {
    const result = await api.steps(props.access.session, date, value)
    return day.value?.day === result.day ? { steps: result.steps } : {}
  }, value === null ? 'Запись о шагах убрана' : 'Шаги сохранены')
}

function back() {
  if (saving.value) return
  if (confirmOpen.value) confirmOpen.value = false
  else if (sheet.value) sheet.value = undefined
  else navigate('Дневник')
}
watch([tab, sheet, chosen], () => {
  if (tab.value === 'Дневник' && !chosen.value && !sheet.value) host?.BackButton?.hide()
  else host?.BackButton?.show()
}, { immediate: true })

// При возврате из чата получаем новые записи с той же сессией, без повтора входа.
function refresh() {
  if (!document.hidden && !saving.value && !busy.value) void load()
}
const timer = setInterval(() => {
  now.value = new Date()
  refresh()
}, 60_000)
onMounted(() => {
  void load()
  host?.BackButton?.onClick(back)
  host?.onEvent?.('activated', refresh)
  document.addEventListener('visibilitychange', refresh)
})
onUnmounted(() => {
  ++requestId
  clearInterval(timer)
  host?.BackButton?.offClick?.(back)
  host?.BackButton?.hide()
  host?.offEvent?.('activated', refresh)
  document.removeEventListener('visibilitychange', refresh)
})
</script>

<template>
  <div class="diary-home">
    <header class="diary-brand">
      <img class="logo" :src="logo" alt=""/>
      <span class="brand-text">Дневник калорий</span>
      <button class="round-control ml-auto" aria-label="Обновить дневник" :disabled="busy || saving" @click="load">
        <RefreshCw :size="18" :class="{ 'animate-spin': busy }" />
      </button>
    </header>
    <main>
      <div class="diary-heading">
        <h1>{{ tab === 'Дневник' && isToday ? 'Сегодня' : tab }}</h1>
        <div v-if="day && data && tab === 'Дневник'" class="date-row">
          <button aria-label="Предыдущий день" :disabled="day.day <= '0001-01-01'" @click="navigate('Дневник', shiftDay(day.day, -1))"><ChevronLeft :size="18" /></button>
          <label class="pick-date">
            <CalendarDays :size="15" />
            {{ dateLabel(day.day, day.day.slice(0, 4) === data.today.slice(0, 4) ? undefined : { day:'numeric', month:'short', year:'numeric' }) }}
            <input type="date" aria-label="Выбрать дату" min="0001-01-01" :max="data.today" :value="day.day" @change="pickDate">
          </label>
          <button aria-label="Следующий день" :disabled="isToday" @click="navigate('Дневник', shiftDay(day.day, 1))"><ChevronRight :size="18" /></button>
        </div>
      </div>
      <section v-if="failed" role="alert" class="load-error">
        <p>{{ data ? 'Не удалось обновить данные.' : 'Не удалось загрузить дневник.' }}</p>
        <button @click="load">Повторить</button>
      </section>
      <div v-if="busy && !data" class="empty" role="status"><VanLoading color="var(--primary)">Загружаем дневник</VanLoading></div>

      <template v-if="data && day">
        <template v-if="tab === 'Дневник'">
          <DayCard :day="day" :diary="data" @steps="edit('steps')" />
          <div class="records-heading">
            <h2>Записи за день</h2>
            <button v-if="isToday" class="add-food" aria-label="Добавить еду" @click="emit('chat')">
              <Plus :size="17" :stroke-width="2.5" />Добавить
            </button>
            <button v-else aria-label="К сегодняшнему дню" @click="navigate('Дневник')">Сегодня <ChevronRight :size="16" /></button>
          </div>
          <MealList v-if="data.entries.length" :key="day.day" :entries="data.entries"/>
          <section v-else class="paper no-meals">
            <span class="empty-icon"><Utensils :size="23" /></span>
            <h2>Пока нет записей</h2>
            <p v-if="isToday">Нажмите «Добавить» и отправьте боту описание или фото еды. Запись появится здесь.</p>
            <p v-else>В этот день вы не записывали еду.</p>
          </section>
        </template>

        <WeekChart v-if="tab === 'Статистика'" :days="data.days" @select="navigate('Дневник', $event)" />
      </template>

      <section v-show="tab === 'Профиль'" class="personal">
        <div v-if="data" class="paper">
          <button class="row" aria-label="Дневные цели" @click="edit('goals')">
            <span class="setting-icon"><Target :size="20" /></span>
            <span class="grow">Дневные цели<small>{{ goalsSummary(data) }}</small></span>
            <ChevronRight class="chevron" :size="18" />
          </button>
          <button class="row" aria-label="Показатели на экране" @click="edit('visibility')">
            <span class="setting-icon"><SlidersHorizontal :size="20" /></span>
            <span class="grow">Показатели на экране<small>{{ visibilitySummary(data.visible) }}</small></span>
            <ChevronRight class="chevron" :size="18" />
          </button>
          <div class="row">
            <span class="setting-icon"><Clock3 :size="20" /></span>
            <div>Местное время<small>{{ city(data.timeZone) }} · {{ time }}</small></div>
          </div>
          <button class="row" @click="emit('chat')">
            <span class="setting-icon"><MessageCircle :size="20" /></span>
            <span class="grow">Перейти в чат<small>Введите «/» для списка команд</small></span>
            <ChevronRight class="chevron" :size="18" />
          </button>
        </div>
        <OwnerInvites v-if="access.invites" v-model:confirm-open="confirmOpen" :session="access.session"
          :initial="access.invites" @expired="emit('denied','auth')" />
        <p class="note">Часовой пояс определяется при открытии приложения. Для оценки калорий бот может передавать текст и фотографии еды в DeepSeek.</p>
      </section>
    </main>
    <nav class="diary-nav" aria-label="Разделы">
      <button v-for="item of tabs" :key="item.name" :aria-current="item.name === tab ? 'page' : undefined" @click="navigate(item.name)">
        <component :is="item.icon" :size="23" :stroke-width="tab === item.name ? 2.45 : 1.9" />
        {{ item.name }}
      </button>
    </nav>
    <template v-if="data && day">
      <GoalsSheet :model-value="sheet === 'goals'" :goals="data" :error="saveError" :saving="saving"
        @update:model-value="sheet = undefined" @save="saveGoal" />
      <VisibilitySheet :model-value="sheet === 'visibility'" :visible="data.visible" :error="saveError" :saving="saving"
        @update:model-value="sheet = undefined" @save="saveVisibility" />
      <StepsSheet :model-value="sheet === 'steps'" :day="day.day" :steps="data.steps" :error="saveError" :saving="saving"
        @update:model-value="sheet = undefined" @save="saveSteps" />
    </template>
  </div>
</template>
