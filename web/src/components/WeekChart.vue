<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import type { Day } from '../api'
import { calories, complete, dailyAverage, dateLabel, quantity } from '../diary'

const props = defineProps<{ days: Day[] }>()
const periods = [7, 30, 90] as const
defineEmits<{ select: [day: string]; period: [value: typeof periods[number]] }>()
const extended = computed(() => props.days.length > 7)
const expanded = ref(false)
const max = computed(() => Math.max(1, ...props.days.map(d => Math.max(calories(d) ?? 0, d.goal ?? 0))))
const showTargets = computed(() => props.days.some(d => d.goal))
const partial = (day: Day) => day.kcalKnown > 0 && !complete(day)
const showPartial = computed(() => props.days.some(partial))
const average = computed(() => dailyAverage(props.days))
const numericDate = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'UTC' })
const longDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const total = (day: Day) => !day.foodCount ? 'Нет записей'
  : !day.kcalKnown ? 'Калорийность неизвестна'
  : (complete(day) ? '' : 'Часть данных · ') + quantity(calories(day))
    + (day.goal && complete(day) ? ' из ' + quantity(day.goal) : '') + ' ккал'
const points = computed(() => props.days.map(d => ({
  ...d, title: longDate.format(Date.parse(d.day)), total: total(d),
  label: extended.value ? numericDate.format(Date.parse(d.day)) : dateLabel(d.day, { weekday: 'short' }),
})))
const records = computed(() => points.value.slice(expanded.value ? 0 : -7).reverse())

// Даже за три месяца каждый столбик и его отметка цели относятся к одному дню.
// После фоновой загрузки того же периода сохраняем прокрутку.
const bars = ref<HTMLElement>()
const lastStart = computed(() => props.days.length - 7)
const firstVisible = ref(lastStart.value)
const short = (day: string) => dateLabel(day, { day: 'numeric', month: 'short' })
watch([() => props.days.length, () => props.days.at(-1)?.day], async () => {
  expanded.value = false
  firstVisible.value = lastStart.value
  await nextTick()
  if (bars.value) bars.value.scrollLeft = bars.value.scrollWidth
}, { immediate: true })
function syncScroll() {
  const el = bars.value
  if (!el?.clientWidth) return
  firstVisible.value = Math.max(0, Math.min(lastStart.value, Math.round(7 * el.scrollLeft / el.clientWidth)))
}
function scroll(direction: number) {
  const el = bars.value
  if (el) el.scrollBy({ left: direction * el.clientWidth })
}
</script>

<template>
  <div class="week-chart">
    <section class="paper week-plot">
      <div class="flex items-center justify-between gap-2">
        <h2>За {{ days.length }} дней</h2>
        <span>{{ short(days[0].day) }} — {{ short(days[days.length - 1].day) }}</span>
      </div>
      <div class="period" role="group" aria-label="Период питания">
        <button v-for="n in periods" :key="n" :aria-pressed="days.length === n" @click="$emit('period', n)">{{ n }} дней</button>
      </div>
      <div v-if="extended" class="paging">
        <button aria-label="Предыдущие 7 дней" :disabled="!firstVisible" @click="scroll(-1)"><ChevronLeft :size="19" /></button>
        <span>{{ short(days[firstVisible].day) }} — {{ short(days[firstVisible + 6].day) }}</span>
        <button aria-label="Следующие 7 дней" :disabled="firstVisible === lastStart" @click="scroll(1)"><ChevronRight :size="19" /></button>
      </div>
      <div ref="bars" class="bars" @scroll.passive="syncScroll">
        <button v-for="d in points" :key="d.day" :aria-label="d.title + ', ' + d.total" @click="$emit('select', d.day)">
          <span v-if="d.foodCount">{{ quantity(calories(d)) }}<sup v-if="partial(d)">*</sup></span>
          <div class="column">
            <div class="bar" :style="{ height: Math.max(3, (calories(d) ?? 0) * 100 / max) + '%' }"
              :class="{ missing: !d.foodCount || !d.kcalKnown }"></div>
            <i v-if="d.goal" :style="{ bottom: d.goal * 100 / max + '%' }"></i>
          </div>
          <b>{{ d.label }}</b>
        </button>
      </div>
      <small v-if="showTargets" class="legend"><i></i> Цель на каждый день</small>
      <small v-if="showPartial" class="legend">* Учтены только блюда с известной калорийностью.</small>
      <p v-if="average !== null" class="average">В среднем <b>{{ quantity(average) }} ккал</b> в день</p>
      <small>Среднее учитывает только завершённые дни с записями и известной калорийностью.</small>
    </section>
    <h2 class="section-title">По дням</h2>
    <div class="paper">
      <button v-for="d in records" :key="d.day" class="row justify-between" @click="$emit('select', d.day)">
        <span>{{ d.title }}</span>
        <span class="day-link">{{ d.total }} <ChevronRight :size="16" /></span>
      </button>
      <button v-if="extended" class="row more" :aria-expanded="expanded" @click="expanded = !expanded">
        {{ expanded ? 'Свернуть' : 'Все дни за период (' + days.length + ')' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.week-plot { padding: 20px; }
.week-plot span, .week-plot small { color: var(--subtle); font-size: 12px; }
.period { display: flex; background: var(--page); margin-top: 12px; padding: 4px; gap: 4px; border-radius: 16px; }
.period button { flex: 1; font-size: 13px; font-weight: 740; color: var(--subtle); height: 36px; border-radius: 13px; }
.period [aria-pressed=true] { color: var(--accent); background: var(--surface); box-shadow: var(--card-shadow); }
.paging { display: flex; align-items: center; justify-content: space-between; margin: 6px -6px 0; }
.paging button { width: 40px; height: 40px; display: grid; place-items: center; color: var(--accent); }
.paging span { font-size: 13px; font-weight: 680; }
.bars { display: flex; margin: 8px -7px 20px; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; }
.bars::-webkit-scrollbar { display: none; }
.paging + .bars { margin-top: 0; }
.bars button { flex: 0 0 calc(100% / 7); scroll-snap-align: start; min-width: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: flex-end; gap: 7px; height: 145px; }
.bars button span { color: var(--ink); font-size: clamp(9px, 2.8vw, 13px); font-weight: 700; }
.bars button b { font-size: 12px; text-transform: uppercase; color: var(--subtle); }
.paging + .bars button b { font-size: clamp(10px, 2.8vw, 12px); }
.column { position: relative; display: flex; align-items: end; justify-content: center; width: 100%; height: 90px; }
.bar { background: color-mix(in srgb, var(--accent) 53%, var(--tint)); width: 60%; max-width: 32px; border-radius: 7px; }
.bars button:last-child .bar, .bars button:hover .bar { background: var(--primary); }
.bars button .bar.missing { background: var(--line); }
.column i, .legend i { background: var(--ink); height: 2px; border-radius: 3px; box-shadow: 0 0 0 1px var(--surface); }
.column i { position: absolute; width: 88%; max-width: 42px; }
.legend { display: flex; gap: 7px; align-items: center; margin: -6px 0 12px; }
.legend i { width: 16px; }
.average { font-size: 17px; margin-bottom: 4px; }
.day-link { font-size: 13px; display: flex; align-items: center; gap: 6px; color: var(--subtle); text-align: right; max-width: 60%; }
.more { justify-content: center; font-weight: 740; color: var(--accent); }
@media (max-width: 360px) {
  .week-plot { padding: 14px; }
  .week-plot h2 { font-size: 17px; }
  .week-plot span { font-size: 11px; }
}
</style>
