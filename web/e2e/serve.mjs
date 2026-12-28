import { resolve } from 'node:path'

if (process.env.DB_PATH !== ':memory:' || process.env.BOT_TOKEN !== 'test-token') {
  throw new Error('Для тестового сервера нужны настройки из scripts/setup-tests.ts')
}
const { createMiniAppServer } = await import('../../src/http/app.ts')
const { addEntry } = await import('../../src/db/entries.ts')
const { saveUserTimeZone } = await import('../../src/db/profiles.ts')
const { changeSetup } = await import('../../src/db/plans.ts')
const { db } = await import('../../src/db/connection.ts')
const { dayKey, lastDays } = await import('../../src/utils/days.ts')

// 102 начинает с пустым дневником. У 103 два сообщения за сегодня, в первом два блюда.
// 104 меняет видимость показателей, 105 записывает шаги.
const zone = 'Europe/Moscow'
const [yesterday, today] = lastDays(2, dayKey(new Date(), zone))
for (const id of [101, 102, 103, 104, 105]) {
  saveUserTimeZone(id, zone)
  changeSetup(id, 0, 'skip')
}
addEntry(103, 'Борщ', [
  { name: 'Борщ', amount: '350 г', kcal: 310, protein: 15, fat: 14, carbs: 31 },
], new Date(yesterday + 'T13:00:00+03:00'), 'lunch')
addEntry(103, 'Овсянка и банан', [
  { name: 'Овсянка', amount: '250 г', kcal: 260, protein: 8, fat: 8, carbs: 39, fiber: 5 },
  { name: 'Банан', amount: '100 г', kcal: 90, protein: 1, fat: 0, carbs: 22 },
], new Date(today + 'T08:15:00+03:00'), 'breakfast')
addEntry(103, 'Кефир', [
  { name: 'Кефир', amount: '200 мл', kcal: 110, protein: 6, fat: null, carbs: 8 },
], new Date(today + 'T10:30:00+03:00'), 'snack')

// Две разные цели в соседние дни. Фиксируем даты относительно часов тестового сервера.
saveUserTimeZone(110, zone)
changeSetup(110, 0, 'skip')
db.prepare('INSERT INTO goal_versions(user_id,effective_day,kcal_goal,protein_goal) VALUES (110,?,2200,95)').run(yesterday)
addEntry(110, 'Обед', [
  { name: 'Суп', amount: '300 г', kcal: 200, protein: 15, fat: 10, carbs: 20 },
], new Date(yesterday + 'T13:00:00+03:00'), 'lunch')

const server = createMiniAppServer({
  botUsername: 'KcalDiaryBot', botToken: 'test-token', dist: resolve('dist'),
  policy: { ownerId: 101, allowedUserIds: [102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119], miniAppUrl: 'http://127.0.0.1:13082' },
})
await server.listen({ host: '127.0.0.1', port: 13082 })
