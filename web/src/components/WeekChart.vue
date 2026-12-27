<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRight } from '@lucide/vue'
import type { Day } from '../api'
import { calories, complete, dateLabel, quantity, weeklyAverage } from '../diary'

const props = defineProps<{ days: Day[] }>()
defineEmits<{ select: [day: string] }>()
const max = computed(() => Math.max(1, ...props.days.map(d => calories(d) ?? 0)))
const average = computed(() => weeklyAverage(props.days))
const weekday = (day: string) => dateLabel(day, { weekday: 'short' })
const total = (day: Day) => !day.foodCount ? 'Нет записей'
  : !day.kcalKnown ? 'Калорийность неизвестна'
  : (complete(day) ? '' : 'Часть данных · ') + quantity(calories(day)) + ' ккал'
</script>

<template>
  <div class="week-chart">
    <section class="paper week-plot">
      <div class="flex items-center justify-between gap-2">
        <h2>За 7 дней</h2>
        <span>{{ dateLabel(days[0].day, {day:'numeric', month:'short'}) }} — {{ dateLabel(days[6].day, {day:'numeric', month:'short'}) }}</span>
      </div>
      <div class="bars">
        <button v-for="d in days" :key="d.day" :aria-label="dateLabel(d.day) + ', ' + total(d)" @click="$emit('select', d.day)">
          <span v-if="d.foodCount">{{ quantity(calories(d)) }}</span>
          <div :style="{ height: Math.max(3, (calories(d) ?? 0) * 90 / max) + 'px' }" :class="{ missing: !d.foodCount }"></div>
          <b>{{ weekday(d.day) }}</b>
        </button>
      </div>
      <p v-if="average !== null" class="average">В среднем <b>{{ quantity(average) }} ккал</b> в день</p>
      <small>Среднее учитывает только завершённые дни с записями и известной калорийностью.</small>
    </section>
    <h2 class="section-title">По дням</h2>
    <div class="paper">
      <button v-for="d in days.slice().reverse()" :key="d.day" class="row justify-between" @click="$emit('select', d.day)">
        <span>{{ dateLabel(d.day) }}</span>
        <span class="day-link">{{ total(d) }} <ChevronRight :size="16" /></span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.week-plot { padding: 20px; }
.week-plot span, .week-plot small { color: var(--subtle); font-size: 12px; }
.bars { display: flex; gap: 3px; margin: 20px -7px; }
.bars button { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 7px; height: 145px; }
.bars button span { color: var(--ink); font-size: clamp(9px, 2.8vw, 13px); font-weight: 700; }
.bars button b { font-size: 12px; text-transform: uppercase; color: var(--subtle); }
.bars button div { background: color-mix(in srgb, var(--accent) 53%, var(--tint)); width: 60%; max-width: 32px; border-radius: 7px; }
.bars button:last-child div, .bars button:hover div { background: var(--primary); }
.bars button div.missing { background: var(--line); }
.average { font-size: 17px; margin-bottom: 4px; }
.day-link { font-size: 13px; display: flex; align-items: center; gap: 6px; color: var(--subtle); text-align: right; }
</style>
