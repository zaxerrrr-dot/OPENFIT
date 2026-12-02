// Próba frontu na PRAWDZIWYM API fundamentu (agent C): API z api/test/helpers.js (katalog tymczasowy,
// atrapy źródeł, hasło testowe), zbudowany front podany pod /fit/ z proxy /fit/api → API, Playwright.
//   npm run build && node scripts/test-api.mjs [playwright]
import http from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
const pwPath = process.argv[2] || 'playwright'
const { chromium } = await import(pwPath)
const { startApp, PASSWORD } = await import('../../api/test/helpers.js')
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' }
const api = await startApp()
const web = http.createServer((req, res) => {
  if (!req.url.startsWith('/fit/')) { res.writeHead(404); return res.end() }
  const path = req.url.slice(4)
  if (path.startsWith('/api/') || path === '/health') {
    const up = http.request(api.base + path, { method: req.method, headers: { ...req.headers, host: new URL(api.base).host } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
    return req.pipe(up)
  }
  let file = join(dist, path.split('?')[0]); if (path === '/' || !existsSync(file)) file = join(dist, 'index.html')
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' }); res.end(readFileSync(file))
})
await new Promise(r => web.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${web.address().port}/fit/`
let bad = 0
const ok = (cond, text) => { console.log((cond ? 'OK   ' : 'BŁĄD ') + text); if (!cond) bad++ }
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'pl-PL' }); const p = await ctx.newPage()
p.on('pageerror', e => ok(false, 'błąd strony: ' + e.message))
const calls = []
p.on('response', r => { if (r.url().includes('/api/')) calls.push(`${r.request().method()} ${new URL(r.url()).pathname} ${r.status()}`) })
try {
  // konto bez profilu i celu dostaje ankietę na start – tu ją pomijamy (przechodzi ją E2E w tests/e2e)
  const wejdz = async () => { await p.waitForSelector('.meals, .ank', { timeout: 10000 }); if (await p.locator('.ank').count()) { await p.click('.ank-skip'); await p.waitForSelector('.meals') } }
  await p.goto(url); await p.waitForSelector('#pw')
  await p.fill('#nm', 'wlasciciel'); await p.fill('#pw', 'zle-haslo-na-pewno'); await p.click('button[type=submit]'); await p.waitForSelector('.notice.bad')
  ok(true, 'złe hasło → komunikat')
  await p.fill('#pw', PASSWORD); await p.click('button[type=submit]'); await wejdz()
  ok(true, 'logowanie prawdziwym API i pierwsza synchronizacja')
  await p.waitForTimeout(800)
  // cel
  await p.evaluate(() => { location.hash = '/cele' }); await p.waitForSelector('.goals'); await p.fill('.goals .numf.big input', '2300'); await p.click('.savebar .btn'); await p.waitForSelector('.meals')
  // dodanie: „+” przy posiłku → szukaj → „+” przy produkcie
  await p.click('.meal-add >> nth=0'); await p.waitForSelector('.searchf input'); await p.fill('.searchf input', 'jog')
  await p.waitForSelector('.plist .qadd-b', { timeout: 8000 }); const found = await p.locator('.plist .prow-t').first().innerText()
  await p.click('.plist .qadd-b >> nth=0'); await p.click('.nav-done'); await p.waitForSelector('.entry')
  ok(true, `wyszukiwarka („jog” → ${found.trim()}) i dodanie do dziennika`)
  await p.waitForTimeout(2500)
  const cookie = (await ctx.cookies()).map(c => `${c.name}=${c.value}`).join('; ')
  const diary = await (await fetch(api.base + '/api/diary', { headers: { cookie } })).json()
  const targets = await (await fetch(api.base + '/api/targets', { headers: { cookie } })).json()
  ok(diary.items.length === 1 && diary.items[0].wartosci.kcal > 0, 'wpis jest na serwerze (PUT /api/diary przeszedł walidację kontraktu)')
  ok(targets.items.some(t => t.rodzaj === 'domyslny' && t.kcal === 2300), 'cel jest na serwerze')
  for (const h of ['/wiecej/zrodla', '/wiecej/konto', '/wiecej/asystent', '/historia', '/przepisy']) { await p.evaluate(x => { location.hash = x }, h); await p.waitForTimeout(700) }
  ok(await p.locator('.page').count() === 1, 'podstrony ustawień otwierają się na prawdziwym API')
  await p.evaluate(() => { location.hash = '/wiecej' }); await p.waitForTimeout(500)
  ok(await p.locator('text=Połącz z openGym').count() === 0, 'połączenie z openGym ukryte (me.funkcje.integracja = false)')
  // administrator: lista kont; drugie konto zakładane przez ekran rejestracji; izolacja danych; usunięcie konta
  await p.evaluate(() => { location.hash = '/wiecej/admin' }); await p.waitForSelector('.admin .sect-b')
  ok(await p.locator('.admin .lrow-t', { hasText: 'wlasciciel' }).count() === 1, 'panel administratora pokazuje konto właściciela')
  await p.evaluate(() => window.dispatchEvent(new Event('online'))); await p.waitForTimeout(600)
  await p.evaluate(() => { location.hash = '/wiecej/konto' }); await p.click('text=Wyloguj się'); await p.click('.center .btn.danger'); await p.waitForSelector('.login form')
  await p.click('text=Utwórz nowy profil'); await p.fill('#nm', 'ola'); await p.fill('#pw', 'cztery losowe slowa razem'); await p.fill('#pw2', 'cztery losowe slowa razem'); await p.click('button[type=submit]')
  await wejdz(); await p.waitForTimeout(800)
  ok(await p.locator('.entry').count() === 0, 'rejestracja przez ekran; nowe konto nie widzi wpisów właściciela')
  await p.evaluate(() => { location.hash = '/wiecej' }); await p.waitForTimeout(400)
  ok(await p.locator('text=Administrator').count() === 0, 'zwykłe konto nie ma panelu administratora')
  await p.evaluate(() => { location.hash = '/wiecej/konto' }); await p.click('text=Usuń konto'); await p.click('.sheet .btn.danger')
  await p.fill('.sheet input[aria-label="Nazwa konta"]', 'ola'); await p.fill('.sheet input[type=password]', 'cztery losowe slowa razem'); await p.click('.sheet button[type=submit]')
  await p.waitForSelector('.login .notice'); ok(true, 'usunięcie konta (nazwa + hasło) → ekran logowania')
  await p.fill('#nm', 'ola'); await p.fill('#pw', 'cztery losowe slowa razem'); await p.click('button[type=submit]'); await p.waitForSelector('.notice.bad')
  ok(true, 'usunięte konto już się nie loguje')
  const failed = calls.filter(c => / (400|404|405|500)$/.test(c) && !/connector/.test(c))
  ok(failed.length === 0, 'brak odpowiedzi 400/404/500' + (failed.length ? ': ' + [...new Set(failed)].join(', ') : ''))
  console.log('trasy użyte:', [...new Set(calls.map(c => c.replace(/ \d+$/, '')))].join(' · '))
} catch (e) { ok(false, e.message.split('\n')[0]); console.log(calls.slice(-12).join('\n')) }
await b.close(); web.close(); await api.stop(); process.exit(bad ? 1 : 0)
