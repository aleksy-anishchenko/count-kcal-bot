<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight, ChevronRight, Pencil, Scale } from '@lucide/vue'
import { Button as VanButton, Loading as VanLoading, showToast } from 'vant'
import type { Measurement, Plan, TargetUpdate, WeightUpdate } from '../api'
import { dateLabel, shiftDay } from '../diary'
import { kg, offerMaintenance, parseWeight, shortDate, type Period } from '../weights'
import Sheet from './Sheet.vue'
import WeightChart from './WeightChart.vue'

const props = defineProps<{
  page: 'Дневник' | 'Статистика' | 'Профиль'
  day: string
  today: string
  plan: Plan
  entries: Measurement[] | null
  error: string
  saving: boolean
}>()
const emit = defineEmits<{
  weights: []
  plan: []
  maintain: []
  retry: []
  modal: [open: boolean]
  weight: [update: WeightUpdate]
  target: [update: TargetUpdate]
}>()

const panel = ref<'edit' | 'target' | 'saved'>()
const period = ref<Period>(30)
const open = computed({ get: () => !!panel.value, set: v => { if (!v) panel.value = undefined } })
watch(open, v => emit('modal', v), { flush: 'sync' })
const titles = { edit: 'Вес за день', target: 'Желаемый вес', saved: 'Вес сохранён' }
const date = ref('')
const value = ref('')
const confirming = ref(false)
const deleting = ref(false)
const grams = computed(() => parseWeight(value.value))
const isTarget = computed(() => panel.value === 'target')
const editingTimeline = computed(() => props.page === 'Статистика' && panel.value === 'edit')
const suggestMaintenance = computed(() => offerMaintenance(props.plan))
const latestSaved = computed(() => date.value === props.plan.latest?.day && grams.value === props.plan.latest.weightG)
const previous = ref<number | null>(null)

// Пока форма открыта, фоновое обновление не меняет ни дату, ни вес, ни версию для записи.
let revision = 0
const maxDay = ref('')
const minDay = computed(() => maxDay.value && shiftDay(maxDay.value, -89))
let measurements: Measurement[] = []
function fill(weightG: number | null) {
  previous.value = weightG
  value.value = weightG === null ? '' : kg(weightG)
  confirming.value = false
  deleting.value = false
}
function edit(selected: string | null) {
  revision = props.plan.revision
  maxDay.value = props.today
  measurements = props.entries ?? []
  panel.value = selected === null ? 'target' : 'edit'
  date.value = selected ?? props.today
  if (isTarget.value) fill(props.plan.targetG)
  else if (editingTimeline.value) readDate()
  else fill(props.plan.weightG)
}
function readDate() {
  fill(measurements.find(e => e.day === date.value)?.weightG ?? null)
}
const validDate = computed(() => !editingTimeline.value || (date.value >= minDay.value && date.value <= maxDay.value))

function submit(remove = false) {
  if (props.saving || !validDate.value || (!remove && grams.value === null)) return
  if (remove && !confirming.value) {
    confirming.value = true
    return
  }
  deleting.value = remove
  const next = remove ? null : grams.value
  if (isTarget.value) emit('target', { targetG: next, revision })
  else emit('weight', { day: date.value, weightG: next, revision })
}
function saved() {
  if (!open.value) return
  if (deleting.value || isTarget.value) {
    showToast(isTarget.value ? (deleting.value ? 'Цель по весу убрана' : 'Цель по весу сохранена') : 'Измерение удалено')
    open.value = false
  } else {
    // Новая точка должна попасть на график и после загрузки обновлённого списка.
    if (date.value < shiftDay(props.today, 1 - period.value)) {
      period.value = date.value < shiftDay(props.today, -29) ? 90 : 30
    }
    panel.value = 'saved'
  }
}
function back() {
  if (!props.saving) open.value = false
}
defineExpose({ back, saved })
</script>

