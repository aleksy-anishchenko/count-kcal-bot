import { randomUUID, createHmac } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import type { Diary } from '../src/api'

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
  const user = JSON.parse(new URLSearchParams(initData).get('user') ?? 'null')
  await page.route('https://telegram.org/js/**', route => route.fulfill({
    contentType: 'application/javascript',
    body: initData ? `window.Telegram = { WebApp: {
      initData: ${JSON.stringify(initData)}, initDataUnsafe: { user: ${JSON.stringify(user)} },
      colorScheme: 'light', ready() {},
      isVersionAtLeast() { return true },
      setHeaderColor(color) { document.documentElement.dataset.header = color },
      setBackgroundColor(color) { document.documentElement.dataset.background = color },
      setBottomBarColor(color) { document.documentElement.dataset.bottom = color },
      onEvent(name, fn) { window.addEventListener(name, fn) },
      offEvent(name, fn) { window.removeEventListener(name, fn) },
      BackButton: {
        show() {}, hide() {},
        onClick(fn) { window.addEventListener('telegram-back', fn) },
        offClick(fn) { window.removeEventListener('telegram-back', fn) }
      },
      openTelegramLink(url) { document.body.dataset.chat = url },
      close() { document.body.dataset.closed = 'yes' }
    }}
    window.addEventListener('themeChanged', event => {
      window.Telegram.WebApp.colorScheme = event.detail
    })` : '',
  }))
  await page.goto('/')
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const themeOption = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Тема оформления' })
  .getByRole('radio', { name, exact: true })
const activate = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('activated')))

async function telegramTheme(page: Page, scheme: 'light' | 'dark') {
  await page.evaluate(detail => window.dispatchEvent(new CustomEvent('themeChanged', { detail })), scheme)
}

async function checkWidth(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize()!.width)
}

async function openTab(page: Page, name: 'Дневник' | 'Статистика' | 'Профиль') {
  await page.getByRole('navigation').getByRole('button', { name, exact: true }).click()
  await expect(page.locator('h1')).toHaveText(name === 'Дневник' ? 'Сегодня' : name)
}

async function openGoals(page: Page) {
  await openTab(page, 'Профиль')
  await button(page, 'Калории и БЖУ').click()
  await button(page, 'Изменить вручную').click()
}

async function enterAnswers(page: Page, age = '34') {
  await button(page, 'Снизить вес').click()
  await button(page, 'Далее').click()
  await button(page, 'Женский').click()
  for (const [label, value] of Object.entries({ Возраст: age, Рост: '168', Вес: '78,0', 'Желаемый вес': '72' })) {
    await page.getByLabel(label, { exact: true }).fill(value)
  }
  await button(page, 'Далее').click()
  if (age === '17') return
  await expect(heading(page, 'Обычная активность')).toBeVisible()
  await button(page, 'Лёгкая').click()
  await button(page, 'Рассчитать').click()
}

test('первый вход, пересчёт после взвешивания, согласие и удаление анкеты', async ({ page }) => {
  test.setTimeout(30000)
  await page.setViewportSize({ width: 320, height: 660 })
  await launch(page, signed(106))
  await expect(heading(page, 'Какая у вас цель?')).toBeVisible()
  await enterAnswers(page)
  await expect(page.locator('.goal-card')).toContainText(/2\s?150/)
  await checkWidth(page)
  const consent = page.getByLabel('Запомнить параметры', { exact: true })
  const log = page.getByLabel('Записать вес за сегодня', { exact: true })
  await expect(consent).not.toBeChecked()
  await expect(log).not.toBeChecked()
  await consent.check()
  await log.check()
  await button(page, 'Применить с сегодняшнего дня').click()
  const ring = page.locator('.progress-ring')
  await expect(ring).toContainText(/2\s?150/)
  await expect(page.locator('.weight-row')).toContainText('78,0 кг')
  const refreshed = page.waitForResponse('**/api/diary')
  await launch(page, signed(106))
  const response: Diary = await (await refreshed).json()
  expect(response.plan.hasAnswers).toBe(true)
  expect(response.plan.setup).toBe('done')
  expect(response.plan.targetG).toBe(72000)
  expect(response).not.toHaveProperty('answers')
  await expect(heading(page, 'Какая у вас цель?')).toHaveCount(0)
  await button(page, 'Записать вес за выбранный день').click()
  await page.getByLabel('Вес, кг', { exact: true }).fill('74,5')
  await button(page, 'Обновить вес').click()
  await button(page, 'Готово').click()
  await expect(ring).toContainText(/2\s?150/)
  await expect(heading(page, 'Пересчитать цели?')).toBeVisible()
  await button(page, 'Позже').click()
  await expect(heading(page, 'Пересчитать цели?')).toHaveCount(0)
  await launch(page, signed(106))
  await expect(heading(page, 'Сегодня')).toBeVisible()
  await expect(heading(page, 'Пересчитать цели?')).toHaveCount(0)
  await openTab(page, 'Профиль')
  await expect(page.getByText('История целей')).toHaveCount(0)
  let answerRequests = 0
  page.on('request', request => { if (request.url().endsWith('/api/diary/answers')) answerRequests++ })
  await button(page, 'Калории и БЖУ').click()
  await expect(button(page, 'Пересчитать')).toBeVisible()
  expect(answerRequests).toBe(0)
  await button(page, 'Пересчитать').click()
  await expect(page.getByLabel('Возраст', { exact: true })).toHaveValue('34')
  expect(answerRequests).toBe(1)
  await button(page, 'Взять последний вес').click()
  await expect(page.getByLabel('Вес', { exact: true })).toHaveValue('74,5')
  await button(page, 'Далее').click()
  await button(page, 'Рассчитать').click()
  await expect(heading(page, 'Что изменится')).toBeVisible()
  await expect(page.locator('.goal-card')).toContainText(/Сейчас 2\s?150/)
  await button(page, 'Применить с сегодняшнего дня').click()
  await expect(button(page, 'Калории и БЖУ')).toContainText(/2\s?110/)
  await button(page, 'Параметры расчёта').click()
  await button(page, 'Удалить анкету').click()
  await button(page, 'Подтвердить удаление').click()
  await expect(page.locator('.goals-flow')).toHaveCount(0)
  await button(page, 'Калории и БЖУ').click()
  await expect(button(page, 'Пересчитать')).toBeVisible()
  await expect(button(page, 'Удалить анкету')).toHaveCount(0)
  await button(page, 'Закрыть').click()
  await openTab(page, 'Дневник')
  await expect(page.locator('.weight-row')).toContainText('74,5 кг')
  await expect(ring).toContainText(/2\s?110/)
})

