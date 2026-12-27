export type Invite = { id: number; usedBy: number | null; expires: number; created: number }
export type Invites = { invites: Invite[] }
export type Access = { status: 'ready'; chatUrl: string; invites?: Invite[]; session: string }
export type Login =
  | { status: 'invited'; expires: number; session: string }
  | Access

export type MacroGoals = { protein: number | null; fat: number | null; carbs: number | null }
export type Goals = { goal: number | null; macroGoals: MacroGoals; fiberGoal: number | null; stepsGoal: number | null }
export type Visibility = Record<'kcal' | keyof MacroGoals | 'fiber' | 'steps', boolean>
type Nutrition = MacroGoals & { kcal: number | null }
export type Food = Nutrition & { id: number; name: string; amount: string | null; fiber?: number | null }
export type Entry = { id: number; time: string; food: Food[] }
export type Day = Nutrition & {
  day: string; foodCount: number; fiber: number | null; fiberKnown: number
  kcalKnown: number; proteinKnown: number; fatKnown: number; carbsKnown: number
}
export type Diary = Goals & {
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
  diary: (session: string, day?: string) => post<Diary>('diary', session, { day }),
  goal: (session: string, goals: Goals) => post<Goals>('diary/goal', session, goals),
  visibility: (session: string, visible: Visibility) => post<{ visible: Visibility }>('diary/visibility', session, { visible }),
  steps: (session: string, day: string, steps: number | null) =>
    post<{ day: string; steps: number | null }>('diary/steps', session, { day, steps }),
  create: (session: string) => post<Invites & { url: string; id: number }>('admin/invites', session),
  revoke: (session: string, { id, usedBy }: Invite) => post<Invites>('admin/invites/' + id + '/revoke', session, { usedBy }),
}