<template>
  <button v-if="page === 'Дневник'" class="paper row weight-row" aria-label="Записать вес за выбранный день" @click="edit(day)">
    <span class="setting-icon"><Scale :size="21" /></span>
    <span class="grow">Вес
      <small v-if="plan.weightG === null && day === today && plan.latest">
        Последний · {{ kg(plan.latest.weightG) }} кг, {{ shortDate(plan.latest.day, today) }}
      </small>
    </span>
    <b>{{ plan.weightG === null ? 'Записать' : kg(plan.weightG) + ' кг' }}</b>
    <Pencil :size="15" class="accent" />
  </button>
  <button v-else-if="page === 'Профиль'" class="paper row weight-row weight-profile" aria-label="Вес и цель" @click="emit('weights')">
    <span class="setting-icon"><Scale :size="20" /></span>
    <span class="grow">Вес и цель
      <small>{{ plan.latest ? kg(plan.latest.weightG) + ' кг · ' + shortDate(plan.latest.day, today) : 'Записей пока нет' }}{{ plan.targetG ? ' · цель ' + kg(plan.targetG) + ' кг' : '' }}</small>
    </span>
    <ChevronRight class="chevron" :size="18" />
  </button>
  <WeightChart v-else-if="entries" v-model:period="period" :today="today" :plan="plan" :entries="entries" @edit="edit">
    <template #goalAction>
      <button v-if="!open && suggestMaintenance" class="text-btn" :disabled="saving" @click="emit('maintain')">
        Рассчитать поддержание <ArrowRight :size="16" />
      </button>
    </template>
  </WeightChart>
  <section v-else-if="error && !open" role="alert" class="load-error">
    <p>{{ error }}</p>
    <button @click="emit('retry')">Повторить</button>
  </section>
  <div v-else class="empty" role="status"><VanLoading color="var(--primary)">Загружаем измерения</VanLoading></div>

  <Sheet v-model="open" :title="panel ? titles[panel] : ''" :locked="saving">
    <div v-if="panel === 'saved' && grams !== null" class="saved">
      <strong>{{ kg(grams) }} кг · {{ dateLabel(date) }}</strong>
      <p class="note">
        <template v-if="latestSaved && suggestMaintenance">Цель по весу достигнута. Калории и БЖУ пока не изменились.</template>
        <template v-else>
          Калории и БЖУ остались прежними.<template v-if="latestSaved"> Можно подставить этот вес в расчёт и сравнить результат.</template>
        </template>
      </p>
      <VanButton class="primary" round block @click="back">Готово</VanButton>
      <button v-if="latestSaved && suggestMaintenance" class="text-btn" @click="back(); emit('maintain')">
        Рассчитать поддержание <ArrowRight :size="16" />
      </button>
      <button v-else-if="latestSaved" class="text-btn" @click="back(); emit('plan')">
        Проверить дневные цели <ArrowRight :size="16" />
      </button>
    </div>
    <form v-else-if="panel" @submit.prevent="submit()">
      <label v-if="editingTimeline">
        Дата измерения
        <span class="calendar">
          {{ validDate ? dateLabel(date, { day: 'numeric', month: 'long', year: 'numeric' }) : 'Выберите дату' }}
          <input v-model="date" type="date" aria-label="Дата измерения" :min="minDay" :max="maxDay"
            :disabled="saving" @input="readDate">
        </span>
      </label>
      <p v-else-if="!isTarget" class="note">Измерение за {{ dateLabel(date, { day: 'numeric', month: 'long', year: 'numeric' }) }}</p>
      <label>{{ isTarget ? 'Желаемый вес, кг' : 'Вес, кг' }}
        <input v-model="value" type="text" inputmode="decimal" autocomplete="off" placeholder="Например, 75,4"
          :disabled="saving" @input="confirming = false">
      </label>
      <p v-if="error" class="note" role="alert">{{ error }}</p>
      <p v-else-if="!validDate" role="alert" class="note">Выберите день за последние 90 дней. Более раннее измерение можно внести из дневника.</p>
      <p v-else-if="value && grams === null" role="alert" class="note">Введите вес от 1 до 999,99 кг, до двух знаков после запятой.</p>
      <p v-else-if="isTarget" class="note">Прогресс считаем от {{ plan.latest ? 'последнего' : 'первого' }} измерения. Калории и БЖУ останутся прежними.</p>
      <p v-else-if="previous !== null" class="note">За этот день уже записано {{ kg(previous) }} кг. Сохранение заменит эту запись.</p>
      <p v-else class="note">Запишем измерение. Калории и БЖУ останутся прежними.</p>
      <VanButton class="primary" native-type="submit" round block :loading="saving && !deleting"
        :disabled="saving || !validDate || grams === null">{{ !isTarget && previous !== null ? 'Обновить вес' : 'Сохранить' }}</VanButton>
      <button v-if="previous !== null" type="button" class="text-btn delete" :disabled="saving" @click="submit(true)">
        {{ confirming ? 'Подтвердить удаление' : isTarget ? 'Убрать цель по весу' : 'Удалить измерение' }}
      </button>
    </form>
  </Sheet>
</template>

<style scoped>
.weight-row { margin-top: 13px; font-weight: 720; }
.weight-profile { margin: 0 0 14px; }
.weight-row b { flex-shrink: 0; color: var(--accent); }
.weight-row small { font-size: 12px; color: var(--subtle); }
label { font-weight: 730; display: block; margin-bottom: 14px; }
input, .calendar {
  display: block; width: 100%; background: var(--page); color: var(--ink);
  border-radius: 12px; padding: 11px 13px; font-size: 18px; margin-top: 6px; min-height: 44px;
}
.calendar { position: relative; font-size: 16px; }
.calendar input { position: absolute; inset: 0; opacity: 0; height: 100%; margin: 0; cursor: pointer; }
.calendar input::-webkit-calendar-picker-indicator { position: absolute; inset: 0; height: 100%; width: 100%; cursor: pointer; }
input:focus, .calendar:focus-within { outline: 2px solid var(--primary); }
[role=alert], .delete { color: var(--danger); }
.text-btn { margin-top: 8px; }
.saved strong { font-size: 20px; font-weight: 810; }
@media (max-width: 360px) {
  .weight-row { gap: 8px; padding: 12px; }
  .weight-row small { font-size: 11px; }
  .weight-row b { font-size: 13px; }
}
</style>
