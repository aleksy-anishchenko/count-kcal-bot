export type Invite = { id: number; usedBy: number | null; expires: number; created: number }
export type Invites = { invites: Invite[] }
export type Login =
  | { status: 'invited'; expires: number; session: string }
  | { status: 'ready'; chatUrl: string; invites?: Invite[]; session?: string }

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
  create: (session: string) => post<Invites & { url: string; id: number }>('admin/invites', session),
  revoke: (session: string, { id, usedBy }: Invite) => post<Invites>('admin/invites/' + id + '/revoke', session, { usedBy }),
}
