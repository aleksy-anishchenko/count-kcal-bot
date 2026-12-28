<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronRight, Pencil, Plus, Target } from '@lucide/vue'
import type { Measurement, Plan } from '../api'
import { dateLabel, shiftDay } from '../diary'
import { kg, shortDate, weightProgress, weightSeries, type Period } from '../weights'

const props = defineProps<{ today: string; plan: Plan; entries: Measurement[] }>()
const emit = defineEmits<{ edit: [day: string | null] }>()
const periods: Period[] = [7, 30, 90]
const period = defineModel<Period>('period', { required: true })
const selected = ref('')
const expanded = ref(false)
const series = computed(() => weightSeries(props.entries, props.today, period.value))
const active = computed(() => series.value?.points.find(item => item.day === selected.value) ?? series.value?.last)
const records = computed(() => series.value?.points.slice().reverse() ?? [])
const progress = computed(() => weightProgress(props.plan.start?.weightG, props.plan.targetG, props.plan.latest?.weightG))
const editDay = computed(() => selected.value || props.today)
const recorded = computed(() => props.entries.some(e => e.day === editDay.value))

watch([period, () => props.today], () => {
  selected.value = ''
  expanded.value = false
})
watch(() => props.plan.revision, () => { selected.value = '' })

function dayName(day: string) {
  if (day === props.today) return 'Сегодня'
  if (day === shiftDay(props.today, -1)) return 'Вчера'
  const year = day.slice(0, 4) === props.today.slice(0, 4) ? undefined : 'numeric'
  return dateLabel(day, { day: 'numeric', month: 'long', year })
}
function deltaLabel(delta: number) {
  if (delta === 0) return 'Без изменений'
  return (delta > 0 ? '+' : '−') + kg(Math.abs(delta)) + ' кг'
}

// Привязываем всю область между соседними точками к ближайшему дню.
// Так легче выбрать измерение на телефоне даже за короткий период.
function boundary(index: number) {
  const points = series.value?.points
  if (!points) return 0
  if (index === 0) return 0
  if (index === points.length) return 267
  return (points[index - 1].x + points[index].x) / 2
}
</script>

<template>
  <section class="paper chart">
    <div class="summary">
      <div aria-live="polite">
        <template v-if="active">
          <small>{{ active.day === plan.latest?.day ? 'Последний вес' : 'Измерение' }} · {{ shortDate(active.day, today) }}</small>
          <strong>{{ kg(active.weightG) }} <i>кг</i></strong>
        </template>
        <template v-else>
          <small>За этот период</small>
          <b>Нет измерений</b>
        </template>
      </div>
      <button class="write" @click="emit('edit', editDay)">
        <component :is="recorded ? Pencil : Plus" :size="17" />
        {{ recorded ? 'Изменить' : 'Записать' }}
      </button>
    </div>
    <div class="period" role="group" aria-label="Период">
      <button v-for="n in periods" :key="n" :aria-pressed="period === n" @click="period = n">{{ n }} дней</button>
    </div>
    <template v-if="series">
      <svg viewBox="0 0 310 144" role="group" aria-label="Динамика веса в килограммах">
        <defs>
          <linearGradient id="weight-fill" x1="0" x2="0" y1="0" y2="1">
            <stop stop-color="#9571ef" stop-opacity=".26" />
            <stop offset="1" stop-color="#9571ef" stop-opacity="0" />
          </linearGradient>
        </defs>
        <g v-for="row in series.ticks" :key="row.g">
          <path :d="'M6 ' + row.y + 'h255'" stroke="var(--hairline)" stroke-dasharray="3 4" />
          <text :y="row.y + 3.5" x="309" text-anchor="end">{{ kg(row.g) }}</text>
        </g>
        <template v-if="series.points.length > 1">
          <polygon :points="series.first.x + ',128 ' + series.line + ' ' + series.last.x + ',128'" fill="url(#weight-fill)" />
          <polyline :points="series.line" fill="none" stroke="var(--accent)" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.6" />
        </template>
        <g v-for="(p, i) of series.points" :key="p.day" tabindex="0" role="button" class="point"
          :aria-pressed="p.day === active?.day" :aria-label="dayName(p.day) + ', ' + kg(p.weightG) + ' кг'"
          @click="selected = p.day" @keydown.enter="selected = p.day" @keydown.space.prevent="selected = p.day">
          <circle v-if="p.day === active?.day" :cx="p.x" :cy="p.y" r="9" fill="var(--accent)" opacity=".15" />
          <circle :cx="p.x" :cy="p.y" :r="p.day === active?.day ? 5.2 : period === 90 ? 2 : 3.4"
            fill="var(--accent)" stroke="var(--surface)" :stroke-width="p.day === active?.day || period !== 90 ? 1.5 : 0" />
          <rect :x="boundary(i)" :width="boundary(i + 1) - boundary(i)" height="128" fill="transparent" />
        </g>
        <text x="0" y="142">{{ shortDate(series.start, today) }}</text>
        <text x="134" text-anchor="middle" y="142">{{ shortDate(shiftDay(series.start, Math.floor(period / 2)), today) }}</text>
        <text x="261" text-anchor="end" y="142">{{ shortDate(today, today) }}</text>
      </svg>
      <div v-if="series.delta !== null" class="difference">
        <b>{{ deltaLabel(series.delta) }}</b>
        <span>с {{ shortDate(series.first.day, today) }} по {{ shortDate(series.last.day, today) }}</span>
      </div>
    </template>
    <small v-if="!series && plan.latest">Последний вес · {{ kg(plan.latest.weightG) }} кг, {{ shortDate(plan.latest.day, today) }}</small>
    <small v-if="series?.delta == null">Для сравнения нужны два измерения за разные дни.</small>
  </section>

  <button class="paper row progress" :aria-label="plan.targetG ? 'Желаемый вес' : 'Задать желаемый вес'" @click="emit('edit', null)">
    <span class="setting-icon"><Target :size="22" /></span>
    <span class="grow">
      <b>{{ plan.targetG ? 'Цель · ' + kg(plan.targetG) + ' кг' : 'Задать желаемый вес' }}</b>
      <span v-if="progress?.percent != null" class="bar"><span :style="{ width: progress.percent + '%' }"></span></span>
      <small v-if="progress">
        <template v-if="progress.percent !== null && plan.start">Старт {{ kg(plan.start.weightG) }} кг · </template>
        {{ progress.label }}
      </small>
      <small v-else>{{ plan.targetG ? 'Запишите вес, чтобы увидеть прогресс' : 'Можно следить за весом без цели' }}</small>
    </span>
    <ChevronRight class="chevron" :size="18" />
  </button>
  <slot name="goalAction" />

  <div class="heading">
    <h2>Измерения</h2>
    <button @click="emit('edit', shiftDay(today, -1))">За другую дату</button>
  </div>
  <div v-if="records.length" class="paper measurements">
    <button v-for="e in records.slice(0, expanded ? undefined : 4)" :key="e.day" class="row" @click="emit('edit', e.day)">
      {{ dayName(e.day) }} <strong>{{ kg(e.weightG) }} кг</strong><Pencil :size="14" class="chevron" />
    </button>
    <button v-if="records.length > 4" class="row more" @click="expanded = !expanded">
      {{ expanded ? 'Свернуть' : 'Все измерения за период (' + records.length + ')' }}
    </button>
  </div>
  <small v-else>Добавьте вес за сегодня или выберите другую дату.</small>