test('без согласия данные расчёта остаются на устройстве, ответ можно исправить', async ({ page }) => {
  await launch(page, signed(107))
  await enterAnswers(page, '17')
  await expect(page.getByRole('alert')).toContainText('19')
  await page.getByLabel('Возраст', { exact: true }).fill('34')
  await page.getByLabel('Желаемый вес', { exact: true }).fill('')
  await button(page, 'Далее').click()
  await button(page, 'Лёгкая').click()
  await button(page, 'Рассчитать').click()
  await page.evaluate(() => window.dispatchEvent(new Event('telegram-back')))
  await expect(heading(page, 'Обычная активность')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('telegram-back')))
  await expect(heading(page, 'Параметры')).toBeVisible()
  await expect(page.getByLabel('Возраст', { exact: true })).toHaveValue('34')
  await button(page, 'Далее').click()
  await button(page, 'Рассчитать').click()
  const write = page.waitForRequest('**/api/diary/goal')
  await button(page, 'Применить с сегодняшнего дня').click()
  const body = (await write).postDataJSON()
  expect(body).not.toHaveProperty('answers')
  expect(body).not.toHaveProperty('initialWeightG')
  expect(body.macroGoals).toEqual({ protein: 108, fat: 72, carbs: 268 })
  await expect(page.locator('.weight-row')).toContainText('Записать')
  await openTab(page, 'Профиль')
  await button(page, 'Калории и БЖУ').click()
  await button(page, 'Пересчитать').click()
  await button(page, 'Далее').click()
  await expect(page.getByLabel('Вес', { exact: true })).toHaveValue('')
})

test('вес за прошлую дату, настраиваемая цель, график и удаление', async ({ page }) => {
  test.setTimeout(25000)
  await launch(page, signed(108))
  await button(page, 'Пропустить').click()
  await expect(page.locator('.goals-flow')).toHaveCount(0)
  await launch(page, signed(108))
  await openTab(page, 'Профиль')
  await button(page, 'Вес и цель').click()
  await expect(page.getByText('Нет измерений')).toBeVisible()
  await button(page, 'За другую дату').click()
  const weight = page.getByLabel('Вес, кг', { exact: true })
  await weight.fill('75.25')
  await button(page, 'Сохранить').click()
  await button(page, 'Готово').click()
  await button(page, 'Задать желаемый вес').click()
  await page.getByLabel('Желаемый вес, кг', { exact: true }).fill('79')
  await button(page, 'Сохранить').click()
  await button(page, 'Записать').click()
  await weight.fill('76,5')
  await button(page, 'Сохранить').click()
  await button(page, 'Готово').click()
  for (const range of [90, 30, 7]) {
    await button(page, range + ' дней').click()
    await expect(page.locator('.difference')).toContainText('+1,25 кг')
    await expect(page.locator('.progress')).toContainText('До цели 2,5 кг')
    await checkWidth(page)
  }
  await button(page, 'Изменить').click()
  await button(page, 'Удалить измерение').click()
  await button(page, 'Подтвердить удаление').click()
  await expect(button(page, 'Записать')).toBeVisible()
  await openTab(page, 'Дневник')
  await expect(page.locator('.weight-row')).toContainText('Последний · 75,25 кг')
  await button(page, 'Предыдущий день').click()
  await expect(page.locator('.weight-row b')).toContainText('75,25 кг')
})

