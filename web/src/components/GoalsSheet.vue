<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Button as VanButton } from 'vant'
import type { Goals } from '../api'
import { quantity } from '../diary'
import {
  createDraft, fieldText, goalFields, gramEnergy, isMacro, macroKeys, ratioFields, readGoals, readKcal,
  readMacros, setField, switchUnit, type GoalField, type GoalIssue,
} from '../goalEditor'
import { metrics } from '../metrics'
import { modes } from '../goalPlan'
import { defaultRatios, type PlanSettings } from '../planning'
import Sheet from './Sheet.vue'

const open = defineModel<boolean>({ required: true })
const props = defineProps<{
  goals: Goals; original: Goals; settings: PlanSettings; saving: boolean; error: string; preview?: boolean
}>()
const emit = defineEmits<{ save: [goals: Goals, settings: PlanSettings] }>()
const draft = ref(createDraft(props.goals, props.settings))
const mode = ref(props.settings.mode)
const invalid = ref<GoalIssue>()
const accepted = ref(false)
const saved = computed(() => goalFields(props.original))
const hasGoals = computed(() => Object.values(saved.value).some(value => value !== null))
const macros = computed(() => readMacros(draft.value))
const energy = computed(() => 'grams' in macros.value ? gramEnergy(macros.value.grams) : null)
const difference = computed(() => {
  const kcal = readKcal(draft.value)
  if (energy.value === null || kcal === null) return null
  return energy.value - kcal
})
const conflict = computed(() => !draft.value.byPercent && difference.value !== null && Math.abs(difference.value) > 2)
const standard = ratioFields(defaultRatios)
const custom = computed(() => macroKeys.some(key => draft.value.shares[key] !== standard[key]))

// Обновление дневника в фоне не должно заменять ввод пользователя.
watch(open, visible => {
  if (!visible) return
  draft.value = createDraft(props.goals, props.settings)
  mode.value = props.settings.mode
  invalid.value = undefined
  accepted.value = false
})

function selectUnit(byPercent: boolean) {
  switchUnit(draft.value, byPercent)
  invalid.value = undefined
  accepted.value = false
}

function input(key: GoalField, event: Event) {
  setField(draft.value, key, (event.target as HTMLInputElement).value)
  invalid.value = undefined
  if (isMacro(key) || key === 'kcal') accepted.value = false
}

function submit(clear = false) {
  if (props.saving) return
  invalid.value = undefined
  if (clear) {
    emit('save', { goal: null, macroGoals: { protein: null, fat: null, carbs: null }, fiberGoal: null, stepsGoal: null },
      { mode: props.settings.mode, calorieSource: null, ratios: null })
    return
  }
  const next = readGoals(draft.value, props.goals, props.settings)
  if ('message' in next) {
    invalid.value = next
    document.getElementById('goal-' + next.key)?.focus()
    return
  }
  if (mode.value !== props.settings.mode) {
    next.settings.mode = mode.value
    next.settings.calorieSource = next.goals.goal === null ? null : 'manual'
  }
  emit('save', next.goals, next.settings)
}
</script>

