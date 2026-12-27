<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue'
import {
  Activity, Armchair, ArrowLeft, ArrowRight, Bike, Calculator, Check, ChevronRight,
  Equal, Footprints, PencilLine, TrendingDown, TrendingUp,
} from '@lucide/vue'
import type { Goals, Plan, PlanUpdate } from '../api'
import { quantity } from '../diary'
import { estimate, type Answers } from '../planning'
import { kg, parseWeight, shortDate } from '../weights'
import GoalArt from './GoalArt.vue'
import GoalSummary from './GoalSummary.vue'
import GoalsSheet from './GoalsSheet.vue'

const props = defineProps<{
  first: boolean
  goals: Goals
  plan: Plan
  today: string
  answers: Answers | null
  saving: boolean
  error: string
}>()
const emit = defineEmits<{ close: []; skip: []; save: [update: PlanUpdate]; forget: [] }>()

const choices = [
  { key: 'lose', icon: TrendingDown, label: 'Снизить вес', tone: 'var(--fiber)' },
  { key: 'keep', icon: Equal, label: 'Поддерживать вес', tone: 'var(--carbs)' },
  { key: 'gain', icon: TrendingUp, label: 'Набрать вес', tone: 'var(--fat)' },
] as const
const activities = [
  { level: 0, name: 'Минимальная', icon: Armchair, hint: 'В основном сижу, обычные дела по дому' },
  { level: 1, name: 'Лёгкая', icon: Footprints, hint: 'Много хожу пешком в течение дня' },
  { level: 2, name: 'Активная', icon: Bike, hint: 'Много двигаюсь и регулярно тренируюсь' },
  { level: 3, name: 'Очень высокая', icon: Activity, hint: 'Тяжёлый физический труд или интенсивный спорт' },
] as const
const sexes = [{ key: 'f', label: 'Женский' }, { key: 'm', label: 'Мужской' }] as const
const fields = [
  { key: 'age', label: 'Возраст', unit: 'лет' },
  { key: 'height', label: 'Рост', unit: 'см' },
  { key: 'weight', label: 'Вес', unit: 'кг' },
] as const
const stages = { current: 'Дневные цели', intent: 'Какая у вас цель?', details: 'Параметры', result: 'Ваш план на день' }
type Stage = keyof typeof stages

const stage = ref<Stage>(props.first ? 'intent' : 'current')
const step = computed(() => stage.value === 'intent' ? 1 : stage.value === 'details' ? 2 : 3)
const manual = ref(false)
const forget = ref(false)
const flow = ref<HTMLElement>()
const warning = ref<HTMLElement>()
const validation = ref('')
const saved = props.answers
const latest = props.plan.latest
const todayG = latest?.day === props.today ? latest.weightG : null
const remember = ref(!!saved)
const logWeight = ref(false)
const intent = ref<Answers['intent']>(saved?.intent ?? 'keep')
const sex = ref(saved?.sex)
const level = ref(saved?.level)
const form = reactive({
  age: saved?.age.toString() ?? '',
  height: saved?.height.toString().replace('.', ',') ?? '',
  weight: saved ? kg(Math.round(saved.weight * 1000)) : '',
  target: props.plan.targetG === null ? '' : kg(props.plan.targetG),
})

type Preview = {
  answers: Answers
  goals: Goals
  maintenance: number
  shift: number
  weightG: number
  targetG?: number | null
}
const preview = ref<Preview>()
const result = computed(() => stage.value === 'result' ? preview.value : undefined)
const intentLabel = computed(() => choices.find(c => c.key === intent.value)?.label)
const hasGoals = props.goals.goal !== null || Object.values(props.goals.macroGoals).some(v => v !== null)
const comparing = computed(() => !!result.value && hasGoals)
const changed = computed(() => {
  const next = result.value?.goals
  if (!next) return false
  return next.goal !== props.goals.goal ||
    (['protein', 'fat', 'carbs'] as const).some(k => next.macroGoals[k] !== props.goals.macroGoals[k])
})