test('первый вход с ручной целью и независимый пропуск', async ({ page }) => {
  await launch(page, signed(109))
  await button(page, 'Ввести вручную').click()
  await page.getByLabel('Режим питания', { exact: true }).selectOption('gain')
  await page.getByLabel('Белки', { exact: true }).fill('98')
  await submitGoals(page)
  await expect(page.locator('.nutrients .protein')).toContainText('98 г')
  await launch(page, signed(109))
  await expect(page.locator('.nutrients .protein')).toContainText('98 г')
  await expect(heading(page, 'Какая у вас цель?')).toHaveCount(0)
  await openGoals(page)
  await expect(page.getByLabel('Режим питания', { exact: true })).toHaveValue('gain')
})

test('дневник и статистика используют план на дату даже после изменения целей', async ({ page }) => {
  await launch(page, signed(110))
  await openGoals(page)
  await page.getByLabel('Калории', { exact: true }).fill('1950')
  await submitGoals(page)
  await openTab(page, 'Дневник')
  await expect(page.locator('.progress-ring')).toContainText(/1\s?950/)
  await button(page, 'Предыдущий день').click()
  await expect(page.locator('.progress-ring')).toContainText(/2\s?200/)
  await expect(page.locator('.nutrients .protein')).toContainText('95 г')
  await openTab(page, 'Статистика')
  await expect(page.getByText(/200 из 2\s?200 ккал/)).toBeVisible()
  await checkWidth(page)
})

test('при одновременном первом входе можно закрыть устаревшую анкету и увидеть сохранённые цели', async ({ page, context }) => {
  await launch(page, signed(112))
  await enterAnswers(page)
  const other = await context.newPage()
  try {
    await launch(other, signed(112))
    await enterAnswers(other)
    await button(other, 'Применить с сегодняшнего дня').click()
    await expect(other.locator('.goals-flow')).toHaveCount(0)
    await button(page, 'Применить с сегодняшнего дня').click()
    await expect(page.getByRole('alert')).toContainText('изменились')
    await button(page, 'Пропустить').click()
    await expect(page.locator('.goals-flow')).toHaveCount(0)
    await expect(page.locator('.progress-ring')).toContainText(/2\s?150/)
  } finally { await other.close() }
})

test('изменение цели на другом устройстве не теряется при сохранении старой формы', async ({ page, context }) => {
  await launch(page, signed(111))
  await button(page, 'Пропустить').click()
  await expect(page.locator('.goals-flow')).toHaveCount(0)
  await openGoals(page)
  const other = await context.newPage()
  try {
    await launch(other, signed(111))
    await openGoals(other)
    await other.getByLabel('Калории', { exact: true }).fill('2100')
    await submitGoals(other)
    const kcal = page.getByLabel('Калории', { exact: true })
    await kcal.fill('1900')
    await button(page, 'Сохранить').click()
    await expect(page.getByRole('alert')).toContainText('изменились')
    await expect(kcal).toHaveValue('1900')
    await launch(page, signed(111))
    await expect(page.locator('.progress-ring')).toContainText(/2\s?100/)
  } finally { await other.close() }
})

async function submitGoals(page: Page, action = 'Сохранить') {
  const saved = page.waitForResponse('**/api/diary/goal')
  await button(page, action).click()
  expect((await saved).ok()).toBe(true)
  await expect(button(page, 'Сохранить')).toBeHidden()
}

async function checkReadOnlyGoals(page: Page) {
  await expect(page.getByRole('button', { name: /цел[ьи]/i })).toHaveCount(0)
  await expect(page.locator('.day-card').getByRole('button')).toHaveCount(0)
}

async function checkTelegramLayout(page: Page) {
  await expect(page.locator('.diary-brand')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Обновить дневник|Перейти в чат/ })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Перейти в чат/ })).toHaveCount(0)
}

async function checkMemberAccess(page: Page, city: string) {
  await expect(page.locator('h1')).toHaveText('Сегодня')
  await expect(page.getByRole('navigation').getByRole('button')).toHaveText(['Дневник', 'Статистика', 'Профиль'])
  await expect(page.getByText('Пока нет записей')).toBeVisible()
  await checkTelegramLayout(page)
  await checkReadOnlyGoals(page)
  await expect(page.getByText(/Овсянка|Кефир|Борщ/)).toHaveCount(0)
  await expect(page.getByText(/старт|\/start/i)).toHaveCount(0)
  await checkWidth(page)
  await openTab(page, 'Статистика')
  await checkTelegramLayout(page)
  await openTab(page, 'Профиль')
  await expect(page.getByText(city)).toBeVisible()
  await checkTelegramLayout(page)
  await expect(button(page, 'Калории и БЖУ')).toBeVisible()
  await expect(button(page, 'Создать ссылку')).toHaveCount(0)
  await expect(heading(page, 'Пригласить друга')).toHaveCount(0)
  await checkWidth(page)
  await openTab(page, 'Дневник')
  await button(page, 'Добавить еду').click()
  await expect(page.locator('body')).toHaveAttribute('data-chat', 'https://t.me/KcalDiaryBot')
  await expect(page.locator('body')).toHaveAttribute('data-closed', 'yes')
}

