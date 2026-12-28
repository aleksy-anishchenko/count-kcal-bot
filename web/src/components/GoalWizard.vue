<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import {
  Activity, Armchair, ArrowLeft, ArrowRight, Bike, Calculator, Check, ChevronRight,
  Equal, Footprints, PencilLine, TrendingDown, TrendingUp,
} from '@lucide/vue'
import type { Goals, Plan, PlanUpdate } from '../api'
import { quantity } from '../diary'
import {
  compareModes, modes, planUpdate, previewPlan, targetConflict,
  type GoalEntry, type Intent, type NutritionPlan,
} from '../goalPlan'
import { compareMaintenance, compositionMasses, isAutoSource, type Answers, type AutoSource, type BodyComposition, type PlanSettings } from '../planning'
import { massKg, methods, useComposition } from '../bodyComposition'
import { kg, parseWeight, shortDate } from '../weights'
import CompositionFields from './CompositionFields.vue'
import CompositionComparison from './CompositionComparison.vue'
import GoalArt from './GoalArt.vue'
import GoalSummary from './GoalSummary.vue'
import GoalsSheet from './GoalsSheet.vue'
import PlanChoices from './PlanChoices.vue'

const props = defineProps<{
  first: boolean
  entry: GoalEntry
  goals: Goals
  plan: Plan
  today: string
  answers: Answers | null
  composition?: BodyComposition
  saving: boolean
  error: string
}>()
const emit = defineEmits<{ close: []; skip: []; save: [update: PlanUpdate]; forget: []; recalculate: [] }>()

const icons = { lose: TrendingDown, keep: Equal, gain: TrendingUp }
const activities = [
  { level: 0, name: 'Минимальная', icon: Armchair, hint: 'Работаю сидя, немного хожу и занимаюсь домашними делами' },
  { level: 1, name: 'Лёгкая', icon: Footprints, hint: 'Регулярно хожу пешком, иногда тренируюсь' },
  { level: 2, name: 'Активная', icon: Bike, hint: 'Большую часть дня на ногах или регулярно тренируюсь' },
  { level: 3, name: 'Очень высокая', icon: Activity, hint: 'Занимаюсь тяжёлым физическим трудом или интенсивно тренируюсь почти каждый день' },
] as const
const sexes = [{ key: 'f', label: 'Женский' }, { key: 'm', label: 'Мужской' }] as const
const fields = [
  { key: 'age', label: 'Возраст', unit: 'лет' },
  { key: 'height', label: 'Рост', unit: 'см' },
  { key: 'weight', label: 'Вес', unit: 'кг' },
] as const
const stages = {
  current: 'Калории и БЖУ', parameters: 'Параметры расчёта', intent: 'Какая у вас цель?',
  details: 'Параметры', activity: 'Обычная активность', result: 'Ваш план на день',
}
type Stage = keyof typeof stages
const saved = props.answers
const latest = props.plan.latest
const todayG = latest?.day === props.today ? latest.weightG : null
const maintain = props.entry === 'maintain'
const initial: Stage = props.first ? 'intent' : maintain ? 'details' : props.entry === 'parameters' ? 'parameters' : 'current'
const stage = ref<Stage>(props.entry === 'recalculate' ? (saved ? 'details' : 'intent') : initial)
const step = computed(() => ['intent', 'details', 'activity', 'result'].indexOf(stage.value) + 1)
const manual = ref(false)
const forget = ref(false)
const flow = ref<HTMLElement>()
const warning = ref<HTMLElement>()
const validation = ref('')
const remember = ref(!!saved)
const logWeight = ref(false)
const intent = ref<Intent>(maintain ? 'keep' : props.plan.settings.mode ?? saved?.intent ?? 'keep')
const choseMode = ref(maintain)
const sex = ref(saved?.sex)
const level = ref(saved?.level)
const form = reactive({
  age: saved?.age.toString() ?? '',
  height: saved?.height.toString().replace('.', ',') ?? '',
  weight: maintain && latest ? kg(latest.weightG) : saved ? kg(Math.round(saved.weight * 1000)) : '',
  target: props.plan.targetG === null ? '' : kg(props.plan.targetG),
})

