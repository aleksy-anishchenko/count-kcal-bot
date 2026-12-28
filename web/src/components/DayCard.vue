<script setup lang="ts">
import { computed } from 'vue'
import { Drumstick, Droplet, Flame, Footprints, Leaf, Pencil, Wheat } from '@lucide/vue'
import type { Day, Diary } from '../api'
import { calories, complete, dailyProgress, goalProgress, quantity } from '../diary'
import SaladArt from './SaladArt.vue'

const props = defineProps<{ day: Day; diary: Pick<Diary, 'today' | 'visible' | 'dayGoals' | 'steps'> }>()
defineEmits<{ steps: [] }>()
const history = computed(() => props.day.day !== props.diary.today)
const visible = computed(() => props.diary.visible)
const targets = computed(() => props.diary.dayGoals)
const noRecords = computed(() => history.value && !props.day.foodCount)
const goal = computed(() => targets.value?.goal ?? null)

const macros = [
  { name: 'Белки', value: 'protein', known: 'proteinKnown', icon: Drumstick },
  { name: 'Жиры', value: 'fat', known: 'fatKnown', icon: Droplet },
  { name: 'Углеводы', value: 'carbs', known: 'carbsKnown', icon: Wheat },
] as const
const nutrients = computed(() => macros.filter(n => visible.value[n.value]).map(n => {
  const value = noRecords.value ? null : props.day[n.value]
  const incomplete = props.day[n.known] < props.day.foodCount
  const target = noRecords.value ? null : targets.value?.macroGoals[n.value] ?? null
  const progress = incomplete ? null : goalProgress(value, target)
  return { ...n, amount: value, incomplete, target, progress }
}))
const partial = computed(() => nutrients.value.some(n => n.incomplete))
const hasTargets = computed(() => nutrients.value.some(n => n.target))
const progress = computed(() => noRecords.value ? null : dailyProgress(props.day, goal.value))
const partialFiber = computed(() => props.day.fiberKnown < props.day.foodCount)
const fiberProgress = computed(() => noRecords.value || partialFiber.value ? null : goalProgress(props.day.fiber, targets.value?.fiberGoal ?? null))
const stepsProgress = computed(() => goalProgress(props.diary.steps, targets.value?.stepsGoal ?? null))
function balanceLabel(left: number) {
  if (left < 0) return 'Сверх цели'
  return history.value ? 'Ниже цели' : 'Осталось'
}
</script>