const years = new Intl.NumberFormat('ru-RU', { style: 'unit', unit: 'year', unitDisplay: 'long' })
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
function back() {
  if (props.saving) return
  if (manual.value) manual.value = false
  else if (forget.value) forget.value = false
  else if (stage.value === 'result') go('details')
  else if (stage.value === 'details') go('intent')
  else if (stage.value === 'intent' && !props.first) go('current')
  else close()
}

defineExpose({ back })
function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  // Вложенная форма использует Sheet со своим обработчиком Escape.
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

function calculate() {
  if (!sex.value) return invalid('Укажите пол для расчёта.')
  if (!/^\d{1,3}$/.test(form.age.trim()) || +form.age < 19 || +form.age > 105) {
    return invalid('Расчёт доступен с 19 до 105 лет. Можно указать цели вручную.')
  }
  if (!/^\d{3}([.,]\d)?$/.test(form.height.trim())) return invalid('Укажите рост в сантиметрах, например 168,5.')
  const weightG = parseWeight(form.weight)
  if (weightG === null) return invalid('Укажите вес в килограммах, например 75,5.')
  if (level.value === undefined) return invalid('Выберите обычный уровень активности.')
  const answers: Answers = {
    sex: sex.value, level: level.value, intent: intent.value,
    age: +form.age, height: Number(form.height.replace(',', '.')), weight: weightG / 1000,
  }
  const estimateResult = estimate(answers)
  if ('error' in estimateResult) return invalid(estimateResult.error)
  let targetG: number | null | undefined
  if (intent.value !== 'keep') {
    targetG = parseWeight(form.target)
    if (form.target.trim() && targetG === null) return invalid('Проверьте желаемый вес или оставьте поле пустым.')
    if (targetG !== null) {
      if (intent.value === 'lose' && targetG >= weightG) return invalid('Для снижения укажите вес меньше текущего.')
      if (intent.value === 'gain' && targetG <= weightG) return invalid('Для набора укажите вес больше текущего.')
      if (targetG / 1000 / ((answers.height / 100) ** 2) < 18.5) {
        return invalid('Такой желаемый вес слишком низкий для автоматического расчёта. Обсудите цель со специалистом.')
      }
    }
  }
  const { goal, macroGoals, maintenance, shift } = estimateResult
  const goals = { goal, macroGoals, fiberGoal: props.goals.fiberGoal, stepsGoal: props.goals.stepsGoal }
  if (preview.value?.weightG !== weightG) logWeight.value = false
  preview.value = { answers, goals, maintenance, shift, weightG, targetG }
  go('result')
}

function save(goals: Goals) {
  if (props.saving) return
  const update: PlanUpdate = { ...goals, revision: props.plan.revision, effectiveDay: props.today }
  const next = result.value
  const cleared = goals.goal === null && Object.values(goals.macroGoals).every(v => v === null) &&
    goals.stepsGoal === null && goals.fiberGoal === null
  if (next && !cleared) {
    if (remember.value) update.answers = next.answers
    else if (saved) update.answers = null
    if (logWeight.value && next.weightG !== todayG) update.initialWeightG = next.weightG
    if (next.targetG !== undefined && next.targetG !== props.plan.targetG) update.targetG = next.targetG
  }
  emit('save', update)
}
</script>