const { draft, weightG: inputWeightG, stale, confirmWeight, measurement, error: compositionError } =
  useComposition(props.today, () => form.weight, props.composition, saved?.weight)
const savedMasses = saved && props.composition && compositionMasses(saved.weight, props.composition.fatPercent)
const rememberComposition = ref(!!props.composition && !stale.value)
const useMeasured = ref(!!props.composition && props.plan.settings.calorieSource === 'dri2023-fm-v1' && !stale.value)
watch([measurement, inputWeightG, () => draft.enabled], () => {
  useMeasured.value = false
  rememberComposition.value = false
  validation.value = ''
})
watch(remember, value => { if (!value) rememberComposition.value = false })

type Details = Omit<Answers, 'intent' | 'level'> & { targetG: number | null }
const details = ref<Details>()
const answers = computed<Answers | undefined>(() => {
  if (!details.value || level.value === undefined) return
  const { age, sex, height, weight } = details.value
  return { age, sex, height, weight, level: level.value, intent: intent.value }
})
const comparison = computed(() => answers.value && measurement.value && compareMaintenance(answers.value, measurement.value))
const source = computed<AutoSource>(() => useMeasured.value && measurement.value?.method !== 'estimate'
  && comparison.value?.byComposition != null ? 'dri2023-fm-v1' : 'dri2023-v1')
const options = computed(() => answers.value
  ? compareModes(answers.value, source.value === 'dri2023-fm-v1' ? measurement.value : undefined) : [])
const selected = computed(() => options.value.find(o => o.key === intent.value)?.result)
const estimate = computed(() => selected.value && 'goal' in selected.value ? selected.value : undefined)
const original: NutritionPlan = { goals: props.goals, settings: props.plan.settings }
const custom = ref<NutritionPlan>()
const result = computed<NutritionPlan | undefined>(() => {
  if (stage.value !== 'result') return
  if (custom.value && !isAutoSource(custom.value.settings.calorieSource)) return custom.value
  return estimate.value && previewPlan(custom.value ?? original, intent.value, estimate.value.goal, !!custom.value, source.value)
})
const isCustom = computed(() => !!result.value && !isAutoSource(result.value.settings.calorieSource))
const invalidGrams = computed(() => result.value && Object.values(result.value.goals.macroGoals)
  .some(g => g !== null && (g < 1 || g > 9999)))
const manualSettings = computed<PlanSettings>(() => {
  if (result.value) return result.value.settings
  const current = props.plan.settings
  if (!step.value || !choseMode.value || intent.value === current.mode) return current
  return { ...current, mode: intent.value, calorieSource: props.goals.goal === null ? null : 'manual' }
})
const intentLabel = computed(() => modes.find(c => c.key === intent.value)?.label)
const currentMode = modes.find(c => c.key === props.plan.settings.mode)?.name
const hasGoals = props.goals.goal !== null || Object.values(props.goals.macroGoals).some(v => v !== null)
const comparing = computed(() => !!result.value && hasGoals)
const years = new Intl.NumberFormat('ru-RU', { style: 'unit', unit: 'year', unitDisplay: 'long' })
const targetG = computed(() => details.value?.targetG ?? null)
const weightG = computed(() => Math.round((details.value?.weight ?? 0) * 1000))
const conflict = computed(() => targetConflict(intent.value, weightG.value, targetG.value))

function go(next: Stage) {
  stage.value = next
  validation.value = ''
  forget.value = false
  void nextTick(() => {
    flow.value?.focus({ preventScroll: true })
    if (flow.value) flow.value.scrollTop = 0
  })
}

function close() {
  if (props.saving) return
  if (props.first) emit('skip')
  else emit('close')
}
function recalculate() {
  if (props.plan.hasAnswers && props.entry === 'current') emit('recalculate')
  else go(saved ? 'details' : 'intent')
}
function back() {
  if (props.saving) return
  if (manual.value) manual.value = false
  else if (forget.value) forget.value = false
  else if (stage.value === 'result') go('activity')
  else if (stage.value === 'activity') go('details')
  else if (stage.value === 'details') go('intent')
  else if (stage.value === 'intent' && !props.first && !maintain) go(initial)
  else close()
}