<template>
  <section v-if="visible.kcal || nutrients.length" class="day-card" aria-label="Итого за день">
    <div v-if="visible.kcal" class="energy" :class="{ 'has-ring': progress }">
      <svg class="waves" width="100%" height="100%" viewBox="0 0 360 160" preserveAspectRatio="none" aria-hidden="true">
        <path v-for="i in 12" :key="i" d="M66 197 C202 189 141 35 277 42 S360 18 405 -40" fill="none"
          stroke="white" stroke-width=".8" :transform="'translate(' + 6*i + ' ' + 6*i + ')'" />
      </svg>
      <div class="energy-info">
        <div class="energy-label"><Flame :size="17" fill="currentColor" :stroke-width="1.7" /> Съедено</div>
        <div class="energy-total" :class="{ 'long-number': (day.kcal || 0) >= 10000 }">
          {{ quantity(noRecords ? null : calories(day)) }} <span>ккал</span>
        </div>
        <template v-if="progress">
          <p v-if="progress.left === 0">Цель достигнута</p>
          <p v-else>{{ balanceLabel(progress.left) }} <b>{{ quantity(Math.abs(progress.left)) }} ккал</b></p>
        </template>
        <p v-else-if="noRecords">Нет записей</p>
        <p v-else-if="!complete(day)">{{ day.kcalKnown ? 'По известным данным' : 'Калорийность неизвестна' }}</p>
        <p v-else>{{ history ? 'Без цели на этот день' : 'Цель не задана' }}</p>
      </div>
      <div v-if="progress" class="progress-ring">
        <svg viewBox="0 0 124 124" aria-hidden="true">
          <circle cx="62" cy="62" r="55" opacity=".19" stroke="white"/>
          <circle v-if="progress.percent" cx="62" cy="62" r="55" stroke-linecap="round"
            :stroke="progress.left < 0 ? '#ffda89' : '#c1fa81'"
            transform="rotate(-90 62 62)" pathLength="100" :stroke-dasharray="Math.min(progress.percent, 100) + ' 100'" />
        </svg>
        <strong :class="{ compact: progress.percent > 999 }">{{ progress.percent }}%</strong>
        <span>Цель {{ quantity(goal) }}</span>
      </div>
      <SaladArt v-else class="salad-art" />
    </div>
    <div v-if="nutrients.length" class="nutrients" :class="{ tracked: hasTargets }">
      <div v-for="n in nutrients" :key="n.value" :class="n.value" :style="{ '--metric': 'var(--' + n.value + ')' }">
        <div class="nutrient-label"><component :is="n.icon" :size="16" :stroke-width="2.4" />{{ n.name }}</div>
        <div v-if="n.progress" class="track" aria-hidden="true">
          <div :style="{ width: Math.min(100, n.progress.percent) + '%' }"></div>
        </div>
        <strong>
          {{ quantity(n.amount) }}<sup v-if="n.incomplete && n.amount !== null">*</sup>
          <span v-if="n.progress"> / {{ quantity(n.target) }} г</span><span v-else-if="n.amount !== null"> г</span>
        </strong>
        <small v-if="n.progress">
          <template v-if="!n.progress.left">Цель достигнута</template>
          <template v-else>{{ balanceLabel(n.progress.left) }} {{ quantity(Math.abs(n.progress.left)) }} г</template>
        </small>
        <small v-else-if="!n.progress && hasTargets">{{ n.incomplete ? 'Мало данных' : 'Без цели' }}</small>
      </div>
    </div>
    <div v-if="partial || (visible.kcal && !complete(day))" class="unknown">
      <p v-if="partial">БЖУ известны не для всех блюд. Учтены только известные значения.</p>
      <p v-if="visible.kcal && !complete(day)">Блюд с известной калорийностью — {{ day.kcalKnown }} из {{ day.foodCount }}.</p>
    </div>
  </section>
  <div v-if="visible.fiber || visible.steps" class="extra-metrics">
    <article v-if="visible.fiber" class="paper fiber">
      <div class="extra-head"><Leaf :size="17" />Клетчатка</div>
      <div v-if="fiberProgress" class="track" aria-hidden="true">
        <div :style="{ width: Math.min(100, fiberProgress.percent) + '%' }"></div>
      </div>
      <strong v-if="!noRecords && day.fiber !== null">
        {{ quantity(day.fiber) }}<span><template v-if="fiberProgress"> / {{ quantity(targets?.fiberGoal ?? null) }}</template> г</span>
      </strong>
      <small v-if="noRecords || partialFiber">{{ day.fiberKnown ? 'По ' + day.fiberKnown + ' из ' + day.foodCount + ' блюд' : 'Нет данных' }}</small>
    </article>
    <button v-if="visible.steps" class="paper steps" aria-label="Записать шаги" aria-describedby="steps-value" @click="$emit('steps')">
      <span class="extra-head"><Footprints :size="17" />Шаги<Pencil class="ml-auto" :size="13" /></span>
      <span v-if="stepsProgress" class="track" aria-hidden="true">
        <span :style="{ width: Math.min(100, stepsProgress.percent) + '%' }"></span>
      </span>
      <strong id="steps-value" v-if="diary.steps !== null">
        {{ quantity(diary.steps) }}<span v-if="stepsProgress"> / {{ quantity(targets?.stepsGoal ?? null) }}</span>
      </strong>
      <span id="steps-value" v-else class="enter-steps">Ввести шаги</span>
    </button>
  </div>
</template>