<template>
  <div ref="flow" class="goals-flow" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="plan-heading"
    :inert="manual" :aria-hidden="manual || undefined">
    <div class="wrap">
      <div class="rail">
        <button v-if="stage !== 'current' && (!first || step > 1)" class="back" aria-label="Назад"
          :disabled="saving" @click="back"><ArrowLeft :size="22" /></button>
        <span v-else class="tag">{{ first ? 'Дневные цели' : 'Профиль' }}</span>
        <template v-if="stage !== 'current'">
          <span class="meter" aria-hidden="true"><i v-for="i in 3" :key="i" :class="{ done: step >= i }"></i></span>
          <small class="progress-label">Шаг {{ step }} из 3</small>
        </template>
        <button class="plain" :disabled="saving" @click="close">{{ first ? 'Пропустить' : 'Закрыть' }}</button>
      </div>
      <GoalArt v-if="stage === 'intent'" class="hero" />
      <h1 id="plan-heading">{{ comparing ? 'Что изменится' : stages[stage] }}</h1>

      <section v-if="stage === 'intent'">
        <p class="lead">Оценим, сколько калорий, белков, жиров и углеводов нужно на день.</p>
        <div class="targets">
          <button v-for="c in choices" :key="c.key" :aria-pressed="intent === c.key" @click="intent = c.key">
            <span class="badge" :style="{ '--tone': c.tone }"><component :is="c.icon" :size="22" /></span>
            <b>{{ c.label }}</b>
            <span class="mark"><Check v-if="intent === c.key" :size="14" :stroke-width="3" /></span>
          </button>
        </div>
      </section>

      <form v-else-if="stage === 'details'" id="goal-details" @submit.prevent="calculate" @input="validation = ''">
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
          <label v-if="intent !== 'keep'" class="target-field">
            Желаемый вес
            <span><input v-model="form.target" aria-label="Желаемый вес" type="text" inputmode="decimal"
              placeholder="По желанию" autocomplete="off" />кг</span>
          </label>
          <small v-if="saved" class="note">Проверьте возраст и другие данные перед расчётом.</small>
        </div>
        <div class="titleline"><h2>Обычная активность</h2></div>
        <div class="paper activity-choices">
          <button v-for="a in activities" :key="a.level" type="button" :aria-label="a.name" :aria-pressed="level === a.level"
            @click="level = a.level; validation = ''">
            <component :is="a.icon" :size="21" />
            <span><b>{{ a.name }}</b><small>{{ a.hint }}</small></span>
            <span class="mark"><Check v-if="level === a.level" :size="14" :stroke-width="3" /></span>
          </button>
        </div>
        <p class="note">При беременности, грудном вскармливании или лечебном питании обсудите цели со специалистом и введите их вручную.</p>
        <p v-if="validation" ref="warning" class="warn" role="alert">{{ validation }}</p>
      </form>

      <section v-else-if="result" :inert="saving">
        <p class="lead">{{ intentLabel }}</p>
        <GoalSummary :goals="result.goals" :previous="hasGoals ? goals : undefined" />
        <p v-if="comparing" class="note">
          {{ changed ? 'Новые калории и БЖУ заменят текущие значения, в том числе заданные вручную. Шаги и клетчатка сохранятся.'
            : 'Расчёт совпадает с текущими целями.' }}
        </p>
        <div class="paper breakdown">
          <button @click="go('intent')"><span>Цель</span><b>{{ intentLabel }}</b><ChevronRight :size="16" /></button>
          <button @click="go('details')">
            <span>Параметры</span><b>{{ years.format(result.answers.age) }} · {{ form.height }} см · {{ kg(result.weightG) }} кг</b>
            <ChevronRight :size="16" />
          </button>
          <button @click="go('details')">
            <span>Активность</span><b>{{ activities[result.answers.level].name }}</b><ChevronRight :size="16" />
          </button>
          <button v-if="result.targetG || (result.targetG === null && plan.targetG)" @click="go('details')">
            <span>Желаемый вес</span><b>{{ result.targetG ? kg(result.targetG) + ' кг' : 'Убрать цель' }}</b><ChevronRight :size="16" />
          </button>
        </div>
        <details>
          <summary>Как получились эти цифры?</summary>
          <p>Для поддержания веса получается примерно {{ quantity(result.maintenance) }} ккал.
            Расчёт по формулам DRI учитывает пол, возраст, рост, вес и активность. Индивидуальная потребность может отличаться.
            <a href="https://www.canada.ca/en/health-canada/services/food-nutrition/healthy-eating/dietary-reference-intakes/tables/equations-estimate-energy-requirement.html"
              target="_blank" rel="noopener noreferrer">Формулы Health Canada</a>
          </p>
          <p v-if="result.shift">Для {{ result.shift > 0 ? 'набора веса добавили' : 'снижения веса вычли' }}
            {{ quantity(Math.abs(result.shift)) }} ккал. Дневник предлагает поправку около 10%, до 300 ккал.</p>
          <p>По умолчанию белки дают 20% энергии, жиры 30%, углеводы 50%. Любую цель можно изменить вручную.</p>
        </details>
        <label class="remember">
          <input v-model="remember" type="checkbox" aria-label="Запомнить параметры" />
          <span>Запомнить параметры
            <small v-if="saved && !remember" class="warn">При сохранении удалим анкету с сервера.</small>
            <small v-else>Сохраним ответы на сервере для следующего пересчёта только с вашего согласия.</small>
          </span>
        </label>
        <label v-if="result.weightG !== todayG" class="remember">
          <input v-model="logWeight" type="checkbox" aria-label="Записать вес за сегодня" />
          <span>Записать вес за сегодня
            <small v-if="todayG">Заменить {{ kg(todayG) }} кг на {{ kg(result.weightG) }} кг в измерениях.</small>
            <small v-else>Добавить {{ kg(result.weightG) }} кг на график веса.</small>
          </span>
        </label>
      </section>

      <section v-else>
        <GoalSummary v-if="hasGoals || goals.fiberGoal !== null || goals.stepsGoal !== null" :goals="goals" />
        <p v-else class="lead">Цели ещё не заданы. Рассчитайте их по своим параметрам или заполните вручную.</p>
        <div v-if="saved" class="paper saved">
          <strong>Сохранённые параметры</strong>
          <small>{{ saved.sex === 'm' ? 'Мужской' : 'Женский' }} · {{ years.format(saved.age) }} ·
            {{ saved.height.toLocaleString('ru-RU') }} см · {{ kg(Math.round(saved.weight * 1000)) }} кг</small>
          <small>Активность · {{ activities[saved.level].name.toLowerCase() }}</small>
          <button v-if="!forget" class="remove" :disabled="saving" @click="forget = true">Удалить анкету</button>
          <template v-else>
            <p class="note">Удалим ответы для пересчёта. Дневные цели и измерения веса сохранятся.</p>
            <button class="remove" :disabled="saving" @click="emit('forget')">Подтвердить удаление</button>
            <button class="plain" :disabled="saving" @click="forget = false">Отмена</button>
          </template>
        </div>
        <div v-if="latest" class="paper saved">
          <strong>Последний вес · {{ kg(latest.weightG) }} кг</strong>
          <small>Измерение за {{ shortDate(latest.day, today) }} можно выбрать при пересчёте.</small>
        </div>
        <p class="note">Изменения вступят в силу после сохранения с сегодняшнего дня.</p>
      </section>

      <footer :class="{ pinned: stage === 'intent' || stage === 'current' }">
        <p v-if="error && !manual" role="alert" class="warn">{{ error }}</p>
        <button v-if="stage === 'current'" class="cta" :disabled="saving" @click="go(saved ? 'details' : 'intent')">
          <Calculator :size="19" /> Пересчитать
        </button>
        <button v-else-if="stage === 'intent'" class="cta" :disabled="saving" @click="go('details')">
          Далее <ArrowRight :size="18" />
        </button>
        <button v-else-if="stage === 'details'" class="cta" :disabled="saving" form="goal-details" type="submit">
          Рассчитать <ArrowRight :size="18" />
        </button>
        <button v-else-if="result" class="cta" :disabled="saving" @click="save(result.goals)">
          {{ hasGoals ? 'Сохранить изменения' : 'Сохранить цели' }}
        </button>
        <button class="plain" :disabled="saving" @click="manual = true">
          <PencilLine :size="16" />{{ stage === 'current' || result ? 'Изменить вручную' : 'Ввести вручную' }}
        </button>
      </footer>
    </div>
  </div>
  <GoalsSheet v-model="manual" :goals="result?.goals ?? goals" :original="goals" :error="error" :saving="saving" @save="save" />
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
.activity-choices button { padding: 11px 14px; min-height: 59px; font-size: 14px; }
.activity-choices button + button, .breakdown button + button { border-top: 1px solid var(--hairline); }
.activity-choices button[aria-pressed=true] { background: color-mix(in srgb, var(--tint) 62%, var(--surface)); }
.activity-choices button > svg { color: var(--accent); }
.activity-choices small, .note, .warn, details p, .remember small { font-size: 13px; line-height: 1.5; color: var(--subtle); }
.note, .warn { margin: 12px 2px 0; text-align: left; }
.warn, .remove { color: var(--danger); font-weight: 700; }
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
  .progress-label { display: none; }
  .tag { white-space: nowrap; }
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
