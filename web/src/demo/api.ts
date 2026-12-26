import { day, guestId, initialData, newGuest, ownerId } from './data'
import { inviteStatus, type Action, type Directory, type DirectoryApi } from '../types'

export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

// Имитация ответов для одного браузера. Все идентификаторы и роли здесь вымышленные.
export function applyChange(source: Directory, action: Action, now: number): Directory {
  const state = structuredClone(source)
  let guest = state.people.find(p => p.id === guestId)
  const outdated = () => new Error('Состояние уже изменилось. Проверьте список.')
  if (action.kind === 'create') {
    const code = crypto.randomUUID()
    state.invites.unshift({ code, created: now, expires: now + day })
  } else if (action.kind === 'revoke' || action.kind === 'accept') {
    const link = state.invites.find(i => i.code === action.code)
    if (!link || inviteStatus(link, now) !== 'ready') throw new Error('Приглашение больше не действует.')
    if (action.kind === 'revoke') {
      link.revoked = true
    } else {
      if (guest?.status === 'blocked') throw new Error('Доступ закрыт владельцем.')
      if (guest?.status === 'active') throw new Error('У вас уже есть доступ.')
      if (!guest) {
        guest = newGuest(now, deviceZone())
        state.people.unshift(guest)
      } else if (guest.autoZone) {
        guest.zone = deviceZone()
      }
      guest.status = 'active'
      guest.added = now
      link.usedBy = guestId
    }
  } else if (action.kind === 'request') {
    if (guest) throw outdated()
    state.people.unshift(newGuest(now, deviceZone()))
  } else if ('id' in action) {
    const p = state.people.find(user => user.id === action.id)
    if (!p) throw outdated()
    if (action.kind === 'zone') {
      if (p.status !== 'active') throw outdated()
      const zone = action.zone ?? deviceZone()
      new Intl.DateTimeFormat('ru', { timeZone: zone })
      p.zone = zone
      p.autoZone = action.zone === null
    } else {
      if (p.id === ownerId) throw new Error('Закрыть доступ владельцу нельзя.')
      const changes = {
        approve: ['pending', 'active'], decline: ['pending', 'declined'],
        block: ['active', 'blocked'], unblock: ['blocked', 'active'],
      } as const
      const [from, to] = changes[action.kind]
      if (p.status !== from) throw outdated()
      p.status = to
      if (action.kind === 'approve') p.added = now
    }
  }
  return state
}

export const storageKey = 'kcal-demo-directory-v1'
const wait = () => new Promise(resolve => setTimeout(resolve, 180))

function read(): Directory {
  const raw = localStorage.getItem(storageKey)
  if (raw) {
    const saved: Directory = JSON.parse(raw)
    if (!Array.isArray(saved?.people) || !Array.isArray(saved?.invites)
        || !saved.people.some(p => p.id === ownerId)
        || saved.people.some(p => !p.name || !p.id || !p.zone || !Number.isInteger(p.avatar))
        || saved.invites.some(link => !link.code || !Number.isFinite(link.expires))) {
      throw new Error('Повреждены данные демонстрации')
    }
    for (const person of saved.people) new Intl.DateTimeFormat('ru', { timeZone: person.zone })
    return saved
  }
  const fresh = initialData(Date.now())
  localStorage.setItem(storageKey, JSON.stringify(fresh))
  return fresh
}

export const demoApi: DirectoryApi = {
  async load(viewerId) {
    await wait()
    const state = read()
    const viewer = state.people.find(p => p.id === viewerId)
    if (viewer?.autoZone && viewer.status === 'active' && viewer.zone !== deviceZone()) {
      viewer.zone = deviceZone()
      localStorage.setItem(storageKey, JSON.stringify(state))
    }
    return state
  },
  async apply(action) {
    await wait()
    const result = applyChange(read(), action, Date.now())
    localStorage.setItem(storageKey, JSON.stringify(result))
    return result
  },
}