test('у допущенного участника автоматически сохраняется зона и работает переход к боту', async ({ page }) => {
  const login = page.waitForRequest('**/api/auth/telegram')
  const diary = page.waitForResponse('**/api/diary')
  await launch(page, signed(102))
  expect((await login).postDataJSON().timeZone).toBe('Europe/Moscow')
  const response = await diary
  expect(response.ok()).toBe(true)
  expect(await response.text()).not.toMatch(/Овсянка|Кефир|Борщ/)
  await checkMemberAccess(page, 'Москва')
})

test('при возврате в Telegram дневник обновляется, после сбоя можно повторить', async ({ page }) => {
  await launch(page, signed(102))
  await expect(page.getByText('Пока нет записей')).toBeVisible()
  await page.route('**/api/diary', route => route.fulfill({ status: 503, json: { error: 'server' } }), { times: 1 })
  await activate(page)
  await expect(page.getByRole('alert')).toContainText('Не удалось обновить')
  const retry = page.waitForResponse('**/api/diary')
  await button(page, 'Повторить').click()
  expect((await retry).ok()).toBe(true)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByText('Пока нет записей')).toBeVisible()
})

test('Авто следует теме Telegram, выбор из профиля сохраняется при новом запуске', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await launch(page, signed(102))
  await openTab(page, 'Профиль')
  const root = page.locator('html')
  await expect(themeOption(page, 'Авто')).toBeChecked()
  await expect(root).toHaveCSS('color-scheme', 'light')
  await telegramTheme(page, 'dark')
  await expect(root).toHaveCSS('color-scheme', 'dark')
  await themeOption(page, 'Светлая').click()
  await expect(themeOption(page, 'Светлая')).toBeChecked()
  await expect(root).toHaveCSS('color-scheme', 'light')
  await expect(root).toHaveAttribute('data-bottom', '#ffffff')
  await expect(root).toHaveAttribute('data-header', '#f5f6fb')
  await expect(root).toHaveAttribute('data-background', '#f5f6fb')
  await telegramTheme(page, 'light')
  await telegramTheme(page, 'dark')
  await expect(root).toHaveCSS('color-scheme', 'light')
  await themeOption(page, 'Тёмная').click()
  await expect(root).toHaveCSS('color-scheme', 'dark')
  await expect(root).toHaveAttribute('data-bottom', '#202335')
  await expect(root).toHaveAttribute('data-header', '#141521')

  // В новой вкладке доступен тот же localStorage, но нет состояния первой страницы.
  const reopened = await page.context().newPage()
  try {
    await launch(reopened, signed(103))
    await openTab(reopened, 'Профиль')
    await expect(themeOption(reopened, 'Авто')).toBeChecked()
    await expect(reopened.locator('html')).toHaveCSS('color-scheme', 'light')
    await launch(reopened, signed(102))
    await expect(heading(reopened, 'Сегодня')).toBeVisible()
    await expect(reopened.locator('html')).toHaveCSS('color-scheme', 'dark')
    await openTab(reopened, 'Профиль')
    await expect(themeOption(reopened, 'Тёмная')).toBeChecked()
    await themeOption(reopened, 'Авто').click()
    await expect(reopened.locator('html')).toHaveCSS('color-scheme', 'light')
  } finally { await reopened.close() }
})

test('переключение тем работает при недоступном хранилище браузера', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Доступ запрещён', 'SecurityError') },
    })
  })
  await launch(page, signed(102))
  await openTab(page, 'Профиль')
  await expect(themeOption(page, 'Авто')).toBeChecked()
  await themeOption(page, 'Тёмная').click()
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
  await themeOption(page, 'Светлая').click()
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
})

