import type { Answers, BodyComposition, PlanSettings } from './planning'

export type Invite = { id: number; usedBy: number | null; expires: number; created: number }
export type Invites = { invites: Invite[] }
export type Access = { status: 'ready'; chatUrl: string; invites?: Invite[]; session: string }
export type Login =
  | { status: 'invited'; expires: number; session: string }
  | Access

export type MacroGoals = { protein: number | null; fat: number | null; carbs: number | null }
export type Goals = { goal: number | null; macroGoals: MacroGoals; fiberGoal: number | null; stepsGoal: number | null }
export type Visibility = Record<'kcal' | keyof MacroGoals | 'fiber' | 'steps' | 'weight', boolean>
export type Measurement = { day: string; weightG: number }
export type WeightUpdate = { day: string; weightG: number | null; revision: number }
export type TargetUpdate = { targetG: number | null; revision: number }
export type Plan = {
  settings: PlanSettings
  setup: 'new' | 'skipped' | 'done'
  revision: number
  weightG: number | null
  latest: Measurement | null
  targetG: number | null
  start: Measurement | null
  hasAnswers: boolean
  suggestReview: boolean
}
export type PlanUpdate = Goals & {
  settings: PlanSettings
  revision: number
  effectiveDay: string
  answers?: Answers | null
  composition?: BodyComposition | null
  initialWeightG?: number
  targetG?: number | null
}
type Nutrition = MacroGoals & { kcal: number | null }
export type Food = Nutrition & { id: number; name: string; amount: string | null; fiber?: number | null }
export type Entry = { id: number; time: string; food: Food[] }
export type Day = Nutrition & {
  goal: number | null
  day: string; foodCount: number; fiber: number | null; fiberKnown: number
  kcalKnown: number; proteinKnown: number; fatKnown: number; carbsKnown: number
}
export type Diary = Goals & {
  dayGoals: Goals | null
  plan: Plan
  today: string; timeZone: string; days: Day[]; entries: Entry[]
  visible: Visibility; steps: number | null
}

export class AppError extends Error {}

async function post<T>(path: string, session?: string, data = {}): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch('/api/' + path, {
      method: 'POST', signal: controller.signal, credentials: 'omit', redirect: 'error',
      headers: { 'Content-Type': 'application/json', ...(session && { Authorization: 'Bearer ' + session }) },
      body: JSON.stringify(data),
    })
    if (!response.ok) {
      const problem = await response.json() as { error?: string; id?: number }
      throw new AppError(problem.error ?? 'server', { cause: problem.id })
    }
    return await response.json() as T
  } finally {
    clearTimeout(timer)
  }
}

export const api = {
  open: (initData: string, timeZone: string) => post<Login>('auth/telegram', undefined, { initData, timeZone }),
  accept: (session: string) => post<Login>('invites/accept', session),
  diary: (session: string, day?: string, period?: 7 | 30 | 90) => post<Diary>('diary', session, { day, period }),
  goal: (session: string, goals: PlanUpdate) => post<Goals>('diary/goal', session, goals),
  setup: (session: string, action: 'skip' | 'forget' | 'dismiss', revision: number) =>
    post<{ ok: true }>('diary/setup', session, { action, revision }),
  answers: (session: string) => post<{ answers: Answers | null; composition?: BodyComposition }>('diary/answers', session),
  weights: (session: string) => post<{ entries: Measurement[] }>('diary/weights', session),
  weight: (session: string, value: WeightUpdate) => post<{ ok: true }>('diary/weight', session, value),
  target: (session: string, value: TargetUpdate) => post<{ ok: true }>('diary/weight-target', session, value),
  visibility: (session: string, visible: Visibility) => post<{ visible: Visibility }>('diary/visibility', session, { visible }),
  steps: (session: string, day: string, steps: number | null) =>
    post<{ day: string; steps: number | null }>('diary/steps', session, { day, steps }),
  create: (session: string) => post<Invites & { url: string; id: number }>('admin/invites', session),
  revoke: (session: string, { id, usedBy }: Invite) => post<Invites>('admin/invites/' + id + '/revoke', session, { usedBy }),
}
