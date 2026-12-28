<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { Loading as VanLoading, showToast } from 'vant'
import {
  BookOpen, CalendarDays, ChartNoAxesColumn, ChevronLeft, ChevronRight, CircleUserRound, Clock3,
  Plus, SlidersHorizontal, Target, Utensils, Calculator,
} from '@lucide/vue'
import { api, type Access, type Diary, type PlanUpdate, type Visibility, type TargetUpdate, type WeightUpdate } from '../api'
import type { Answers, BodyComposition } from '../planning'
import type { GoalEntry } from '../goalPlan'
import { offerMaintenance } from '../weights'
import { useDiary } from '../useDiary'
import { visibilitySummary } from '../metrics'
import { city } from '../cities'
import { dateLabel, goalsSummary, shiftDay } from '../diary'
import { host } from '../theme'
import DayCard from '../components/DayCard.vue'
import MealList from '../components/MealList.vue'
import OwnerInvites from '../components/OwnerInvites.vue'
import WeekChart from '../components/WeekChart.vue'
import GoalWizard from '../components/GoalWizard.vue'
import WeightPanel from '../components/WeightPanel.vue'
import StepsSheet from '../components/StepsSheet.vue'
import VisibilitySheet from '../components/VisibilitySheet.vue'
import ThemePicker from '../components/ThemePicker.vue'

const props = defineProps<{ access: Access }>()
const emit = defineEmits<{ chat: []; denied: [reason: 'private' | 'auth'] }>()
const tabs = [
  { name: 'Дневник', icon: BookOpen },
  { name: 'Статистика', icon: ChartNoAxesColumn },
  { name: 'Профиль', icon: CircleUserRound },
] as const
type Tab = typeof tabs[number]['name']
const tab = ref<Tab>('Дневник')
const chosen = ref<string>()
const section = ref<'Питание' | 'Вес'>('Питание')
const showWeights = computed(() => tab.value === 'Статистика' && section.value === 'Вес')
const { session } = props.access
const { data, busy, saving, failed, saveError, weights, weightsError, load, loadWeights, changePeriod, save, lostAccess } =
  useDiary(session, chosen, showWeights, reason => emit('denied', reason))
const day = computed(() => data.value?.days.at(-1))
const isToday = computed(() => day.value ? day.value.day === data.value?.today : !chosen.value)
const sheet = ref<'visibility' | 'steps'>()
const confirmOpen = ref(false)
const wizard = shallowRef<{ snapshot: Diary; first: boolean; answers: Answers | null; composition?: BodyComposition; entry: GoalEntry }>()
const form = ref<InstanceType<typeof GoalWizard>>()
const weightPanel = ref<InstanceType<typeof WeightPanel>>()
const weightOpen = ref(false)
const opening = ref(false)
const now = ref(new Date())
const time = computed(() => now.value.toLocaleTimeString('ru-RU', {
  timeZone: data.value?.timeZone, hour: '2-digit', minute: '2-digit',
}))
// Открываем анкету при первом успешном чтении. Автообновление не трогает черновик.
let initial = true
watch(data, diary => {
  if (!initial || !diary) return
  initial = false
  if (diary.plan.setup === 'new') wizard.value = { snapshot: diary, first: true, answers: null, entry: 'current' }
})

async function openGoals(entry: GoalEntry = 'current') {
  const snapshot = data.value
  if (!snapshot || opening.value || saving.value) return
  opening.value = true
  saveError.value = ''
  try {
    // Ручное редактирование не требует запроса анкеты с личными данными.
    const saved = entry !== 'current' && snapshot.plan.hasAnswers ? await api.answers(session) : { answers: null }
    if (opening.value) wizard.value = { snapshot, first: false, ...saved, entry }
  } catch (e) {
    if (!lostAccess(e)) showToast('Не удалось загрузить анкету. Попробуйте ещё раз.')
  } finally {
    opening.value = false
  }
}