test('дневник группирует блюда по сообщениям и отделяет вчерашние записи от сегодняшних', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await launch(page, signed(103))
  await expect(page.locator('h1')).toHaveText('Сегодня')
  const breakfast = page.getByRole('button', { name: /Овсянка/i })
  const snack = page.getByRole('button', { name: /Кефир/i })
  const lunch = page.getByRole('button', { name: /Борщ/i })
  await expect(breakfast).toBeVisible()
  await expect(snack).toBeVisible()
  await expect(lunch).toHaveCount(0)
  await expect(page.locator('body')).toContainText('460')
  await expect(page.getByText('БЖУ известны не для всех блюд')).toBeVisible()
  await expect(page.getByRole('main').locator('.fiber')).toContainText(/5\s*\*?\s*г/)
  const banana = page.getByText('Банан', { exact: true })
  await expect(banana).toBeHidden()
  await breakfast.click()
  await expect(banana).toBeVisible()
  await expect(page.getByRole('listitem').getByText('Овсянка', { exact: true })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'Овсянка' })).toContainText('Клетчатка 5 г')
  await checkWidth(page)
  await breakfast.click()
  await expect(banana).toBeHidden()

  await checkReadOnlyGoals(page)
  await button(page, 'Предыдущий день').click()
  await expect(page.locator('h1')).toHaveText('Дневник')
  await expect(lunch).toBeVisible()
  await expect(button(page, 'Добавить еду')).toHaveCount(0)
  await expect(breakfast).toHaveCount(0)
  await expect(snack).toHaveCount(0)
  await checkWidth(page)
  await openTab(page, 'Статистика')
  await expect(page.getByText('В среднем', { exact: false })).toContainText('310 ккал')
  await checkWidth(page)
  await page.getByRole('button', { name: /, 310 ккал/ }).click()
  await expect(heading(page, 'Дневник')).toBeVisible()
  await expect(lunch).toBeVisible()
  await button(page, 'К сегодняшнему дню').click()
  await expect(page.locator('h1')).toHaveText('Сегодня')
  await expect(snack).toBeVisible()
  await expect(lunch).toHaveCount(0)
})

test('цели из профиля сохраняются после входа и учитывают неполные данные о жирах', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await launch(page, signed(103))
  await openGoals(page)
  const kcal = page.getByLabel('Калории', { exact: true })
  const protein = page.getByLabel('Белки', { exact: true })
  const fat = page.getByLabel('Жиры', { exact: true })
  const carbs = page.getByLabel('Углеводы', { exact: true })
  const fiber = page.getByLabel('Клетчатка', { exact: true })
  const steps = page.getByLabel('Шаги', { exact: true })
  await kcal.fill('100000')
  await button(page, 'Сохранить').click()
  await expect(page.getByRole('alert')).toContainText('Введите целое число')
  await kcal.fill('1800')
  await protein.fill('120')
  await fat.fill('70')
  await carbs.fill('200')
  await fiber.fill('30')
  await steps.fill('8500')
  await submitGoals(page)
  await openTab(page, 'Дневник')
  const ring = page.locator('.progress-ring')
  await expect(ring).toContainText(/1\s?800/)
  await checkReadOnlyGoals(page)

  await launch(page, signed(103))
  await expect(ring).toContainText(/1\s?800/)
  const proteins = page.locator('.nutrients .protein')
  const fats = page.locator('.nutrients .fat')
  const carbohydrates = page.locator('.nutrients .carbs')
  await expect(proteins).toContainText(/15\s*\/\s*120\s*г/)
  await expect(proteins).toContainText(/Осталось\s*105\s*г/)
  await expect(proteins.locator('.track')).toBeVisible()
  await expect(carbohydrates).toContainText(/69\s*\/\s*200\s*г/)
  await expect(carbohydrates).toContainText(/Осталось\s*131\s*г/)
  await expect(carbohydrates.locator('.track')).toBeVisible()
  await expect(fats.locator('.track')).toHaveCount(0)
  await expect(fats).not.toContainText('Осталось')
  await checkWidth(page)

  await openGoals(page)
  await expect(fat).toHaveValue('70')
  await expect(fiber).toHaveValue('30')
  await expect(steps).toHaveValue('8500')
  await protein.fill('')
  await submitGoals(page)
  await openTab(page, 'Дневник')
  await expect(proteins.locator('.track')).toHaveCount(0)
  await expect(proteins).not.toContainText('Осталось')
  await expect(ring).toContainText(/1\s?800/)
  await expect(carbohydrates).toContainText(/Осталось\s*131\s*г/)

  await openGoals(page)
  await kcal.fill('')
  await submitGoals(page)
  await launch(page, signed(103))
  await expect(carbohydrates).toContainText(/Осталось\s*131\s*г/)
  await expect(proteins.locator('.track')).toHaveCount(0)
  await expect(ring).toHaveCount(0)
  await openGoals(page)
  await expect(fat).toHaveValue('70')
  await expect(fiber).toHaveValue('30')
  await expect(steps).toHaveValue('8500')
  await submitGoals(page, 'Убрать все цели')
  await openTab(page, 'Дневник')
  await expect(ring).toHaveCount(0)
  await expect(page.locator('.nutrients .track')).toHaveCount(0)
  await openGoals(page)
  await expect(fiber).toHaveValue('')
  await expect(steps).toHaveValue('')
  await expect(button(page, 'Убрать все цели')).toHaveCount(0)
})