defineExpose({ back })
function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  event.stopImmediatePropagation()
  back()
}
onMounted(() => {
  flow.value?.focus({ preventScroll: true })
  document.addEventListener('keydown', escape, true)
})
onUnmounted(() => document.removeEventListener('keydown', escape, true))

function invalid(message: string) {
  validation.value = message
  void nextTick(() => warning.value?.scrollIntoView({ block: 'center' }))
}

function validateDetails() {
  if (!sex.value) return invalid('Укажите пол для расчёта.')
  if (!/^\d{1,3}$/.test(form.age.trim()) || +form.age < 19 || +form.age > 105) {
    return invalid('Расчёт доступен с 19 до 105 лет. Можно указать цели вручную.')
  }
  const height = Number(form.height.replace(',', '.'))
  if (!/^\d{3}([.,]\d)?$/.test(form.height.trim()) || height < 120 || height > 230) {
    return invalid('Укажите рост от 120 до 230 см, например 168,5.')
  }
  const weight = parseWeight(form.weight)
  if (weight === null || weight < 35000 || weight > 250000) return invalid('Для расчёта нужен вес от 35 до 250 кг.')
  if (compositionError.value) return invalid(compositionError.value)
  const target = parseWeight(form.target)
  if (form.target.trim() && target === null) return invalid('Проверьте желаемый вес или оставьте поле пустым.')
  if (target !== null && target / 1000 / ((height / 100) ** 2) < 18.5) {
    return invalid('Такой желаемый вес слишком низкий для автоматического расчёта. Обсудите цель со специалистом.')
  }
  if (weightG.value !== weight) logWeight.value = false
  details.value = { sex: sex.value, age: +form.age, height, weight: weight / 1000, targetG: target }
  go('activity')
}

function calculate() {
  if (!answers.value) return invalid('Выберите обычный уровень активности.')
  // Если выбранный режим недоступен, объясняем это рядом с другими вариантами.
  if (!options.value.some(o => 'goal' in o.result)) return invalid('Для этих параметров лучше подобрать цели со специалистом и указать их вручную.')
  go('result')
}
function selectSource(value: AutoSource) {
  useMeasured.value = value === 'dri2023-fm-v1'
  select(intent.value)
}
function select(mode: Intent) {
  choseMode.value = true
  intent.value = mode
  if (custom.value) {
    // Повторный выбор расчётного варианта сбрасывает только ручную калорийность.
    custom.value.settings = { ...custom.value.settings, mode, calorieSource: source.value }
  }
}

function edit(goals: Goals, settings: PlanSettings) {
  if (props.saving) return
  if (!result.value) {
    emit('save', planUpdate({ goals, settings }, props.plan, props.today))
    return
  }
  custom.value = { goals, settings }
  manual.value = false
}
function apply() {
  if (props.saving || !result.value || !answers.value || invalidGrams.value) return
  emit('save', planUpdate(result.value, props.plan, props.today, {
    answers: answers.value, remember: remember.value, logWeight: logWeight.value, targetG: targetG.value,
    composition: measurement.value, rememberComposition: rememberComposition.value, hadComposition: !!props.composition,
  }))
}
</script>

