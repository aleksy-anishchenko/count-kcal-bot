import { resolve } from 'node:path'

if (process.env.DB_PATH !== ':memory:' || process.env.BOT_TOKEN !== 'test-token') {
  throw new Error('Для тестового сервера нужны настройки из scripts/setup-tests.ts')
}
const { createMiniAppServer } = await import('../../src/http/app.ts')
const server = createMiniAppServer({
  botUsername: 'count_kcal_bot', botToken: 'test-token', dist: resolve('dist'),
  policy: { ownerId: 101, allowedUserIds: [102], miniAppUrl: 'http://127.0.0.1:13082' },
})
await server.listen({ host: '127.0.0.1', port: 13082 })