test('при ошибке сохранения цель остаётся в форме и можно повторить', async ({ page }) => {
  await launch(page, signed(102))
  await openGoals(page)
  const protein = page.getByLabel('Белки', { exact: true })
  const kcal = page.getByLabel('Калории', { exact: true })
  await protein.fill('10000')
  await button(page, 'Сохранить').click()
  await expect(page.getByRole('alert')).toContainText('Введите целое число')
  await protein.fill('')
  await kcal.fill('2050')
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/diary/goal', async route => {
    await pending
    await route.fulfill({ status: 503, json: { error: 'server' } })
  }, { times: 1 })
  const request = page.waitForRequest('**/api/diary/goal')
  await button(page, 'Сохранить').click()
  await request
  await page.evaluate(() => window.dispatchEvent(new Event('telegram-back')))
  await expect(page.locator('.sheet').getByRole('button', { name: 'Закрыть' })).toBeDisabled()
  release()
  await expect(page.getByRole('alert')).toContainText('Не удалось сохранить')
  await expect(kcal).toHaveValue('2050')
  await submitGoals(page)
  await openTab(page, 'Дневник')
  await expect(page.getByText(/Осталось/)).toContainText(/2\s?050/)
  await expect(page.locator('.nutrients .track')).toHaveCount(0)
  await openGoals(page)
  await submitGoals(page, 'Убрать все цели')
  await openTab(page, 'Дневник')
  await expect(page.locator('.progress-ring')).toHaveCount(0)
})

test('в профиле можно скрыть один или все показатели и вернуть их после нового входа', async ({ page }) => {
  const metrics = {
    Калории: '.day-card .energy', Белки: '.nutrients .protein', Жиры: '.nutrients .fat',
    Углеводы: '.nutrients .carbs', Клетчатка: '.fiber', Шаги: '.steps', Вес: '.weight-row',
  }
  const checkbox = (name: string) => page.getByRole('checkbox', { name, exact: true })
  async function openSettings() {
    await openTab(page, 'Профиль')
    await button(page, 'Показатели на экране').click()
    await expect(page.getByRole('checkbox')).toHaveCount(7)
  }
  async function saveSettings() {
    const saved = page.waitForResponse('**/api/diary/visibility')
    await button(page, 'Сохранить').click()
    expect((await saved).ok()).toBe(true)
    await expect(page.getByRole('checkbox')).toHaveCount(0)
    await openTab(page, 'Дневник')
  }
  async function checkMetrics(hidden: string[]) {
    await expect(page.getByText('Пока нет записей')).toBeVisible()
    for (const [name, selector] of Object.entries(metrics)) {
      await expect(page.getByRole('main').locator(selector), name).toBeVisible({ visible: !hidden.includes(name) })
    }
    await expect(button(page, 'Добавить еду')).toBeVisible()
  }

  await launch(page, signed(104))
  await checkMetrics([])
  await openSettings()
  const names = Object.keys(metrics)
  for (const name of names) await expect(checkbox(name)).toBeChecked()
  await checkbox('Белки').uncheck()
  await saveSettings()
  await checkMetrics(['Белки'])

  await openSettings()
  await expect(checkbox('Белки')).not.toBeChecked()
  for (const name of names) await checkbox(name).uncheck()
  await saveSettings()
  await checkMetrics(names)
  await launch(page, signed(104))
  await checkMetrics(names)
  await openSettings()
  for (const name of names) {
    await expect(checkbox(name)).not.toBeChecked()
    await checkbox(name).check()
  }
  await saveSettings()
  await checkMetrics([])
})

test('шаги можно записать и исправить за выбранную дату независимо от других дней', async ({ page }) => {
  const card = page.getByRole('main').locator('.steps')
  async function saveSteps(day: string, steps: number) {
    await button(page, 'Записать шаги').click()
    await page.getByLabel('Шаги за день', { exact: true }).fill(String(steps))
    const saved = page.waitForResponse('**/api/diary/steps')
    await button(page, 'Сохранить').click()
    const response = await saved
    expect(response.ok()).toBe(true)
    expect(response.request().method()).toBe('POST')
    expect(response.request().postDataJSON()).toEqual({ day, steps })
    await expect(button(page, 'Сохранить')).toBeHidden()
  }

  const diary = page.waitForResponse('**/api/diary')
  await launch(page, signed(105))
  const { today, days }: Diary = await (await diary).json()
  const yesterday = days.at(-2)!.day
  await saveSteps(today, 4321)
  await expect(card).toContainText(/4\s?321/)
  await button(page, 'Предыдущий день').click()
  await expect(page.locator('h1')).toHaveText('Дневник')
  await saveSteps(yesterday, 1234)
  await expect(card).toContainText(/1\s?234/)
  await saveSteps(yesterday, 2345)
  await expect(card).toContainText(/2\s?345/)
  await button(page, 'Следующий день').click()
  await expect(card).toContainText(/4\s?321/)

  await launch(page, signed(105))
  await expect(card).toContainText(/4\s?321/)
  await button(page, 'Предыдущий день').click()
  await expect(card).toContainText(/2\s?345/)
})

