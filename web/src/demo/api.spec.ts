import { describe, expect, it, vi } from 'vitest'
import { applyChange, demoApi, deviceZone } from './api'
import { guestId, day, initialData, ownerId, participantId } from './data'
import { inviteStatus } from '../types'

const now = Date.UTC(2026, 11, 26, 12)
const initial = initialData(now)
const created = applyChange(initial, { kind: 'create' }, now)
const { code } = created.invites[0]

describe('Демо приглашений', () => {
  it('одно приглашение на 24 часа, в момент истечения уже недоступно', () => {
    expect(initial.invites).toHaveLength(2)
    expect(inviteStatus(created.invites[0], now + day - 1)).toBe('ready')
    expect(inviteStatus(created.invites[0], now + day)).toBe('expired')
    expect(() => applyChange(created, { kind: 'accept', code }, now + day)).toThrow()
    expect(() => applyChange(created, { kind: 'accept', code: 'unknown' }, now)).toThrow()
  })
  it('отозванная ссылка не выдаёт доступ', () => {
    const revoked = applyChange(created, { kind: 'revoke', code }, now)
    expect(inviteStatus(revoked.invites[0], now)).toBe('revoked')
    expect(() => applyChange(revoked, { kind: 'accept', code }, now)).toThrow()
  })
  it('приглашение одобряет уже существующую заявку один раз', () => {
    const waiting = applyChange(created, { kind: 'request' }, now)
    expect(() => applyChange(waiting, { kind: 'request' }, now)).toThrow()
    const joined = applyChange(waiting, { kind: 'accept', code }, now)
    expect(joined.people.filter(p => p.id === guestId)).toHaveLength(1)
    expect(joined.people[0].status).toBe('active')
    expect(inviteStatus(joined.invites[0], now + day)).toBe('used')
    expect(() => applyChange(joined, { kind: 'accept', code }, now)).toThrow()
    expect(() => applyChange(joined, { kind: 'revoke', code }, now)).toThrow()
  })
  it('сохраняет время устройства при первом входе по ссылке или через заявку', () => {
    const request = applyChange(created, { kind: 'request' }, now)
    const joined = applyChange(created, { kind: 'accept', code }, now)
    for (const result of [request, joined]) {
      expect(result.people[0]).toMatchObject({ id: guestId, zone: deviceZone(), autoZone: true })
    }
  })
  it('обновляет зону только для текущего участника и сохраняет ручную правку до возврата в авторежим', async () => {
    const joined = applyChange(created, { kind: 'accept', code }, now)
    const otherZone = deviceZone() === 'Asia/Omsk' ? 'Europe/Moscow' : 'Asia/Omsk'
    joined.people[0].zone = otherZone
    let stored = JSON.stringify(joined)
    vi.stubGlobal('localStorage', {
      getItem: () => stored,
      setItem: (_key: string, value: string) => { stored = value },
    })
    try {
      expect((await demoApi.load(ownerId)).people[0].zone).toBe(otherZone)
      expect((await demoApi.load(guestId)).people[0].zone).toBe(deviceZone())
      expect((await demoApi.load()).people[0].zone).toBe(deviceZone())
      await demoApi.apply({ kind: 'zone', id: guestId, zone: otherZone })
      expect((await demoApi.load(guestId)).people[0]).toMatchObject({ zone: otherZone, autoZone: false })
      await demoApi.apply({ kind: 'zone', id: guestId, zone: null })
      expect((await demoApi.load(guestId)).people[0]).toMatchObject({ zone: deviceZone(), autoZone: true })
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('новое приглашение не обходит блокировку', () => {
    const joined = applyChange(created, { kind: 'accept', code }, now)
    const blocked = applyChange(joined, { kind: 'block', id: guestId }, now)
    const again = applyChange(blocked, { kind: 'create' }, now)
    expect(() => applyChange(again, { kind: 'accept', code: again.invites[0].code }, now)).toThrow()
    expect(() => applyChange(blocked, { kind: 'zone', id: guestId, zone: 'UTC' }, now)).toThrow()
  })
  it('владелец защищён, повторные решения отклоняются', () => {
    expect(() => applyChange(initial, { kind: 'block', id: ownerId }, now)).toThrow()
    const waiting = applyChange(initial, { kind: 'request' }, now)
    const declined = applyChange(waiting, { kind: 'decline', id: guestId }, now)
    expect(() => applyChange(declined, { kind: 'approve', id: guestId }, now)).toThrow()
    const blocked = applyChange(initial, { kind: 'block', id: participantId }, now)
    expect(() => applyChange(blocked, { kind: 'block', id: participantId }, now)).toThrow()
    expect(applyChange(blocked, { kind: 'unblock', id: participantId }, now)).toEqual(initial)
  })
  it('сохраняет существующую зону для одного участника', () => {
    const zone = 'Asia/Barnaul'
    const changed = applyChange(initial, { kind: 'zone', id: participantId, zone }, now)
    expect(changed.people[1].zone).toBe(zone)
    expect(initial.people[1].zone).toBe('Europe/Moscow')
    expect(() => applyChange(changed, { kind: 'zone', id: participantId, zone: 'Foo/Bar' }, now)).toThrow()
  })
})