<template>
  <Sheet v-model="open" title="Дневные цели" :locked="saving">
    <form class="goal-form" @submit.prevent="submit()">
      <template v-if="!preview">
        <label class="mode">
          Режим питания
          <select v-model="mode" :disabled="saving" aria-label="Режим питания">
            <option :value="null">Без режима</option>
            <option v-for="item in modes" :key="item.key" :value="item.key">{{ item.name }}</option>
          </select>
        </label>
        <p v-if="mode !== settings.mode" class="mode-hint">Калории останутся такими, как вы указали ниже. Желаемый вес сохранится.</p>
      </template>
      <template v-for="field in metrics" :key="field.key">
        <div v-if="field.key === 'protein'" class="unit-row">
          <h3>БЖУ</h3>
          <div class="units" role="group" aria-label="Единицы БЖУ">
            <button type="button" :aria-pressed="draft.byPercent" :disabled="saving" @click="selectUnit(true)">Проценты</button>
            <button type="button" :aria-pressed="!draft.byPercent" :disabled="saving" @click="selectUnit(false)">Граммы</button>
          </div>
        </div>
        <div class="goal-field">
          <label :for="'goal-' + field.key">
            <component :is="field.icon" :size="18" :color="'var(--' + field.key + ')'" aria-hidden="true" />
            <span>{{ field.name }}
              <small v-if="isMacro(field.key) && draft.byPercent">
                {{ 'grams' in macros ? quantity(macros.grams[field.key]) + ' г' : '—' }}
              </small>
              <small v-else-if="hasGoals && fieldText(draft, field.key) !== (saved[field.key]?.toString() ?? '')"
                aria-hidden="true">
                Сейчас {{ saved[field.key] === null ? '—' : quantity(saved[field.key]) + ' ' + field.unit }}
              </small>
            </span>
          </label>
          <div>
            <input :id="'goal-' + field.key" type="text" :value="fieldText(draft, field.key)" @input="input(field.key, $event)"
              :aria-invalid="invalid?.key === field.key" :aria-describedby="invalid?.key === field.key ? 'goal-error' : undefined"
              :aria-label="field.name" :inputmode="isMacro(field.key) && draft.byPercent ? 'decimal' : 'numeric'"
              placeholder="—" autocomplete="off" :disabled="saving" />
            <span>{{ isMacro(field.key) && draft.byPercent ? '%' : field.unit }}</span>
          </div>
        </div>
        <p v-if="invalid?.key === field.key" id="goal-error" role="alert" class="issue">{{ invalid.message }}</p>
        <div v-if="field.key === 'carbs'" class="balance" aria-live="polite">
          <template v-if="draft.byPercent">
            <div v-if="'ratios' in macros && macros.ratios" class="track" aria-hidden="true">
              <i v-for="key in macroKeys" :key="key" :style="{ flex: macros.ratios[key], background: 'var(--' + key + ')' }" />
            </div>
            <p v-if="'message' in macros && !invalid" class="warning">{{ macros.message }}</p>
            <p v-if="'grams' in macros">Распределено 100%. Граммы зависят от калорий.</p>
            <button v-if="custom"
              type="button" :disabled="saving" @click="draft.shares = ratioFields(defaultRatios); invalid = undefined">
              Вернуть доли 20 / 30 / 50%
            </button>
          </template>
          <template v-else-if="energy !== null">
            <p>По БЖУ ≈ {{ quantity(energy) }} ккал<span v-if="difference !== null && difference !== 0">
              · на {{ quantity(Math.abs(difference)) }} ккал {{ difference < 0 ? 'меньше' : 'больше' }} цели</span>.</p>
            <div v-if="conflict && !accepted" class="options-row">
              <button type="button" :disabled="saving" @click="selectUnit(true)">Пересчитать по долям</button>
              <button type="button" :disabled="saving" @click="accepted = true">Оставить мои значения</button>
            </div>
          </template>
          <p v-else>Укажите нужные значения. Остальные можно пропустить.</p>
        </div>
      </template>
      <p v-if="error && !invalid" role="alert" class="note">{{ error }}</p>
      <p v-else-if="preview" class="note">Это предпросмотр. Проверить и сохранить план можно будет на следующем экране.</p>
      <p v-else class="note">Цели действуют с сегодняшнего дня. Чтобы убрать цель, очистите поле и сохраните.</p>
      <VanButton native-type="submit" class="primary" round block :loading="saving">
        {{ preview ? 'Применить к расчёту' : 'Сохранить' }}
      </VanButton>
      <button v-if="hasGoals && !preview" class="text-btn" type="button" :disabled="saving" @click="submit(true)">Убрать все цели</button>
    </form>
  </Sheet>
</template>

<style scoped>
.mode { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 0 10px; font-weight: 720; }
.mode select { padding: 9px; color: var(--accent); background: var(--tint); border-radius: 12px; font-size: 15px; }
.mode-hint { font-size: 13px; margin-bottom: 6px; color: var(--muted); }
.goal-field, .goal-field label, .goal-field > div, .unit-row { display: flex; align-items: center; gap: 9px; }
.goal-field { justify-content: space-between; padding: 5px 0; }
.goal-field label { font-weight: 720; font-size: 15px; }
.goal-field small { font-size: 12px; color: var(--subtle); }
.goal-field > div { width: 43%; max-width: 154px; border-radius: 14px; background: var(--page); padding: 0 12px; }
.goal-field > div:focus-within { outline: 2px solid var(--accent); }
.goal-field input { width: 100%; min-width: 0; font-size: 18px; font-weight: 770; padding: 9px 0; text-align: right; outline: none; }
.goal-field > div span { color: var(--muted); font-size: 13px; font-weight: 650; }
.unit-row { justify-content: space-between; border-top: 1px solid var(--line); margin: 10px 0 6px; padding-top: 12px; }
h3 { font-weight: 800; font-size: 16px; }
.units { display: flex; padding: 3px; border-radius: 14px; background: var(--page); }
.units button { flex: 1; padding: 9px 14px; border-radius: 11px; font-size: 14px; font-weight: 730; color: var(--subtle); }
.units [aria-pressed=true] { color: var(--accent); background: var(--surface); box-shadow: var(--card-shadow); }
.balance { padding: 9px 0 14px; border-bottom: 1px solid var(--line); margin-bottom: 10px; font-size: 13px; color: var(--subtle); }
.track { display: flex; gap: 3px; height: 7px; margin-bottom: 10px; }
.track i { border-radius: 6px; }
.options-row { display: flex; flex-wrap: wrap; column-gap: 16px; }
.balance button { font-weight: 740; color: var(--accent); padding-top: 7px; min-height: 36px; text-align: left; }
.note { font-size: 13px; }
.issue { font-size: 13px; padding: 2px 0 8px; }
.warning, [role=alert] { color: var(--danger); }
.text-btn { margin-top: 8px; }
@media (max-width: 360px) {
  .goal-field > div { width: 50%; padding: 0 8px; gap: 5px; }
  .goal-field label { gap: 6px; font-size: 14px; }
  .units button { padding-inline: 12px; }
}
</style>