</template>

<style scoped>
.chart { padding: 17px 18px 15px; }
.summary, .period, .write, .difference, .heading { display: flex; align-items: center; gap: 10px; }
.summary, .heading { justify-content: space-between; }
small { font-size: 13px; color: var(--subtle); }
.summary small { font-weight: 680; }
.summary strong { font-size: 35px; font-weight: 820; letter-spacing: -.04em; line-height: 1.28; margin: 3px 0; }
.summary i { font-size: 18px; font-style: normal; color: var(--muted); }
.write {
  gap: 5px; border-radius: 25px; padding: 12px 15px; line-height: 1.25;
  color: white; background: var(--primary); font-weight: 730; font-size: 14px;
}
.period { background: var(--page); margin: 12px 0 15px; padding: 4px; gap: 4px; border-radius: 16px; }
.period button { flex: 1; font-size: 13px; font-weight: 740; color: var(--subtle); height: 36px; border-radius: 13px; }
.period [aria-pressed=true] { color: var(--accent); background: var(--surface); box-shadow: 0 2px 6px #30294014; }
svg[role=group] { width: 100%; overflow: visible; }
text { fill: var(--subtle); font-weight: 620; font-size: 11px; }
.point { cursor: pointer; }
.point circle { pointer-events: none; }
.point:focus-visible { outline: 2px solid var(--accent); }
.difference { padding-top: 14px; margin-top: 13px; border-top: 1px solid var(--hairline); gap: 8px; flex-wrap: wrap; }
.difference b { border-radius: 11px; padding: 4px 9px; color: var(--accent); background: var(--tint); font-size: 14px; }
.difference span { font-size: 13px; color: var(--subtle); }
.progress { margin-top: 13px; }
.progress small { font-size: 12px; }
.bar { display: block; height: 6px; border-radius: 8px; overflow: hidden; background: var(--tint); margin: 9px 0; }
.bar span { display: block; height: 100%; background: var(--primary); border-radius: 8px; }
.heading { margin: 12px 0 5px; }
.heading button { min-height: 44px; font-size: 13px; font-weight: 730; color: var(--accent); }
.measurements button { font-size: 14px; font-weight: 640; }
.measurements strong { margin-left: auto; }
.measurements .more { justify-content: center; font-weight: 740; color: var(--accent); }
@media (max-width: 360px) {
  .chart, .progress { padding: 12px; }
  .summary small { font-size: 11px; }
  .summary strong { font-size: 27px; }
  .write { font-size: 12px; padding: 11px; }
  .difference span { font-size: 12px; }
}
</style>