function navigate(to: Tab, date?: string) {
  if (saving.value || opening.value || wizard.value) return
  const target = to === 'Дневник' && date && date !== data.value?.today ? date : undefined
  const changeDay = target !== chosen.value
  tab.value = to
  saveError.value = ''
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

function closeGoals() {
  wizard.value = undefined
  saveError.value = ''
}
async function setup(action: 'skip' | 'forget' | 'dismiss') {
  // После конфликта на втором устройстве анкета может быть уже пройдена.
  if (action === 'skip' && data.value && data.value.plan.setup !== 'new') return closeGoals()
  const revision = action === 'forget' ? wizard.value?.snapshot.plan.revision : data.value?.plan.revision
  if (revision === undefined) return
  const success = await save(() => api.setup(session, action, revision), action === 'forget' ? 'Анкета удалена' : '')
  if (success || (wizard.value?.first && data.value && data.value.plan.setup !== 'new')) closeGoals()
  else if (action === 'dismiss') showToast(saveError.value)
}
async function saveGoal(goals: PlanUpdate) {
  if (await save(() => api.goal(session, goals), 'Цели сохранены')) closeGoals()
}
async function saveWeight(value: WeightUpdate | TargetUpdate) {
  const write = () => 'day' in value ? api.weight(session, value) : api.target(session, value)
  if (await save(write)) weightPanel.value?.saved()
}
async function saveVisibility(visible: Visibility) {
  if (await save(() => api.visibility(session, visible), 'Настройки сохранены')) sheet.value = undefined
}
async function saveSteps(date: string, value: number | null) {
  const message = value === null ? 'Запись о шагах убрана' : 'Шаги сохранены'
  if (await save(() => api.steps(session, date, value), message)) sheet.value = undefined
}

function back() {
  if (saving.value || opening.value) return
  if (wizard.value) form.value?.back()
  else if (weightOpen.value) weightPanel.value?.back()
  else if (confirmOpen.value) confirmOpen.value = false
  else if (sheet.value) sheet.value = undefined
  else navigate('Дневник')
}
watch([tab, sheet, chosen, wizard, weightOpen], () => {
  if (tab.value === 'Дневник' && !chosen.value && !sheet.value && !wizard.value && !weightOpen.value) host?.BackButton?.hide()
  else host?.BackButton?.show()
}, { immediate: true })

// При возврате из чата получаем новые записи с той же сессией, без повтора входа.
function refresh() {
  if (!document.hidden && !saving.value && !busy.value && !wizard.value && !weightOpen.value && !sheet.value) void load()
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
  opening.value = false
  clearInterval(timer)
  host?.BackButton?.offClick?.(back)
  host?.BackButton?.hide()
  host?.offEvent?.('activated', refresh)
  document.removeEventListener('visibilitychange', refresh)
})
</script>

