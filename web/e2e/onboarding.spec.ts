import { randomUUID, createHmac } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

// Используем настоящую сборку Vue, Fastify и SQLite в памяти. Подменяем только Telegram.
function signed(id: number, startParam?: string) {
  const fields = new URLSearchParams({
    user: JSON.stringify({ id, first_name: 'Тест' }), auth_date: String(Math.floor(Date.now() / 1000)), query_id: randomUUID(),
  })
  if (startParam) fields.set('start_param', startParam)
  fields.sort()
  const data = [...fields].map(([key, value]) => key + '=' + value).join('\n')
  const key = createHmac('sha256', 'WebAppData').update('test-token').digest()
  fields.set('hash', createHmac('sha256', key).update(data).digest('hex'))
  return fields.toString()
}

async function launch(page: Page, initData: string) {
  await page.route('https://telegram.org/js/**', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.Telegram = { WebApp: {
      initData: ${JSON.stringify(initData)}, ready() {},
      openTelegramLink(url) { document.body.dataset.chat = url },
      close() { document.body.dataset.closed = 'yes' }
    }}`,
  }))
  await page.goto('/')
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })

async function checkChatAccess(page: Page) {
  await expect(heading(page, 'Доступ открыт')).toBeVisible()
  await expect(page.getByText('Можно сразу написать боту, что съели, или отправить фото блюда.')).toBeVisible()
  await expect(page.getByText('Чтобы увидеть список команд, введите в чате «/».')).toBeVisible()
  await expect(page.getByText(/старт|\/start/i)).toHaveCount(0)
  await expect(button(page, 'Создать ссылку')).toHaveCount(0)
  await button(page, 'Перейти в чат').click()
  await expect(page.locator('body')).toHaveAttribute('data-chat', 'https://t.me/KcalDiaryBot')
  await expect(page.locator('body')).toHaveAttribute('data-closed', 'yes')
}

test('у допущенного участника автоматически сохраняется зона и работает переход к боту', async ({ page }) => {
  const login = page.waitForRequest('**/api/auth/telegram')
  await launch(page, signed(102))
  expect((await login).postDataJSON().timeZone).toBe('Europe/Moscow')
  await expect(page.getByText(/^Москва ·/)).toBeVisible()
  await checkChatAccess(page)
})

test('приглашение открывает Mini App, после принятия сразу доступен чат', async ({ page, browser }) => {
  await launch(page, signed(101))
  await button(page, 'Создать ссылку').click()
  const address = new URL(await page.getByLabel('Ссылка на приглашение').inputValue())
  expect(address.pathname).toBe('/KcalDiaryBot')
  const code = address.searchParams.get('startapp')!
  expect(code).toMatch(/^join_/)
  const guest = await browser.newPage({ baseURL: page.url(), timezoneId: 'Asia/Barnaul', viewport: { width: 320, height: 640 } })
  try {
    await launch(guest, signed(203, code))
    await expect(guest).toHaveTitle('Дневник калорий')
    await expect(guest.locator('header')).toHaveText('Дневник калорий')
    await expect(heading(guest, 'Вас пригласили вести дневник')).toBeVisible()
    await expect(guest.getByText(/^Барнаул ·/)).toBeVisible()
    await button(guest, 'Принять приглашение').click()
    await checkChatAccess(guest)
    expect(await guest.evaluate(() => document.body.scrollWidth)).toBe(320)
    await launch(page, signed(101))
    await expect(page.getByText('ID 203')).toBeVisible()
    await button(page, 'Закрыть доступ').click()
    await page.locator('.van-dialog').getByText('Закрыть доступ', { exact: true }).click()
    await expect(page.getByText('ID 203')).toHaveCount(0)
    await launch(guest, signed(203, code))
    await expect(heading(guest, 'Ссылка недоступна')).toBeVisible()
  } finally { await guest.close() }
})

test('открытие вне Telegram или без разрешения не выдаёт профиль', async ({ page }) => {
  await launch(page, '')
  await expect(heading(page, 'Откройте в Telegram')).toBeVisible()
  await launch(page, 'fake')
  await expect(heading(page, 'Нужен повторный вход')).toBeVisible()
  await launch(page, signed(19004))
  await expect(heading(page, 'Нужно приглашение')).toBeVisible()
  await expect(button(page, 'Перейти в чат')).toHaveCount(0)
})
