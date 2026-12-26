import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig(({ mode }) => ({
  plugins: [vue(), tailwindcss(), ...(mode === 'demo' ? [viteSingleFile()] : [{
    name: 'telegram-web-app',
    transformIndexHtml(html: string) {
      return html.replace('<head>', '<head><script src="https://telegram.org/js/telegram-web-app.js?65"></script>')
    },
  }])],
  build: { outDir: mode === 'demo' ? 'dist-demo' : 'dist' },
  test: { include: ['src/**/*.spec.ts'], environment: 'node' },
}))