test('приглашение открывает Mini App, после принятия сразу доступен чат', async ({ page, browser }) => {
  await launch(page, signed(101))
  await openTab(page, 'Профиль')
  await button(page, 'Создать ссылку').click()
  const address = new URL(await page.getByLabel('Ссылка на приглашение').inputValue())
  expect(address.pathname).toBe('/KcalDiaryBot')
  const code = address.searchParams.get('startapp')!
  expect(code).toMatch(/^join_/)
  const guest = await browser.newPage({ baseURL: page.url(), timezoneId: 'Asia/Barnaul', viewport: { width: 320, height: 640 } })
  try {
    await launch(guest, signed(203, code))
    await expect(guest).toHaveTitle('Дневник калорий')
    await expect(heading(guest, 'Вас пригласили вести дневник')).toBeVisible()
    await expect(guest.locator('header.brand')).toHaveCount(0)
    await expect(guest.getByText(/^Барнаул ·/)).toBeVisible()
    await expect(button(guest, 'Профиль')).toHaveCount(0)
    const diary = guest.waitForResponse('**/api/diary')
    await button(guest, 'Принять приглашение').click()
    expect((await diary).ok()).toBe(true)
    await expect(heading(guest, 'Какая у вас цель?')).toBeVisible()
    await button(guest, 'Пропустить').click()
    await expect(heading(guest, 'Какая у вас цель?')).toHaveCount(0)
    await checkMemberAccess(guest, 'Барнаул')
    await launch(page, signed(101))
    await openTab(page, 'Профиль')
    await expect(button(page, 'Создать ссылку')).toBeVisible()
    await expect(page.getByText('ID 203')).toBeVisible()
    await button(page, 'Закрыть доступ').click()
    await expect(page.locator('.van-dialog')).toBeVisible()
    await page.evaluate(() => window.dispatchEvent(new Event('telegram-back')))
    await expect(page.locator('.van-dialog')).toBeHidden()
    await expect(heading(page, 'Профиль')).toBeVisible()
    await button(page, 'Закрыть доступ').click()
    await page.locator('.van-dialog').getByText('Закрыть доступ', { exact: true }).click()
    await expect(page.getByText('ID 203')).toHaveCount(0)
    await activate(guest)
    await expect(heading(guest, 'Нужно приглашение')).toBeVisible()
    await expect(guest.getByRole('navigation')).toHaveCount(0)
    await launch(guest, signed(203, code))
    await expect(heading(guest, 'Ссылка недоступна')).toBeVisible()
  } finally { await guest.close() }
})

test('открытие вне Telegram или без разрешения не выдаёт профиль', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await launch(page, '')
  await expect(heading(page, 'Откройте в Telegram')).toBeVisible()
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light')
  await launch(page, 'fake')
  await expect(heading(page, 'Нужен повторный вход')).toBeVisible()
  await launch(page, signed(19004))
  await expect(heading(page, 'Нужно приглашение')).toBeVisible()
  await expect(button(page, 'Перейти в чат')).toHaveCount(0)
  await expect(button(page, 'Добавить еду')).toHaveCount(0)
  await expect(button(page, 'Профиль')).toHaveCount(0)
})

test('сравнение режимов, длительная цель по весу и выбор БЖУ переживают удаление анкеты', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 750 })
  await launch(page, signed(113))
  await enterAnswers(page)
  const choices = page.getByRole('group', { name: 'Режим питания' })
  expect(await choices.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await expect(button(page, 'Набрать вес')).toBeInViewport()
  for (const [label, expected] of [['Снизить вес', /2\s?150/], ['Поддерживать вес', /2\s?390/], ['Набрать вес', /2\s?630/]] as const) {
    await expect(choices.getByRole('button', { name: label })).toContainText(expected)
  }
  await page.getByLabel('Запомнить параметры', { exact: true }).check()
  await page.getByLabel('Записать вес за сегодня', { exact: true }).check()
  await button(page, 'Применить с сегодняшнего дня').click()
  await expect(page.locator('.goals-flow')).toHaveCount(0)
  await openTab(page, 'Профиль')
  await button(page, 'Калории и БЖУ').click()
  await button(page, 'Пересчитать').click()
  await expect(page.getByLabel('Желаемый вес', { exact: true })).toHaveValue('72,0')
  await button(page, 'Далее').click()
  await button(page, 'Рассчитать').click()
  await button(page, 'Набрать вес').click()
  await expect(page.getByText(/разные направления/)).toBeVisible()
  await button(page, 'Поддерживать вес').click()
  await expect(page.locator('.goal-card')).toContainText(/2\s?390/)
  await expect(page.locator('.goal-card')).toContainText(/Сейчас 2\s?150/)
  const ready = page.waitForResponse('**/api/diary')
  await button(page, 'Применить с сегодняшнего дня').click()
  const keep: Diary = await (await ready).json()
  expect(keep.plan.settings).toEqual({ mode: 'keep', calorieSource: 'dri2023-v1', ratios: { protein: 200, fat: 300, carbs: 500 } })
  expect(keep.plan.start).toEqual({ day: keep.today, weightG: 78000 })
  expect(keep.plan.targetG).toBe(72000)
  await button(page, 'Параметры расчёта').click()
  await button(page, 'Удалить анкету').click()
  const after = page.waitForResponse('**/api/diary')
  await button(page, 'Подтвердить удаление').click()
  const refreshed: Diary = await (await after).json()
  expect(refreshed.plan).toMatchObject({ start: keep.plan.start, targetG: 72000, hasAnswers: false, settings: keep.plan.settings })
  expect(refreshed.goal).toBe(2390)
})

