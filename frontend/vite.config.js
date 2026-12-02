import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Nazwa aplikacji w jednym miejscu: app.config.json → tytuł strony, manifest PWA, teksty (src/lib/config.js).
const app = JSON.parse(readFileSync(new URL('./app.config.json', import.meta.url), 'utf8'))
// Manifest w obu językach: manifest.json (pl, domyślny) i manifest.en.json – ten sam id/start_url (jedna aplikacja),
// różni się tylko opis i `lang`; src/i18n/index.js podmienia <link rel="manifest"> wg języka interfejsu.
const LANGS = ['pl', 'en']
const manifest = (lang = 'pl') => JSON.stringify({
  name: app.name, short_name: app.name, description: app.description[lang] || app.description.pl, lang,
  // ścieżki względne: aplikacja działa pod dowolną podścieżką (np. /fit/) bez zmian w budowie
  id: './', start_url: './', scope: './', display: 'standalone', orientation: 'portrait',
  background_color: '#000000', theme_color: '#000000',
  icons: [
    { src: 'fit-icon-180.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
    { src: 'fit-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'fit-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'fit-icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ]
}, null, 2)
const appName = {
  name: 'fit-app-name',
  transformIndexHtml: html => html.replaceAll('%APP_NAME%', app.name).replaceAll('%APP_DESCRIPTION%', app.description.en || app.description.pl),
  configureServer(server) { server.middlewares.use((req, res, next) => { const m = /\/manifest(?:\.(\w+))?\.json(\?|$)/.exec(req.url); if (!m) return next(); res.setHeader('Content-Type', 'application/manifest+json'); res.end(manifest(m[1] || 'pl')) }) },
  generateBundle() { for (const l of LANGS) this.emitFile({ type: 'asset', fileName: l === 'pl' ? 'manifest.json' : `manifest.${l}.json`, source: manifest(l) }) }
}

// OpenFIT – front PWA (agent C). API tylko lokalnie (127.0.0.1); w trybie atrapy
// (VITE_MOCK=1) front nie potrzebuje serwera – odpowiada src/mock/.
// Podścieżka (https://fit.example.com/fit/): BASE_PATH ustawia `base` Vite, domyślnie /fit – jak w
// fundamencie (Dockerfile, nginx). BASE_PATH=. daje budowę względną (aplikacja iOS / Capacitor – agent D).
// Kod bierze prefiks z import.meta.env.BASE_URL (API, service worker); manifest i ikony są względne.
const raw = process.env.BASE_PATH ?? '/fit'
const BASE = raw === '.' || raw === './' ? './' : ('/' + String(raw).replace(/^\/+|\/+$/g, '') + '/').replace(/\/+/g, '/')
// Dev: proxy do openfit-web (127.0.0.1:18795 obsługuje /fit/api/…)
const backend = process.env.FIT_API || 'http://127.0.0.1:18795'

// Service worker dostaje znacznik budowy (hash index.html) i listę plików powłoki – nowa budowa
// = nowa pamięć podręczna, stara usuwana przy aktywacji (wzór sw-stamp z Habcore Gym).
let outDir = fileURLToPath(new URL('./dist/', import.meta.url))
let shell = []
const swStamp = {
  name: 'fit-sw-stamp',
  apply: 'build',
  configResolved(config) { outDir = resolve(config.root, config.build.outDir) },
  generateBundle(_, bundle) {
    shell = Object.keys(bundle).filter(f => /\.(js|css|woff2|png|ico|svg|wasm)$/.test(f)).map(f => './' + f)
  },
  closeBundle() {
    const html = join(outDir, 'index.html'), sw = join(outDir, 'sw.js')
    if (!existsSync(html) || !existsSync(sw)) return
    const stamp = createHash('sha256').update(readFileSync(html)).digest('hex').slice(0, 10)
    writeFileSync(sw, readFileSync(sw, 'utf8')
      .replace('__BUILD__', stamp)
      .replace('/*SHELL*/[]', JSON.stringify(shell)))
  }
}

export default defineConfig({
  base: BASE,
  plugins: [react(), appName, swStamp],
  server: {
    host: '127.0.0.1',
    port: 5175,
    proxy: process.env.VITE_MOCK || BASE === './' ? undefined : { [BASE + 'api']: backend, [BASE + 'health']: backend }
  },
  preview: { host: '127.0.0.1', port: 4174 },
  build: { target: 'es2022', sourcemap: false },
  test: {
    environment: 'happy-dom',
    setupFiles: ['./src/test-setup.js'],
    include: ['src/**/*.test.{js,jsx}']
  }
})
