<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { metrics } from '../metrics'
import { Button as VanButton } from 'vant'
import type { Goals } from '../api'
import { quantity } from '../diary'
import Sheet from './Sheet.vue'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{ goals: Goals; original: Goals; saving: boolean; error: string }>()
const emit = defineEmits<{ save: [goals: Goals] }>()
const values = ref({ kcal: '', protein: '', fat: '', carbs: '', fiber: '', steps: '' })
const invalid = ref('')
function fields(goals: Goals) {
  return { kcal: goals.goal, ...goals.macroGoals, fiber: goals.fiberGoal, steps: goals.stepsGoal }
}
const saved = computed(() => fields(props.original))
const hasGoals = computed(() => Object.values(saved.value).some(v => v !== null))

// Обновление дневника в фоне не должно заменять ввод пользователя.
watch(open, visible => {
  if (!visible) return
  const initial = fields(props.goals)
  for (const { key } of metrics) values.value[key] = initial[key]?.toString() ?? ''
  invalid.value = ''
})

function submit(clear = false) {
  if (props.saving) return
  const next: Goals = { goal: null, macroGoals: { protein: null, fat: null, carbs: null }, fiberGoal: null, stepsGoal: null }
  invalid.value = ''
  if (!clear) {
    for (const { key, name, max } of metrics) {
      const value = values.value[key].trim()
      if (!value) continue
      if (!/^[1-9]\d*$/.test(value) || Number(value) > max) {
        invalid.value = 'Введите целое число от 1 до ' + quantity(max) + ' в поле «' + name + '».'
        document.getElementById('goal-' + key)?.focus()
        return
      }
      if (key === 'kcal') next.goal = Number(value)
      else if (key === 'steps') next.stepsGoal = Number(value)
      else if (key === 'fiber') next.fiberGoal = Number(value)
      else next.macroGoals[key] = Number(value)
    }
  }
  emit('save', next)
}
</script>

<template>
  <Sheet v-model="open" title="Дневные цели" :locked="saving">
    <form class="goal-form" @submit.prevent="submit()" @input="invalid = ''">
      <div v-for="field in metrics" :key="field.key" class="goal-field">
        <label :for="'goal-' + field.key">
          <component :is="field.icon" :size="18" :color="'var(--' + field.key + ')'" aria-hidden="true" />
          <span>{{ field.name }}
            <small v-if="hasGoals && values[field.key] !== (saved[field.key]?.toString() ?? '')" aria-hidden="true">
              Сейчас {{ saved[field.key] === null ? '—' : quantity(saved[field.key]) + ' ' + field.unit }}
            </small>
          </span>
        </label>
        <div>
          <input :id="'goal-' + field.key" v-model="values[field.key]" type="text" :aria-label="field.name"
            inputmode="numeric" placeholder="—" autocomplete="off" :disabled="saving" />
          <span>{{ field.unit }}</span>
        </div>
      </div>
      <p v-if="invalid || error" role="alert" class="note">{{ invalid || error }}</p>
      <p v-else class="note">Цели действуют с сегодняшнего дня. Чтобы убрать цель, очистите поле и сохраните.</p>
      <VanButton native-type="submit" class="primary" round block :loading="saving">Сохранить</VanButton>
      <button v-if="hasGoals" class="text-btn" type="button" :disabled="saving" @click="submit(true)">Убрать все цели</button>
    </form>
  </Sheet>
</template>

<style scoped>
.goal-field, .goal-field label, .goal-field > div { display: flex; align-items: center; gap: 9px; }
.goal-field { justify-content: space-between; padding: 5px 0; }
.goal-field label { font-weight: 720; font-size: 15px; }
.goal-field > div { width: 43%; max-width: 154px; border-radius: 14px; background: var(--page); padding: 0 12px; }
.goal-field > div:focus-within { outline: 2px solid var(--accent); }
.goal-field input { width: 100%; min-width: 0; font-size: 18px; font-weight: 770; padding: 9px 0; text-align: right; outline: none; }
.goal-field > div span { color: var(--muted); font-size: 13px; font-weight: 650; }
.note { font-size: 13px; }
[role=alert] { color: var(--danger); }
.text-btn { margin-top: 8px; }
@media (max-width: 360px) {
  .goal-field > div { width: 50%; padding: 0 8px; gap: 5px; }
  .goal-field label { gap: 6px; font-size: 14px; }
}
</style>
