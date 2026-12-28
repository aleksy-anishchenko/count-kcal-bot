<script setup lang="ts">
import { computed } from 'vue'
import { CalendarDays, ChartPie, ChevronDown } from '@lucide/vue'
import { massKg, methods, readFatPercent, type CompositionDraft } from '../bodyComposition'
import { compositionMasses } from '../planning'

const props = defineProps<{ draft: CompositionDraft; weightG: number | null; stale: boolean; today: string }>()
defineEmits<{ confirm: []; toggle: [] }>()
const percent = computed(() => readFatPercent(props.draft.percent))
const masses = computed(() => {
  const g = props.weightG
  if (props.stale || !g || g < 35000 || g > 250000 || percent.value === null) return
  return compositionMasses(g / 1000, percent.value)
})
</script>

<template>
  <div class="paper body-input">
    <button type="button" class="toggle" aria-label="Учитывать состав тела"
      :aria-expanded="draft.enabled" @click="$emit('toggle')">
      <ChartPie :size="20" />
      <span>Учитывать состав тела<small v-if="!draft.enabled">По желанию · сравнить два расчёта</small></span>
      <ChevronDown class="arrow" :size="18" />
    </button>
    <div v-if="draft.enabled" class="fields">
      <label>Процент жира
        <span class="amount">
          <input v-model="draft.percent" type="text" inputmode="decimal" aria-label="Процент жира"
            autocomplete="off" placeholder="—" /><b>%</b>
        </span>
      </label>
      <div v-if="stale" class="confirm">
        <p>Вес изменился. Введите новый процент или подтвердите, что прежняя доля жира подходит для этого веса.</p>
        <button type="button" :disabled="!weightG" @click="$emit('confirm')">Оставить {{ draft.percent }}%</button>
      </div>
      <label class="method">Как определили
        <select v-model="draft.method" aria-label="Как определили">
          <option v-for="(label, key) in methods" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <p v-if="draft.method === 'estimate'">Оценка на глаз нужна только для сравнения. Она не изменит норму и не сохранится.</p>
      <label v-else>Дата замера
        <span class="calendar">
          {{ draft.day ? draft.day.split('-').reverse().join('.') : 'Выберите дату' }}
          <CalendarDays :size="17" />
          <input v-model="draft.day" type="date" aria-label="Дата замера" :max="today" />
        </span>
      </label>
      <div v-if="masses" class="masses" aria-live="polite">
        <div class="bar" aria-hidden="true"><i :style="{ width: percent + '%' }"></i></div>
        <div class="legend">
          <div><small>Жировая масса</small><strong>{{ massKg(masses.fatKg) }} кг</strong></div>
          <div><small>Безжировая масса</small><strong>{{ massKg(masses.leanKg) }} кг</strong></div>
        </div>
        <p>В безжировую массу входят мышцы, кости, органы и вода.</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.body-input { margin-top: 12px; }
.toggle, label, .legend { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.toggle { padding: 14px; width: 100%; color: var(--accent); font-size: 15px; font-weight: 760; text-align: left; }
.toggle span { flex: 1; }
.toggle small { font-size: 12px; color: var(--subtle); }
.toggle[aria-expanded=true] .arrow { transform: rotate(180deg); }
.fields { margin: 0 14px; padding: 12px 0 14px; border-top: 1px solid var(--hairline); display: grid; gap: 10px; }
label { min-width: 0; font-size: 13px; font-weight: 720; }
.amount, .calendar, select {
  display: flex; align-items: center; height: 43px; padding: 0 10px;
  min-width: 0; background: var(--page); border-radius: 12px; font-size: 16px; color: var(--ink);
}
.amount, .calendar { width: 58%; }
.calendar { position: relative; justify-content: space-between; gap: 3px; font-size: 15px; }
.calendar svg { color: var(--accent); }
.calendar input, .calendar input::-webkit-calendar-picker-indicator {
  position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer;
}
.amount input { min-width: 0; width: 100%; outline: none; }
.amount b { color: var(--muted); font-size: 13px; }
.amount:focus-within, select:focus, .calendar:focus-within { outline: 2px solid var(--primary); }
.method { display: grid; grid-template-columns: minmax(0,1fr); gap: 5px; }
select { width: 100%; font-weight: 650; }
:global(.van-theme-dark .body-input input[type=date]) { color-scheme: dark; }
p { font-size: 13px; line-height: 1.45; color: var(--subtle); }
.confirm { padding: 10px 12px; border-radius: 13px; background: var(--tint); }
.confirm button { color: var(--accent); font-weight: 740; padding: 9px 0 3px; }
.bar { margin: 6px 0 9px; background: var(--protein); border-radius: 8px; height: 8px; overflow: hidden; }
.bar i { display: block; height: 100%; background: var(--fat); border-right: 2px solid var(--surface); }
.legend { align-items: start; margin-bottom: 8px; }
.legend small { font-size: 12px; color: var(--subtle); }
.legend small::before { content: ''; display: inline-block; border-radius: 50%; width: 8px; height: 8px; margin-right: 5px; background: var(--fat); }
.legend div + div small::before { background: var(--protein); }
.legend strong { font-size: 18px; }
@media (max-width: 360px) {
  .toggle { font-size: 14px; padding-inline: 11px; }
  .legend small { font-size: 11px; }
  .amount, .calendar { padding-inline: 7px; }
}
</style>