<template>
  <div ref="flow" class="goals-flow" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="plan-heading"
    :inert="manual" :aria-hidden="manual || undefined">
    <div class="wrap">
      <div class="rail">
        <button v-if="step && (step > 1 || (!first && !maintain))" class="back" aria-label="Назад"
          :disabled="saving" @click="back"><ArrowLeft :size="22" /></button>
        <span v-else class="tag">{{ first ? 'Дневные цели' : 'Профиль' }}</span>
        <template v-if="step">
          <span class="meter" aria-hidden="true"><i v-for="i in 4" :key="i" :class="{ done: step >= i }"></i></span>
          <small class="progress-label">Шаг {{ step }} из 4</small>
        </template>
        <button class="plain" :disabled="saving" @click="close">{{ first ? 'Пропустить' : 'Закрыть' }}</button>
      </div>
      <GoalArt v-if="stage === 'intent'" class="hero" />
      <h1 id="plan-heading">{{ comparing ? 'Что изменится' : stages[stage] }}</h1>

      <section v-if="stage === 'intent'">
        <p class="lead">Выберите режим питания. Его можно поменять в любой момент, сохранив цель по весу.</p>
        <div class="targets">
          <button v-for="c in modes" :key="c.key" :aria-pressed="intent === c.key" @click="select(c.key)">
            <span class="badge" :style="{ '--tone': c.tone }"><component :is="icons[c.key]" :size="22" /></span>
            <b>{{ c.label }}</b>
            <span class="mark"><Check v-if="intent === c.key" :size="14" :stroke-width="3" /></span>
          </button>
        </div>
      </section>

      <form v-else-if="stage === 'details'" id="goal-details" novalidate @submit.prevent="validateDetails" @input="validation = ''">
        <button class="change-line" type="button" @click="go('intent')">{{ intentLabel }} <ChevronRight :size="17" /></button>
        <div class="titleline"><h2>Данные для расчёта</h2><span>19+</span></div>
        <div class="paper basics">
          <div class="sex" role="group" aria-label="Пол для расчёта">
            <button v-for="item in sexes" :key="item.key" type="button" :aria-pressed="sex === item.key"
              @click="sex = item.key; validation = ''">{{ item.label }}</button>
          </div>
          <div class="numbers">
            <label v-for="field in fields" :key="field.key">
              {{ field.label }}
              <span>
                <input v-model="form[field.key]" :aria-label="field.label" :inputmode="field.key === 'age' ? 'numeric' : 'decimal'"
                  autocomplete="off" type="text" placeholder="—" />
                {{ field.unit }}
              </span>
            </label>
          </div>
          <div v-if="latest" class="recent">
            <small>{{ shortDate(latest.day, today) }} · {{ kg(latest.weightG) }} кг</small>
            <button type="button" class="plain" @click="form.weight = kg(latest.weightG); validation = ''">
              Взять последний вес
            </button>
          </div>
          <label class="target-field">
            Желаемый вес
            <span><input v-model="form.target" aria-label="Желаемый вес" type="text" inputmode="decimal"
              placeholder="По желанию" autocomplete="off" />кг</span>
          </label>
          <small class="note">Цель на графике веса. Указывать срок не нужно.</small>
          <small v-if="saved" class="note">Проверьте возраст и другие данные перед расчётом.</small>
        </div>
        <CompositionFields :draft="draft" :weight-g="inputWeightG" :today="today" :stale="stale"
          @toggle="draft.enabled = !draft.enabled; validation = ''" @confirm="confirmWeight" />
        <p class="note">При беременности, грудном вскармливании или лечебном питании обсудите цели со специалистом и введите их вручную.</p>
      </form>

      <section v-else-if="stage === 'activity'">
        <p class="lead">Как проходит ваша обычная неделя? Учитывайте работу, прогулки и регулярные тренировки.</p>
        <div class="paper activity-choices">
          <button v-for="a in activities" :key="a.level" type="button" :aria-label="a.name" :aria-pressed="level === a.level"
            @click="level = a.level; validation = ''">
            <component :is="a.icon" :size="21" />
            <span><b>{{ a.name }}</b><small>{{ a.hint }}</small></span>
            <span class="mark"><Check v-if="level === a.level" :size="14" :stroke-width="3" /></span>
          </button>
        </div>
        <p class="note">Привычная активность войдёт в дневную норму. Шаги в дневнике не прибавят калории повторно.</p>
      </section>

      <section v-else-if="stage === 'result' && answers" :inert="saving">
        <CompositionComparison v-if="comparison && measurement" :comparison="comparison" :composition="measurement"
          :selected="isCustom ? null : source" @select="selectSource" />
        <PlanChoices :options="options" :selected="result && !isCustom ? intent : null" @select="select" />
        <p v-if="!result" role="alert" class="warn">Выберите доступный режим или укажите калории вручную.</p>
        <template v-else>
          <p v-if="isCustom" class="lead">{{ result.goals.goal === null ? 'Без цели по калориям' : 'Своя норма' }} · {{ intentLabel?.toLowerCase() }}</p>
          <GoalSummary :goals="result.goals" :previous="hasGoals ? goals : undefined" />
          <p v-if="invalidGrams" class="warn" role="alert">При этой калорийности одна из долей даёт меньше 1 г. Измените доли БЖУ.</p>
          <p v-if="estimate && !isCustom" class="calculation">
            Поддержание ≈ {{ quantity(estimate.maintenance) }} ккал
            <span v-if="estimate.shift"> · {{ estimate.shift > 0 ? '+' : '−' }}{{ quantity(Math.abs(estimate.shift)) }} ккал</span>
          </p>
          <p v-if="result.settings.ratios" class="note">
            Доли БЖУ · {{ [result.settings.ratios.protein, result.settings.ratios.fat, result.settings.ratios.carbs]
              .map(v => (v / 10).toLocaleString('ru-RU') + '%').join(' / ') }}
          </p>
          <p v-else class="note">Цели в граммах сохраняются при смене калорийности.</p>
          <button class="edit-plan plain" @click="manual = true"><PencilLine :size="16" />Изменить калории и БЖУ</button>
          <div class="paper breakdown">
            <button @click="go('details')">
              <span>Параметры</span><b>{{ years.format(answers.age) }} · {{ form.height }} см · {{ kg(weightG) }} кг</b>
              <ChevronRight :size="16" />
            </button>
            <button @click="go('activity')">
              <span>Активность</span><b>{{ activities[answers.level].name }}</b><ChevronRight :size="16" />
            </button>
            <button @click="go('details')">
              <span>Желаемый вес</span><b>{{ targetG ? kg(targetG) + ' кг' : plan.targetG ? 'Убрать цель' : 'Не задан' }}</b><ChevronRight :size="16" />
            </button>
          </div>
          <p v-if="conflict" class="note">Желаемый вес и режим питания сейчас имеют разные направления. Можно сохранить их независимо или исправить вес.</p>
          <p v-else-if="targetG && intent === 'keep'" class="note">Желаемый вес останется на графике во время поддержания.</p>
          <details>
            <summary>Как посчитали?</summary>
            <p>Оценка поддержания по формулам DRI учитывает пол, возраст, рост, текущий вес и активность. Индивидуальный расход может отличаться.
              <a href="https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/equations-estimate-energy-requirement.html"
                target="_blank" rel="noopener noreferrer">Формулы Health Canada</a>
            </p>
            <p v-if="measurement">Второй способ отдельно учитывает массу жира и безжировую массу. Оба расчёта включают обычную активность за сутки.
              <a href="https://nap.nationalacademies.org/resource/26818/supplemental-appendixes/Appendix-Q-Multiple-Imputation-GLM-Results.pdf"
                target="_blank" rel="noopener noreferrer">Таблицы DRI, приложение Q (PDF)</a>
            </p>
            <p v-if="isCustom">Чтобы вернуться к расчёту, выберите режим выше.</p>
            <p v-else>Для снижения и набора дневник предлагает поправку около 10%, до 300 ккал. Фактический дефицит и темп изменения веса могут отличаться.</p>
          </details>
          <label class="remember">
            <input v-model="remember" type="checkbox" aria-label="Запомнить параметры" />
            <span>Запомнить параметры
              <small v-if="saved && !remember" class="warn">При сохранении удалим анкету с сервера.</small>
              <small v-else-if="measurement && measurement.method !== 'estimate'">Сохраним анкету на сервере. Для сохранения замера нужна отдельная отметка.</small>
              <small v-else>Сохраним ответы на сервере для следующего пересчёта только с вашего согласия.</small>
            </span>
          </label>
          <label v-if="remember && measurement && measurement.method !== 'estimate'" class="remember">
            <input v-model="rememberComposition" type="checkbox" aria-label="Запомнить замер" />
            <span>Запомнить замер
              <small>{{ measurement.fatPercent.toLocaleString('ru-RU') }}% жира · {{ methods[measurement.method] }} · {{ shortDate(measurement.day, today) }}</small>
            </span>
          </label>
          <p v-if="remember && composition && !rememberComposition" class="warn">При сохранении удалим прежний замер состава тела.</p>
          <label v-if="weightG !== todayG" class="remember">
            <input v-model="logWeight" type="checkbox" aria-label="Записать вес за сегодня" />
            <span>Записать вес за сегодня
              <small v-if="todayG">Заменить {{ kg(todayG) }} кг на {{ kg(weightG) }} кг в измерениях.</small>
              <small v-else>Добавить {{ kg(weightG) }} кг на график веса.</small>
            </span>
          </label>
        </template>
      </section>

      <section v-else-if="stage === 'current'">
        <p v-if="currentMode || plan.settings.calorieSource" class="lead">
          {{ [currentMode, plan.settings.calorieSource === 'manual' ? 'Своя норма' :
            plan.settings.calorieSource === 'dri2023-fm-v1' ? 'По составу тела' :
              plan.settings.calorieSource ? 'По расчёту' : ''].filter(Boolean).join(' · ') }}
        </p>
        <GoalSummary v-if="hasGoals || goals.fiberGoal !== null || goals.stepsGoal !== null" :goals="goals" />
        <p v-else class="lead">Цели ещё не заданы. Рассчитайте их по своим параметрам или заполните вручную.</p>
        <p v-if="goals.goal !== null" class="note">{{ plan.settings.ratios ? 'БЖУ заданы в процентах. При смене калорий пересчитаем граммы.' :
          'Цели по БЖУ можно настроить в граммах или процентах.' }}</p>
        <p class="note">Изменения вступят в силу с сегодняшнего дня. Записи за прошлые дни сохранятся.</p>
      </section>

      <section v-else-if="stage === 'parameters'">
        <p v-if="!saved" class="lead">Ответы не сохранены. Вы можете рассчитать норму без сохранения анкеты.</p>
        <div v-if="saved" class="paper saved">
          <strong>Сохранённые параметры</strong>
          <small>{{ saved.sex === 'm' ? 'Мужской' : 'Женский' }} · {{ years.format(saved.age) }} ·
            {{ saved.height.toLocaleString('ru-RU') }} см · {{ kg(Math.round(saved.weight * 1000)) }} кг</small>
          <small>Активность · {{ activities[saved.level].name.toLowerCase() }}</small>
          <template v-if="composition && savedMasses">
            <small>{{ composition.fatPercent.toLocaleString('ru-RU') }}% жира · {{ methods[composition.method] }} · {{ shortDate(composition.day, today) }}</small>
            <small>Жировая масса · {{ massKg(savedMasses.fatKg) }} кг<br />Безжировая масса · {{ massKg(savedMasses.leanKg) }} кг</small>
          </template>
          <button v-if="!forget" class="remove" :disabled="saving" @click="forget = true">Удалить анкету</button>
          <template v-else>
            <p class="note">Удалим ответы для пересчёта{{ composition ? ' и замер состава тела' : '' }}. Дневные цели и измерения веса сохранятся.</p>
            <button class="remove" :disabled="saving" @click="emit('forget')">Подтвердить удаление</button>
            <button class="plain" :disabled="saving" @click="forget = false">Отмена</button>
          </template>
        </div>
        <div v-if="latest" class="paper saved">
          <strong>Последний вес · {{ kg(latest.weightG) }} кг</strong>
          <small>Измерение за {{ shortDate(latest.day, today) }} можно выбрать при пересчёте.</small>
        </div>
      </section>

      <p v-if="validation" ref="warning" class="warn" role="alert">{{ validation }}</p>
      <footer :class="{ pinned: !step || step === 1 }">
        <p v-if="error && !manual" role="alert" class="warn">{{ error }}</p>
        <button v-if="!step" class="cta" :disabled="saving || forget" @click="recalculate">
          <Calculator :size="19" /> {{ stage === 'current' ? 'Пересчитать' : saved ? 'Изменить параметры' : 'Рассчитать норму' }}
        </button>
        <button v-else-if="stage === 'intent'" class="cta" :disabled="saving" @click="go('details')">
          Далее <ArrowRight :size="18" />
        </button>
        <button v-else-if="stage === 'details'" class="cta" :disabled="saving" form="goal-details" type="submit">
          Далее <ArrowRight :size="18" />
        </button>
        <button v-else-if="stage === 'activity'" class="cta" :disabled="saving" @click="calculate">
          Рассчитать <ArrowRight :size="18" />
        </button>
        <button v-else-if="result" class="cta" :disabled="saving || invalidGrams" @click="apply">
          Применить с сегодняшнего дня
        </button>
        <button v-if="!result && stage !== 'parameters'" class="plain" :disabled="saving" @click="manual = true">
          <PencilLine :size="16" />{{ stage === 'current' ? 'Изменить вручную' : 'Ввести вручную' }}
        </button>
      </footer>
    </div>
  </div>
  <GoalsSheet v-model="manual" :goals="result?.goals ?? goals" :original="goals" :settings="manualSettings"
    :preview="!!result" :error="error" :saving="saving" @save="edit" />
