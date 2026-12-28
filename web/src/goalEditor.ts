import type { Goals, MacroGoals } from './api'
import { quantity } from './diary'
import { metrics } from './metrics'
import { defaultRatios, isRatios, macroEnergy, macrosFromRatios, type MacroRatios, type PlanSettings } from './planning'

export const macroKeys = ['protein', 'fat', 'carbs'] as const
type MacroKey = keyof MacroRatios
export type GoalField = typeof metrics[number]['key']
type MacroText = Record<MacroKey, string>

export function isMacro(key: GoalField): key is MacroKey {
  return key === 'protein' || key === 'fat' || key === 'carbs'
}

const percent = (tenths: number) => String(tenths / 10).replace('.', ',')
const text = (value: number | null) => value?.toString() ?? ''

export function ratioFields(ratios: MacroRatios) {
  return { protein: percent(ratios.protein), fat: percent(ratios.fat), carbs: percent(ratios.carbs) }
}

export function goalFields(goals: Goals) {
  return { kcal: goals.goal, ...goals.macroGoals, fiber: goals.fiberGoal, steps: goals.stepsGoal }
}

// Два черновика нужны, чтобы можно было посмотреть пересчёт и вернуться к своим граммам.
export function createDraft(goals: Goals, settings: PlanSettings) {
  const values = goalFields(goals)
  return {
    kcal: text(values.kcal), fiber: text(values.fiber), steps: text(values.steps),
    grams: { protein: text(values.protein), fat: text(values.fat), carbs: text(values.carbs) },
    shares: ratioFields(settings.ratios ?? defaultRatios),
    byPercent: settings.ratios !== null,
    ownGrams: settings.ratios === null,
  }
}

type GoalDraft = ReturnType<typeof createDraft>

export function fieldText(draft: GoalDraft, key: GoalField) {
  if (!isMacro(key)) return draft[key]
  return draft.byPercent ? draft.shares[key] : draft.grams[key]
}

export function setField(draft: GoalDraft, key: GoalField, value: string) {
  if (!isMacro(key)) draft[key] = value
  else if (draft.byPercent) draft.shares[key] = value
  else {
    draft.ownGrams = true
    draft.grams[key] = value
  }
}

export function gramEnergy(grams: MacroGoals) {
  const { protein, fat, carbs } = grams
  return protein === null || fat === null || carbs === null ? null : macroEnergy({ protein, fat, carbs })
}

export type GoalIssue = { key: GoalField; message: string }

function readShares(shares: MacroText): MacroRatios | GoalIssue {
  const ratios = { protein: 0, fat: 0, carbs: 0 }
  for (const key of macroKeys) {
    const raw = shares[key].trim()
    if (!raw) continue
    const match = raw.match(/^(\d{1,3})(?:[,.](\d))?$/)
    if (match) ratios[key] = Number(match[1]) * 10 + Number(match[2] ?? 0)
    if (!match || ratios[key] <= 0 || ratios[key] > 1000) {
      return { key, message: 'Укажите долю больше 0 и до 100% с точностью до 0,1%.' }
    }
  }
  const left = 1000 - ratios.protein - ratios.fat - ratios.carbs
  if (isRatios(ratios)) return ratios
  const key = macroKeys.find(k => !shares[k].trim()) ?? 'carbs'
  if (left === 0) return { key, message: 'Укажите долю каждого нутриента.' }
  return { key, message: (left > 0 ? 'Осталось распределить ' : 'Уберите ') + percent(Math.abs(left)) + '%, чтобы получить 100%.' }
}

type Macros = { grams: MacroGoals; ratios: MacroRatios | null }

export function readKcal(draft: GoalDraft) {
  const parsed = readNumber(draft.kcal, metrics[0])
  return typeof parsed === 'number' ? parsed : null
}

export function readMacros(draft: GoalDraft): Macros | GoalIssue {
  if (draft.byPercent) {
    const kcal = readKcal(draft)
    if (kcal === null) {
      return { key: 'kcal', message: 'Для расчёта по процентам укажите калории или перейдите в граммы.' }
    }
    const ratios = readShares(draft.shares)
    if ('message' in ratios) return ratios
    const grams = macrosFromRatios(kcal, ratios)
    for (const { key, max, name } of metrics) {
      if (isMacro(key) && (grams[key] < 1 || grams[key] > max)) {
        return { key, message: 'Измените калории или доли. Для «' + name + '» нужно от 1 до ' + quantity(max) + ' г.' }
      }
    }
    return { grams, ratios }
  }
  const grams: MacroGoals = { protein: null, fat: null, carbs: null }
  for (const field of metrics) {
    if (!isMacro(field.key)) continue
    const value = readNumber(draft.grams[field.key], field)
    if (value !== null && typeof value === 'object') return value
    grams[field.key] = value
  }
  return { grams, ratios: null }
}

function readNumber(raw: string, { key, max, name }: typeof metrics[number]): number | null | GoalIssue {
  const value = raw.trim()
  if (!value) return null
  return /^[1-9]\d*$/.test(value) && Number(value) <= max ? Number(value)
    : { key, message: 'Введите целое число от 1 до ' + quantity(max) + ' в поле «' + name + '».' }
}

export function switchUnit(draft: GoalDraft, byPercent: boolean) {
  if (draft.byPercent === byPercent) return
  if (!byPercent && !draft.ownGrams) {
    const result = readMacros(draft)
    if ('grams' in result) {
      for (const key of macroKeys) draft.grams[key] = text(result.grams[key])
    }
  }
  draft.byPercent = byPercent
}

type Update = { goals: Goals; settings: PlanSettings }

export function readGoals(draft: GoalDraft, initial: Goals, settings: PlanSettings): Update | GoalIssue {
  const goals: Goals = { goal: null, macroGoals: { protein: null, fat: null, carbs: null }, fiberGoal: null, stepsGoal: null }
  for (const field of metrics) {
    if (isMacro(field.key)) continue
    const value = readNumber(draft[field.key], field)
    if (value !== null && typeof value === 'object') return value
    if (field.key === 'kcal') goals.goal = value
    else if (field.key === 'steps') goals.stepsGoal = value
    else goals.fiberGoal = value
  }
  const macros = readMacros(draft)
  if ('message' in macros) return macros
  goals.macroGoals = macros.grams
  const calorieSource = goals.goal === null ? null : goals.goal === initial.goal ? settings.calorieSource : 'manual'
  return { goals, settings: { mode: settings.mode, calorieSource, ratios: macros.ratios } }
}
