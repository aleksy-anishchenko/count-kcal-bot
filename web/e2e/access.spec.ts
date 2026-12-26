import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const url = pathToFileURL(resolve('dist-demo/index.html')).href
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const nav = (page: Page, name: string) => page.getByRole('navigation').getByText(name)
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const confirmButton = (page: Page, name: string) => page.locator('.van-dialog').getByText(name, { exact: true })

async function createLink(page: Page) {
  await button(page, 'Создать ссылку').click()
  await button(page, 'Создать приглашение').click()
  return page.getByLabel('Ссылка на приглашение').inputValue()
}

test('поиск, пустое состояние, отмена и повторная выдача доступа', async ({ page }) => {
  await page.goto(url)
  const search = page.getByPlaceholder('Имя, @ник или ID')
  await search.fill('никого')
  await expect(heading(page, 'Никого не нашли')).toBeVisible()
  await button(page, 'Сбросить фильтры').click()
  for (const q of ['Ковалев', '810000003', '@MAX_K']) {
    await search.fill(q)
    await expect(page.locator('.person')).toHaveCount(1)
    await expect(page.locator('.person')).toContainText('Максим Ковалёв')
  }
  await button(page, 'Активные 1').click()
  await page.locator('.person').click()
  await expect(page.getByText(/Барнаул ·/)).toBeVisible()
  await button(page, 'Заблокировать').click()
  await confirmButton(page, 'Отмена').click()
  await button(page, 'Закрыть').click()
  await expect(search).toHaveValue('@MAX_K')
  await expect(button(page, 'Активные 1')).toHaveAttribute('aria-pressed', 'true')
  await page.locator('.person').click()
  await button(page, 'Заблокировать').click()
  await confirmButton(page, 'Заблокировать').click()
  await button(page, 'В блоке 1').click()
  await page.locator('.person').click()
  await button(page, 'Разблокировать').click()
  await confirmButton(page, 'Разблокировать').click()
  await expect(button(page, 'В блоке 0')).toBeVisible()
  await page.reload()
  await expect(page.locator('.person').filter({ hasText: 'Максим' })).toContainText('Активен')
})

