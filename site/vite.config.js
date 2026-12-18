import { defineConfig } from 'vite'
import { resolve } from 'path'
const pages = ['index', 'create', 'currency', 'town', 'docs', 'forum', 'payouts', 'chat', 'profile', 'pay', 'cash', '404']
export default defineConfig({
  build: { rollupOptions: { input: Object.fromEntries(pages.map((p) => [p, resolve(__dirname, `${p}.html`)])) } },
  server: { proxy: { '/api': 'http://127.0.0.1:3630', '/m/': 'http://127.0.0.1:3630' } },
})