<template>
  <div class="diary-home">
    <main :inert="!!wizard || opening" :aria-hidden="!!wizard || undefined">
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
        <div v-if="tab === 'Статистика'" class="stats-switch">
          <button v-for="name in (['Питание', 'Вес'] as const)" :key="name" :aria-pressed="section === name"
            @click="section = name">{{ name }}</button>
        </div>
        <DayCard v-if="tab === 'Дневник'" :day="day" :diary="data" @steps="edit('steps')" />
        <WeightPanel v-if="(tab === 'Дневник' && data.visible.weight) || showWeights || tab === 'Профиль'"
          ref="weightPanel" :key="tab" :page="tab" :today="data.today" :day="day.day" :plan="data.plan"
          :entries="weights" :error="weightOpen ? saveError : weightsError" :saving="saving"
          @weights="section = 'Вес'; navigate('Статистика')" @plan="openGoals()" @maintain="openGoals('maintain')" @retry="loadWeights"
          @modal="weightOpen = $event; saveError = ''" @weight="saveWeight" @target="saveWeight" />
        <section v-if="data.plan.suggestReview && ((tab === 'Дневник' && isToday && data.visible.weight) || (showWeights && !offerMaintenance(data.plan)))"
          class="review-plan paper">
          <h2><Calculator :size="18" />Пересчитать цели?</h2>
          <p>Вес изменился с последнего расчёта. Можно сравнить новый план с текущим и решить, менять ли его.</p>
          <div>
            <button type="button" :disabled="saving" @click="openGoals('recalculate')">Сравнить</button>
            <button type="button" :disabled="saving" @click="setup('dismiss')">Позже</button>
          </div>
        </section>
        <template v-if="tab === 'Дневник'">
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

        <WeekChart v-if="tab === 'Статистика' && !showWeights" :days="data.days" :aria-busy="busy"
          @period="changePeriod" @select="navigate('Дневник', $event)" />
      </template>

      <section v-show="tab === 'Профиль'" class="personal">
        <ThemePicker />
        <div v-if="data" class="paper">
          <button class="row" aria-label="Калории и БЖУ" @click="openGoals()">
            <span class="setting-icon"><Target :size="20" /></span>
            <span class="grow">Калории и БЖУ<small>{{ goalsSummary(data) }}</small></span>
            <ChevronRight class="chevron" :size="18" />
          </button>
          <button class="row" aria-label="Параметры расчёта" @click="openGoals('parameters')">
            <span class="setting-icon"><Calculator :size="20" /></span>
            <span class="grow">Параметры расчёта<small>{{ data.plan.hasAnswers ? 'Посмотреть, изменить или удалить' : 'Заполнить анкету' }}</small></span>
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
        </div>
        <OwnerInvites v-if="access.invites" v-model:confirm-open="confirmOpen" :session="access.session"
          :initial="access.invites" @expired="emit('denied','auth')" />
        <p class="note">Часовой пояс определяется при открытии приложения. Для оценки калорий бот может передавать текст и фотографии еды в DeepSeek.</p>
      </section>
    </main>
    <nav class="diary-nav" aria-label="Разделы" :inert="!!wizard || opening" :aria-hidden="!!wizard || undefined">
      <button v-for="item of tabs" :key="item.name" :aria-current="item.name === tab ? 'page' : undefined" @click="navigate(item.name)">
        <component :is="item.icon" :size="23" :stroke-width="tab === item.name ? 2.45 : 1.9" />
        {{ item.name }}
      </button>
    </nav>
    <div v-if="opening" class="opening" role="status"><VanLoading color="var(--primary)">Открываем цели</VanLoading></div>
    <GoalWizard v-if="wizard && data" :key="wizard.entry" ref="form" :first="wizard.first" :entry="wizard.entry" :goals="wizard.snapshot" :today="wizard.snapshot.today"
      :plan="wizard.snapshot.plan" :answers="wizard.answers" :composition="wizard.composition"
      :saving="saving || opening" :error="saveError" @recalculate="openGoals('recalculate')"
      @skip="setup('skip')" @forget="setup('forget')" @save="saveGoal" @close="closeGoals"/>
    <template v-if="data && day">
      <VisibilitySheet :model-value="sheet === 'visibility'" :visible="data.visible" :error="saveError" :saving="saving"
        @update:model-value="sheet = undefined" @save="saveVisibility" />
      <StepsSheet :model-value="sheet === 'steps'" :day="day.day" :steps="data.steps" :error="saveError" :saving="saving"
        @update:model-value="sheet = undefined" @save="saveSteps" />
    </template>
  </div>
</template>

<style scoped>
.stats-switch, .review-plan h2, .review-plan div { display: flex; align-items: center; gap: 7px; }
.stats-switch { background: color-mix(in srgb, var(--ink) 6%, var(--page)); padding: 4px; border-radius: 16px; margin-bottom: 15px; }
.stats-switch button { flex: 1; font-size: 14px; font-weight: 740; color: var(--subtle); min-height: 39px; border-radius: 13px; }
.stats-switch [aria-pressed=true] { color: var(--accent); background: var(--surface); box-shadow: var(--card-shadow); }
.review-plan { padding: 16px 16px 10px; margin-top: 14px; }
.review-plan h2 { font-size: 16px; }
.review-plan p { color: var(--subtle); font-size: 14px; margin: 6px 0; }
.review-plan button { font-size: 14px; font-weight: 760; color: var(--accent); min-height: 40px; }
.review-plan button + button { margin-left: auto; color: var(--subtle); }
.opening { position: fixed; inset: 0; display: grid; place-items: center; background: color-mix(in srgb, var(--page) 90%, transparent); z-index: 95; }
</style>
