import type { Directory, Person } from '../types'

export const guestId = '810000009'
export const participantId = '810000002'
export const ownerId = '810000001'
export const day = 86_400_000

export function initialData(now: number): Directory {
  function person(id: number, name: string, username: string, zone: string, status: Person['status'] = 'active'): Person {
    return {
      id: String(810000000 + id), name, handle: '@' + username, zone, status,
      avatar: id - 1, added: now - (status === 'pending' ? id * 360000 : (31 - id * 2) * day),
    }
  }
  return {
    people: [
      person(1, 'Алексей Орлов', 'alex_orlov', 'Asia/Barnaul'),
      person(2, 'Анна Соколова', 'anna_s', 'Europe/Moscow'),
      person(3, 'Максим Ковалёв', 'max_kovalev', 'Asia/Barnaul'),
      person(4, 'Дарья Волкова', 'dasha_v', 'Asia/Novosibirsk'),
      person(5, 'Михаил Левин', 'mike_levin', 'Asia/Yekaterinburg', 'blocked'),
      person(6, 'Ольга Морозова', 'olya_m', 'Europe/Samara'),
      person(7, 'Илья Миронов', 'ilya_mir', 'Asia/Barnaul'),
      person(8, 'Софья Котова', 'sofia_k', 'Europe/Moscow', 'blocked'),
      person(10, 'Алина Громова', 'alina_grom', 'Asia/Omsk', 'pending'),
      person(11, 'Егор Павлов', 'egor_p', 'Europe/Moscow', 'pending'),
    ],
    invites: [
      { code: 'demo-used', created: now - 16 * day, expires: now - 15 * day, usedBy: '810000008' },
      { code: 'demo-expired', created: now - 20 * day, expires: now - 19 * day },
    ],
  }
}

export function newGuest(now: number, zone: string): Person {
  return { id: guestId, name: 'Саша Белова', handle: '@sasha_demo', avatar: 8, zone, autoZone: true, added: now, status: 'pending' }
}
