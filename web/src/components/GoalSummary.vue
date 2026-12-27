<script setup lang="ts">
import { Drumstick, Droplet, Flame, Wheat } from '@lucide/vue'
import type { Goals } from '../api'
import { quantity } from '../diary'

defineProps<{ goals: Goals; previous?: Goals }>()
const nutrients = [
  { key: 'protein', name: 'Белки', icon: Drumstick },
  { key: 'fat', name: 'Жиры', icon: Droplet },
  { key: 'carbs', name: 'Углеводы', icon: Wheat },
] as const
const withUnit = (amount: number | null, unit: string) => amount === null ? '—' : quantity(amount) + ' ' + unit
</script>

<template>
  <div class="paper goal-card">
    <div class="energy-plan">
      <svg viewBox="0 0 220 140" aria-hidden="true" fill="none">
        <path v-for="i in 12" :key="i" d="M-15 130C84 133 51 24 171 33S218 -46 231 -83"
          :transform="'translate(' + 6*i + ' ' + 6*i + ')'" stroke="white" opacity=".22" />
      </svg>
      <span><Flame :size="17" fill="currentColor"/>{{ previous ? 'Новая цель' : 'Калории в день' }}</span>
      <strong>{{ quantity(goals.goal) }} <i v-if="goals.goal !== null">ккал</i></strong>
      <small v-if="previous">Сейчас {{ withUnit(previous.goal, 'ккал') }}</small>
    </div>
    <div class="macros">
      <div v-for="{ key, name, icon } in nutrients" :key="key">
        <b><component :is="icon" :size="16" :color="'var(--' + key + ')'" />{{ name }}</b>
        <strong>{{ quantity(goals.macroGoals[key]) }} <i v-if="goals.macroGoals[key] !== null">г</i></strong>
        <small v-if="previous">Сейчас {{ withUnit(previous.macroGoals[key], 'г') }}</small>
      </div>
    </div>
    <p v-if="goals.fiberGoal !== null || goals.stepsGoal !== null">
      <span v-if="goals.fiberGoal !== null">Клетчатка {{ quantity(goals.fiberGoal) }} г</span>
      <span v-if="goals.stepsGoal !== null">Шаги {{ quantity(goals.stepsGoal) }}</span>
    </p>
  </div>
</template>

<style scoped>
.goal-card { margin-bottom: 14px; }
.energy-plan {
  position: relative; overflow: hidden; padding: 18px 21px;
  color: white; background: linear-gradient(120deg, #5b31d7, #916dff);
}
.energy-plan > svg { position: absolute; right: -20px; bottom: -14px; height: 145px; width: 230px; }
.energy-plan span, .macros b { display: flex; align-items: center; gap: 5px; }
.energy-plan span { color: #dcffab; font-size: 14px; font-weight: 720; }
.energy-plan strong { font-size: 39px; letter-spacing: -.04em; line-height: 1.3; font-weight: 830; }
.energy-plan small { color: white; }
i { font-size: .56em; font-weight: 650; font-style: normal; letter-spacing: 0; }
.macros { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; padding: 17px 18px; }
.macros b { font-size: 13px; }
.macros strong { font-size: 22px; margin-top: 4px; }
.macros i { font-size: 14px; }
.macros small, .macros i, p { color: var(--subtle); }
.macros small { font-size: 12px; }
p { display: flex; gap: 6px 16px; flex-wrap: wrap; padding: 12px 16px; border-top: 1px solid var(--hairline); font-size: 13px; }
@media (max-width: 365px) {
  .macros { padding: 14px 12px; }
  .macros b { font-size: 12px; gap: 3px; }
  .macros strong { font-size: 19px; }
}
</style>