test('настройка долей и собственных калорий остаётся черновиком до подтверждения', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await launch(page, signed(114))
  await telegramTheme(page, 'dark')
  await enterAnswers(page)
  const writes: unknown[] = []
  page.on('request', request => { if (request.url().endsWith('/api/diary/goal')) writes.push(request.postDataJSON()) })
  await button(page, 'Изменить калории и БЖУ').click()
  await expect(button(page, 'Проценты')).toHaveAttribute('aria-pressed', 'true')
  await page.getByLabel('Калории', { exact: true }).fill('1800')
  await page.getByLabel('Белки', { exact: true }).fill('20,5')
  await button(page, 'Применить к расчёту').click()
  await expect(page.getByRole('alert')).toContainText('0,5%')
  await page.getByLabel('Углеводы', { exact: true }).fill('49.5')
  await button(page, 'Применить к расчёту').click()
  await expect(page.locator('.goal-card')).toContainText(/1\s?800/)
  await expect(page.locator('.goal-card')).toContainText('92 г')
  await page.evaluate(() => window.dispatchEvent(new Event('telegram-back')))
  await button(page, 'Рассчитать').click()
  await expect(page.locator('.goal-card')).toContainText(/1\s?800/)
  expect(writes).toEqual([])
  await button(page, 'Применить с сегодняшнего дня').click()
  await expect(page.locator('.goals-flow')).toHaveCount(0)
  expect(writes).toEqual([expect.objectContaining({
    goal: 1800, settings: { mode: 'lose', calorieSource: 'manual', ratios: { protein: 205, fat: 300, carbs: 495 } },
  })])
  await launch(page, signed(114))
  await openGoals(page)
  await expect(page.getByLabel('Белки', { exact: true })).toHaveValue('20,5')
  await page.getByLabel('Калории', { exact: true }).fill('2000')
  await expect(page.locator('label[for="goal-protein"]')).toContainText('103 г')
  await button(page, 'Граммы').click()
  for (const [label, value] of Object.entries({ Калории: '1800', Белки: '75', Жиры: '50', Углеводы: '188' })) {
    await page.getByLabel(label, { exact: true }).fill(value)
  }
  await expect(page.getByText(/на 298 ккал/)).toBeVisible()
  await button(page, 'Пересчитать по долям').click()
  await button(page, 'Граммы').click()
  await expect(page.getByLabel('Белки', { exact: true })).toHaveValue('75')
  await button(page, 'Оставить мои значения').click()
  await submitGoals(page)
  await openGoals(page)
  await expect(button(page, 'Граммы')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByLabel('Углеводы', { exact: true })).toHaveValue('188')
  await checkWidth(page)
})

test('достижение цели предлагает поддержание и оставляет решение человеку', async ({ page }) => {
  await launch(page, signed(115))
  await enterAnswers(page)
  await page.getByLabel('Запомнить параметры', { exact: true }).check()
  await page.getByLabel('Записать вес за сегодня', { exact: true }).check()
  await button(page, 'Применить с сегодняшнего дня').click()
  await button(page, 'Записать вес за выбранный день').click()
  await page.getByLabel('Вес, кг', { exact: true }).fill('72')
  await button(page, 'Обновить вес').click()
  await button(page, 'Рассчитать поддержание').click()
  await expect(page.getByLabel('Вес', { exact: true })).toHaveValue('72,0')
  await expect(button(page, 'Поддерживать вес')).toBeVisible()
  await button(page, 'Закрыть').click()
  await expect(page.locator('.progress-ring')).toContainText(/2\s?150/)
})

test('семь, тридцать и девяносто дней используют историю норм в обеих темах', async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 830 })
  await launch(page, signed(110))
  await openTab(page, 'Статистика')
  for (const period of [30, 90, 7]) {
    const next = page.waitForResponse('**/api/diary')
    await button(page, period + ' дней').click()
    const diary: Diary = await (await next).json()
    expect(diary.days).toHaveLength(period)
    expect(diary.days.at(-2)?.goal).toBe(2200)
    expect(diary.days.at(-3)?.goal).toBeNull()
    await expect(page.getByText(/200 из 2\s?200 ккал/)).toBeVisible()
    await telegramTheme(page, period === 90 ? 'dark' : 'light')
    await checkWidth(page)
  }
})
