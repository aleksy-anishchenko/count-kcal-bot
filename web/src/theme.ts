import { ref, watch, watchEffect } from 'vue'

interface TelegramHost {
  initData?: string
  initDataUnsafe?: { user?: { id?: number } }
  isVersionAtLeast?(version: string): boolean
  setHeaderColor?(color: string): void
  setBackgroundColor?(color: string): void
  setBottomBarColor?(color: string): void
  openTelegramLink?(url: string): void
  close?(): void
  colorScheme?: string
  themeParams?: Record<string, string>
  onEvent?: (event: string, handler: () => void) => void
  offEvent?: (event: string, handler: () => void) => void
  BackButton?: { show(): void; hide(): void; onClick(fn: () => void): void; offClick?(fn: () => void): void }
  ready?(): void
}

export const host = (window as Window & { Telegram?: { WebApp?: TelegramHost } }).Telegram?.WebApp
const prefersDark = matchMedia('(prefers-color-scheme: dark)')
type Theme = 'light' | 'dark' | 'system'
export const theme = ref<Theme>('system')

function rememberTheme() {
  // ID здесь разделяет только местные настройки оформления. Доступ проверяет сервер.
  const account = host?.initDataUnsafe?.user?.id
  const key = 'kcal-diary:theme:' + (Number.isSafeInteger(account) ? account : 'device')
  try {
    const saved = localStorage.getItem(key)
    if (saved === 'dark' || saved === 'light') theme.value = saved
  } catch {
    // В некоторых WebView хранилище отключено. Переключатель работает до закрытия страницы.
  }
  watch(theme, value => {
    try {
      if (value === 'system') localStorage.removeItem(key)
      else localStorage.setItem(key, value)
    } catch { /* Выбор остаётся в памяти. */ }
  })
}

// При сборке CSS белый, например, сокращается до #fff. Telegram ожидает шесть цифр.
function panelColor(value: string) {
  return value.trim().replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i, '#$1$1$2$2$3$3')
}

function setTelegramColors(page: string, surface: string) {
  if (!host?.initData || !host.isVersionAtLeast) return
  try {
    if (host.isVersionAtLeast('6.1')) host.setBackgroundColor?.(page)
    if (host.isVersionAtLeast('6.9')) host.setHeaderColor?.(page)
    if (host.isVersionAtLeast('7.10')) host.setBottomBarColor?.(surface)
  } catch { /* Если клиент не поддерживает окраску панелей, оставляем его цвета. */ }
}

export function installTheme() {
  if (import.meta.env.MODE !== 'demo') rememberTheme()
  const apply = () => {
    const useHost = theme.value === 'system'
    const dark = useHost ? (host?.colorScheme ? host.colorScheme === 'dark' : prefersDark.matches) : theme.value === 'dark'
    const root = document.documentElement
    root.classList.toggle('van-theme-dark', dark)
    root.style.colorScheme = dark ? 'dark' : 'light'
    const vars: Record<string, string> = { bg_color: '--surface', secondary_bg_color: '--page', text_color: '--ink', hint_color: '--muted' }
    for (const [key, name] of Object.entries(vars)) {
      root.style.setProperty(name, useHost ? host?.themeParams?.[key] ?? null : null)
    }
    const style = getComputedStyle(root)
    const page = panelColor(style.getPropertyValue('--page'))
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', page)
    setTelegramColors(page, panelColor(style.getPropertyValue('--surface')))
  }
  watchEffect(apply)
  prefersDark.addEventListener('change', apply)
  host?.onEvent?.('themeChanged', apply)
  host?.ready?.()
}