</template>

<style scoped>
.goals-flow {
  position: fixed; inset: 0; z-index: 90; overflow: auto; overscroll-behavior: contain;
  scroll-padding-bottom: calc(120px + var(--bottom));
  width: 100%; height: 100dvh; color: var(--ink); background: var(--page); outline: none;
}
:global(body:has(.goals-flow)) { overflow: hidden; }
.wrap {
  display: flex; flex-direction: column; min-height: min(100dvh, 790px);
  width: min(100%, 462px); margin: auto;
  padding: calc(12px + var(--top)) max(var(--pad), env(safe-area-inset-right)) 0 max(var(--pad), env(safe-area-inset-left));
}
.rail, .titleline, .numbers, .sex, .target-field, .recent, button, .mark, .badge, .meter, .remember {
  display: flex; align-items: center;
}
button { justify-content: center; gap: 7px; line-height: 1.3; }
.rail { justify-content: space-between; margin-bottom: 13px; gap: 14px; min-height: 40px; }
.back { border-radius: 50%; height: 38px; width: 38px; background: var(--surface); }
.tag, .plain, .change-line, summary { color: var(--accent); font-weight: 770; font-size: 14px; }
.rail .plain { font-size: 13px; color: var(--subtle); padding: 10px 0; }
.progress-label { white-space: nowrap; margin: 0; }
.meter { flex: 1; gap: 4px; max-width: 145px; margin: auto; }
.meter i { height: 5px; border-radius: 6px; flex: 1; background: var(--hairline); }
.meter .done { background: var(--primary); }
.hero { display: block; margin: 10px auto 23px; width: 100%; height: clamp(115px, 20dvh, 164px); }
h1 { margin: 0 0 7px; line-height: 1.18; }
.lead { line-height: 1.5; color: var(--subtle); margin-bottom: 18px; }
.targets { display: grid; gap: 11px; margin: 20px auto; }
.targets button, .activity-choices button { justify-content: start; padding: 14px 16px; gap: 12px; text-align: left; width: 100%; }
.targets button { border-radius: 20px; background: var(--surface); box-shadow: var(--card-shadow); border: 2px solid transparent; }
.targets [aria-pressed=true] { background: color-mix(in srgb, var(--surface) 44%, var(--tint)); border-color: var(--primary); }
.badge, .mark { flex: none; justify-content: center; }
.badge { width: 39px; height: 39px; border-radius: 14px; background: color-mix(in srgb, var(--tone) 14%, var(--surface)); color: var(--tone); }
.mark { margin-left: auto; width: 20px; height: 20px; border: 1.5px solid color-mix(in srgb, var(--muted) 48%, transparent); border-radius: 50%; }
[aria-pressed=true] .mark { color: white; background: var(--primary); border-color: var(--primary); }
.titleline { margin: 18px 0 9px; justify-content: space-between; }
.titleline span { font-size: 12px; font-weight: 800; color: var(--accent); }
h2 { font-size: 17px; }
.basics, .saved { padding: 14px; }
.sex { background: var(--page); padding: 4px; border-radius: 14px; }
.sex button { width: 50%; border-radius: 11px; font-size: 14px; font-weight: 700; color: var(--subtle); height: 36px; }
.sex button[aria-pressed=true] { background: var(--surface); color: var(--accent); box-shadow: 0 2px 6px #30294012; }
.numbers { display: grid; grid-template-columns: .88fr 1.08fr 1.14fr; margin-top: 13px; gap: 9px; }
.numbers label, .target-field { min-width: 0; font-size: 13px; font-weight: 720; }
.basics label span {
  display: flex; align-items: center; background: var(--page); border-radius: 12px;
  padding: 10px; color: var(--muted); font-size: 12px; gap: 4px;
}
.numbers label span { margin-top: 5px; }
.basics label span:focus-within { outline: 2px solid var(--primary); }
.target-field { justify-content: space-between; gap: 10px; margin-top: 10px; }
.target-field span { width: 52%; }
.recent { flex-wrap: wrap; justify-content: space-between; gap: 3px 9px; margin-top: 10px; }
.recent .plain, .remove { min-height: 34px; font-size: 13px; }
input[type=text] { width: 100%; min-width: 0; font-size: 16px; line-height: 1.4; font-weight: 780; outline: none; color: var(--ink); }
input::placeholder { font-size: 13px; font-weight: 620; }
.activity-choices button { padding: 16px 14px; min-height: 59px; font-size: 14px; }
.activity-choices button + button, .breakdown button + button { border-top: 1px solid var(--hairline); }
.activity-choices button[aria-pressed=true] { background: color-mix(in srgb, var(--tint) 62%, var(--surface)); }
.activity-choices button > svg { color: var(--accent); }
.activity-choices small, .note, .warn, details p, .remember small { font-size: 13px; line-height: 1.5; color: var(--subtle); }
.note, .warn { margin: 12px 2px 0; text-align: left; }
.warn, .remove { color: var(--danger); font-weight: 700; }
.calculation { font-size: 14px; color: var(--subtle); }
.edit-plan { min-height: 42px; margin: 4px auto; }
.saved { margin-top: 12px; }
.saved small { margin-top: 6px; }
.saved button { margin-top: 8px; }
.breakdown { margin-top: 16px; }
.breakdown button { width: 100%; justify-content: start; padding: 16px 14px; font-size: 13px; }
.breakdown button span { color: var(--subtle); }
.breakdown b { margin-left: auto; text-align: right; }
.breakdown svg { color: var(--muted); }
details { margin: 15px 2px; }
summary { cursor: pointer; font-size: 13px; }
details a { color: var(--accent); text-decoration: underline; }
details p { margin: 8px 0; }
.remember { font-size: 14px; gap: 10px; font-weight: 690; padding: 10px 0; cursor: pointer; }
.remember input { flex: none; width: 19px; height: 19px; accent-color: var(--primary); }
.remember small.warn { color: var(--danger); margin: 2px 0 0; }
footer { margin-top: auto; padding: 14px 0 calc(var(--bottom) + 4px); }
footer.pinned { position: sticky; bottom: 0; background: var(--page); box-shadow: 0 -7px 12px var(--page); }
footer button { width: 100%; min-height: 44px; }
footer .plain { margin-top: 4px; }
footer .warn { margin: 0 0 12px; }
.cta { border-radius: 28px; min-height: 52px; color: white; background: var(--primary); font-size: 16px; font-weight: 750; }
@media (max-width: 365px) {
  .rail { gap: 9px; }
  .progress-label { font-size: 11px; }
  .tag { white-space: nowrap; font-size: 12px; }
  .rail .plain { font-size: 12px; }
  .numbers { gap: 5px; }
  .numbers label span { padding: 9px 6px; }
  .targets button { padding: 12px; gap: 9px; font-size: 14px; }
  .breakdown button, .remember { font-size: 13px; }
  .activity-choices button { padding: 10px 12px; gap: 10px; }
}
@media (max-height: 735px) {
  .hero { margin: 2px auto 12px; height: 94px; }
  .targets { gap: 8px; margin: 15px 0 8px; }
  .rail { margin-bottom: 10px; }
  .targets button { padding: 10px 12px; }
}
</style>
