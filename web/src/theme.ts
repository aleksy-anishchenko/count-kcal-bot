import { ref, watchEffect } from 'vue'

interface TelegramHost {
  initData?: string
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
export const theme = ref<'light' | 'dark' | 'system'>('system')

export function installTheme() {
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
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--page').trim())
  }
  watchEffect(apply)
  prefersDark.addEventListener('change', apply)
  host?.onEvent?.('themeChanged', apply)
  host?.ready?.()
}