test.describe('Часовой пояс устройства', () => {
  // Часовой пояс задаёт одна сессия Chromium, чтобы менять его в пределах одной вкладки.
  test.use({ timezoneId: '' })

  test('приглашение открывает доступ без настройки часов, ручной выбор сохраняется при переезде', async ({ page }) => {
    const device = await page.context().newCDPSession(page)
    await device.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Moscow' })
    await page.goto(url)
    const address = await createLink(page)
    expect(address).toMatch(/#\/join\/[a-f0-9-]+$/)
    await page.getByText('Открыть как гость').click()
    await expect(heading(page, 'Вас пригласили вести дневник')).toBeVisible()
    await expect(nav(page, 'Люди')).toHaveCount(0)
    await button(page, 'Принять приглашение').click()
    await expect(heading(page, 'Доступ открыт')).toBeVisible()
    await expect(page).toHaveURL(/#\/join$/)
    await expect(page.getByText('Часовой пояс устройства')).toBeVisible()
    await expect(page.getByText(/Москва ·/)).toBeVisible()
    await expect(page.getByText(/Теперь можно написать боту/)).toBeVisible()
    await expect(button(page, 'Готово')).toHaveCount(0)
    await device.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Berlin' })
    await page.reload()
    await expect(page.getByText(/Берлин ·/)).toBeVisible()
    await nav(page, 'Настройки').click()
    await page.getByText(/Берлин ·/).click()
    await page.getByPlaceholder('Город или Asia/Barnaul').fill('барн')
    await page.getByText('Барнаул', { exact: true }).click()
    await expect(page.getByText(/Барнаул ·/)).toBeVisible()
    await device.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Omsk' })
    await page.reload()
    await expect(page.getByText(/Барнаул ·/)).toBeVisible()
    await page.getByText(/Барнаул ·/).click()
    await page.getByText('Автоматически', { exact: true }).click()
    await expect(page.getByRole('main').getByText(/Омск ·/)).toBeVisible()
    await expect(nav(page, 'Люди')).toHaveCount(0)
    await page.goto(address)
    await expect(heading(page, 'Ссылка уже использована')).toBeVisible()
    await nav(page, 'Настройки').click()
    await button(page, 'Владелец').click()
    await expect(page.locator('.person').filter({ hasText: 'Саша Белова' })).toContainText('Активен')
  })
})

test('отзыв, устаревшие и неизвестные приглашения', async ({ page }) => {
  await page.goto(url)
  const address = await createLink(page)
  await page.getByText('Все приглашения').click()
  await button(page, 'Отозвать').click()
  await confirmButton(page, 'Отозвать').click()
  await expect(page.getByText(/Отозвана ·/)).toBeVisible()
  await page.goto(address)
  await expect(heading(page, 'Приглашение отозвано')).toBeVisible()
  await page.goto(url + '#/join/demo-expired')
  await expect(heading(page, 'Срок ссылки истёк')).toBeVisible()
  await page.goto(url + '#/join/missing')
  await expect(heading(page, 'Ссылка не найдена')).toBeVisible()
})

test('заявка от гостя, рассмотрение и сброс демо', async ({ page }) => {
  await page.goto(url)
  await nav(page, 'Настройки').click()
  await button(page, 'Гость').click()
  await button(page, 'Запросить доступ').click()
  await expect(heading(page, 'Заявка отправлена')).toBeVisible()
  await nav(page, 'Настройки').click()
  await button(page, 'Владелец').click()
  await nav(page, 'Заявки').click()
  await expect(page.locator('article')).toHaveCount(3)
  await page.locator('article').filter({ hasText: 'Саша Белова' }).getByText('Одобрить').click()
  await expect(page.locator('article')).toHaveCount(2)
  await button(page, 'Отклонить').first().click()
  await confirmButton(page, 'Отклонить').click()
  await expect(page.locator('article')).toHaveCount(1)
  await button(page, 'Одобрить').click()
  await expect(heading(page, 'Все заявки рассмотрены')).toBeVisible()
  await nav(page, 'Настройки').click()
  await button(page, 'Гость').click()
  await expect(heading(page, 'Доступ открыт')).toBeVisible()
  await expect(page.getByText('Часовой пояс устройства')).toBeVisible()
  await expect(page.getByText(/Москва ·/)).toBeVisible()
  await nav(page, 'Настройки').click()
  await button(page, 'Сбросить демо').click()
  await confirmButton(page, 'Сбросить').click()
  await expect(button(page, 'Все 8')).toBeVisible()
})

test('участнику недоступен список даже по прямой ссылке, роль сохраняется в этой вкладке', async ({ page }) => {
  await page.goto(url)
  await nav(page, 'Настройки').click()
  await button(page, 'Участник').click()
  await expect(page.getByRole('main').getByText('Анна Соколова')).toBeVisible()
  await page.goto(url + '#/users')
  await expect(page).toHaveURL(/#\/settings$/)
  await page.reload()
  await expect(page.getByRole('main').getByText('Анна Соколова')).toBeVisible()
  await expect(nav(page, 'Люди')).toHaveCount(0)
})

test('смена цветов Telegram и учёт безопасных отступов', async ({ page }) => {
  await page.addInitScript(() => {
    const app = {
      colorScheme: 'light', themeParams: { bg_color: '#f0f3ff' },
      onEvent(name: string, handler: () => void) {
        window.addEventListener(name, () => {
          app.colorScheme = 'dark'
          app.themeParams.bg_color = '#21243a'
          handler()
        })
      },
    }
    Object.assign(window, { Telegram: { WebApp: app } })
  })
  await page.goto(url)
  await expect(button(page, 'Все 8')).toBeVisible()
  const bar = page.getByRole('navigation')
  await expect(bar).toHaveCSS('background-color', 'rgb(240, 243, 255)')
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--tg-content-safe-area-inset-bottom', '21px')
    window.dispatchEvent(new Event('themeChanged'))
  })
  await expect(bar).toHaveCSS('padding-bottom', '21px')
  await expect(bar).toHaveCSS('background-color', 'rgb(33, 36, 58)')
  await expect(page.locator('html')).toHaveClass(/van-theme-dark/)
})

test('ошибка хранилища и восстановление', async ({ page }) => {
  await page.goto(url)
  await expect(heading(page, 'Пользователи')).toBeVisible()
  await page.evaluate(() => localStorage.setItem('kcal-demo-directory-v1', '{}'))
  await page.reload()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.evaluate(() => localStorage.removeItem('kcal-demo-directory-v1'))
  await button(page, 'Повторить').click()
  await expect(button(page, 'Все 8')).toBeVisible()
})

for (const width of [320, 390, 430, 1200]) {
  test('светлая и тёмная тема, поиск с уменьшением высоты окна на ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 770 })
    await page.goto(url)
    await expect(page).toHaveTitle('Дневник калорий')
    const header = page.getByRole('banner')
    await expect(header.getByText('Дневник калорий', { exact: true })).toBeVisible()
    expect(await header.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(button(page, 'Все 8')).toBeVisible()
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await fits()
    await nav(page, 'Настройки').click()
    await button(page, 'Тёмная').click()
    await expect(page.locator('html')).toHaveClass(/van-theme-dark/)
    await fits()
    await nav(page, 'Люди').click()
    await page.getByPlaceholder('Имя, @ник или ID').fill('Анна')
    await page.setViewportSize({ width, height: 390 })
    await expect(page.locator('.person')).toHaveCount(1)
    await page.locator('.person').click()
    await button(page, 'Закрыть').click()
    await fits()
    await expect(page.getByPlaceholder('Имя, @ник или ID')).toHaveValue('Анна')
  })
}
