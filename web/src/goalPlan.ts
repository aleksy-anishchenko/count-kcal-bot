import type { Goals, Plan, PlanUpdate } from './api'
import { defaultRatios, estimate, macrosFromRatios, type Answers, type PlanSettings } from './planning'

export type Intent = Answers['intent']
export type GoalEntry = 'current' | 'parameters' | 'maintain' | 'recalculate'
export type NutritionPlan = { goals: Goals; settings: PlanSettings }

export const modes = [
  { key: 'lose', label: 'Снизить вес', name: 'Снижение', tone: 'var(--fiber)' },
  { key: 'keep', label: 'Поддерживать вес', name: 'Поддержание', tone: 'var(--carbs)' },
  { key: 'gain', label: 'Набрать вес', name: 'Набор', tone: 'var(--fat)' },
] as const

export function compareModes(input: Answers) {
  return modes.map(mode => ({ ...mode, result: estimate({ ...input, intent: mode.key }) }))
}

export function previewPlan(current: NutritionPlan, intent: Intent, goal: number, edited = false): NutritionPlan {
  const { goals, settings } = current
  // Уже заданные граммы, в том числе частичные, остаются независимыми.
  const haveGrams = Object.values(goals.macroGoals).some(g => g !== null)
  const ratios = settings.ratios ?? (edited || haveGrams ? null : defaultRatios)
  return {
    goals: {
      goal, macroGoals: ratios ? macrosFromRatios(goal, ratios) : goals.macroGoals,
      stepsGoal: goals.stepsGoal, fiberGoal: goals.fiberGoal,
    },
    settings: { mode: intent, calorieSource: 'dri2023-v1', ratios },
  }
}

export function targetConflict(mode: Intent, weightG: number, targetG: number | null) {
  return targetG !== null && ((mode === 'lose' && targetG >= weightG) || (mode === 'gain' && targetG <= weightG))
}

type Consent = {
  answers: Answers
  remember: boolean
  logWeight: boolean
  targetG: number | null
}

// Только явно выбранные данные попадают на сервер. У объекта дневника тоже есть поля Goals,
// поэтому здесь нельзя копировать весь объект вместе с записями за день.
export function planUpdate({ goals, settings }: NutritionPlan, plan: Plan, today: string, consent?: Consent): PlanUpdate {
  const { goal, macroGoals, stepsGoal, fiberGoal } = goals
  const update: PlanUpdate = { goal, macroGoals, stepsGoal, fiberGoal, settings, revision: plan.revision, effectiveDay: today }
  if (!consent) return update
  if (consent.remember) update.answers = consent.answers
  else if (plan.hasAnswers) update.answers = null
  const weightG = Math.round(consent.answers.weight * 1000)
  if (consent.logWeight && !(plan.latest?.day === today && plan.latest.weightG === weightG)) update.initialWeightG = weightG
  if (consent.targetG !== plan.targetG) update.targetG = consent.targetG
  return update
}