<style scoped>
.day-card {
  background: var(--surface);
  border-radius: 25px;
  overflow: hidden;
  box-shadow: var(--card-shadow);
}
.energy {
  position: relative; isolation: isolate; overflow: hidden;
  background: radial-gradient(ellipse at 86% 10%, #9375ff 1%, transparent 62%), linear-gradient(118deg, #6236da, #653be9 55%, #7553f7);
  display: flex; justify-content: space-between; align-items: center;
  min-height: 158px; padding: 18px 6%; color: #fff;
}
.waves { position: absolute; inset: 0; opacity: .14; z-index: -1; }
.has-ring .waves { mask-image: radial-gradient(circle at 77% 50%, transparent 14%, black 38%); }
.energy-label { display: flex; gap: 5px; align-items: center; font-size: 15px; font-weight: 650; }
.energy-label svg { color: #d3ff9f; }
.energy-total {
  font-size: clamp(38px, 11vw, 52px); font-weight: 830; line-height: 1.15;
  letter-spacing: -.05em; margin: 4px 0 12px; white-space: nowrap;
}
.energy-total span { font-size: 18px; font-weight: 650; letter-spacing: -.02em; }
.energy-total.long-number { font-size: clamp(26px, 7vw, 39px); }
.energy-info > p { font-size: 13px; font-weight: 550; color: #eeeaff; }
.energy-info b { font-weight: 800; color: white; }
.energy-info { position: relative; z-index: 1; max-width: 57%; }
.progress-ring {
  position: relative; display: flex; flex-direction: column; justify-content: center;
  align-items: center; width: min(39%, 136px); flex-shrink: 0; aspect-ratio: 1;
}
.progress-ring > svg { position: absolute; inset: 0; width: 100%; fill: none; stroke-width: 10px; }
.progress-ring strong { font-size: clamp(22px,6.6vw,32px); line-height: 1.1; font-weight: 820; letter-spacing: -.04em; }
.progress-ring .compact { font-size: clamp(13px,3vw,17px); }
.progress-ring span { display: flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 650; margin-top: 3px; }
.salad-art { position: absolute; right: 3%; width: 44%; max-height: 94%; }
.nutrients { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0,1fr); padding: 16px 5% 17px; gap: 5%; text-align: center; }
.nutrients.tracked { text-align: left; }
.nutrient-label { display: flex; align-items: center; justify-content: center; gap: 5px; font-size: 13px; color: var(--subtle); font-weight: 710; }
.tracked .nutrient-label { justify-content: flex-start; color: var(--ink); }
.nutrient-label svg { color: var(--metric); }
.fat svg { fill: color-mix(in srgb, currentColor 22%, transparent); }
.track { display: block; height: 7px; border-radius: 8px; margin: 8px 0; background: color-mix(in srgb, var(--metric) 19%, var(--surface)); }
.track > * { display: block; background: var(--metric); border-radius: inherit; height: 100%; }
.extra-metrics { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0,1fr); gap: 12px; }
.day-card + .extra-metrics { margin-top: 12px; }
.extra-metrics .paper { display: flex; flex-direction: column; text-align: left; padding: 13px clamp(12px,4vw,18px) 14px; }
.extra-metrics .track { margin-bottom: 0; }
.extra-metrics .track + strong { margin-top: 8px; }
.fiber { --metric: var(--fiber); }
.steps { --metric: var(--steps); }
.extra-head { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 750; }
.extra-head svg { color: var(--metric); }
.extra-head svg:last-child:not(:first-child) { color: var(--subtle); }
.extra-metrics strong { margin-top: 6px; font-size: 18px; font-weight: 810; line-height: 1.28; letter-spacing: -.04em; }
.extra-metrics strong span, .extra-metrics small { font-size: 13px; font-weight: 630; color: var(--subtle); letter-spacing: -.015em; }
.extra-metrics small, .enter-steps { display: block; margin-top: 6px; }
.enter-steps { font-weight: 730; font-size: 14px; color: var(--accent); }
.energy + .unknown { padding-top: 12px; }
.nutrients strong { font-size: 20px; line-height: 1.2; margin-top: 4px; font-weight: 810; letter-spacing: -.04em; }
.nutrients strong span { font-size: 14px; font-weight: 620; letter-spacing: -.015em; }
.tracked strong { font-size: 18px; }
.tracked .nutrient-label + strong { margin-top: 23px; }
.tracked strong span { font-size: 13px; color: var(--subtle); }
.nutrients small { color: var(--subtle); font-size: clamp(11px, 3vw, 13px); letter-spacing: -.02em; }
.unknown { font-size: 12px; padding: 0 20px 14px; color: var(--subtle); }
@media (max-width: 360px) {
  .energy { min-height: 139px; padding: 16px 5%; }
  .energy-total { font-size: 33px; }
  .energy-total.long-number { font-size: 23px; }
  .energy-total span { font-size: 15px; }
  .energy-info > p { font-size: 12px; }
  .nutrients { gap: 3%; padding-inline: 4%; }
  .nutrient-label { gap: 3px; font-size: 12px; }
  .progress-ring span { font-size: 10px; }
  .nutrients strong { font-size: 16px; }
  .tracked strong span { font-size: 12px; }
  .nutrients small { font-size: 10px; }
  .extra-metrics strong { font-size: 16px; }
  .extra-metrics strong span, .extra-metrics small { font-size: 12px; }
}
</style>
