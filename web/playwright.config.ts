import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  webServer: {
    command: 'node --import ../scripts/setup-tests.ts e2e/serve.mjs',
    url: 'http://127.0.0.1:13082',
    reuseExistingServer: false,
  },
  use: {
    baseURL: 'http://127.0.0.1:13082',
    browserName: 'chromium', locale: 'ru-RU', timezoneId: 'Europe/Moscow',
    viewport: { width: 390, height: 844 }, contextOptions: { reducedMotion: 'reduce' },
  },
  timeout: 15_000,
  workers: 2,
})
