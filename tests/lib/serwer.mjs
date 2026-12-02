// OpenFIT – uruchomienie usługi do testów i klient HTTP z ciasteczkami.
//
// Tryb 1 (domyślny): `node api/server.js` w katalogu tymczasowym (dane, źródła, logi), port wybrany przez
// system, tylko 127.0.0.1; konto zakładane `tools/zaloz-konto.sh` z losowym hasłem. Po teście katalog jest
// usuwany, a stdout/stderr serwera zostają w pamięci – testy przeszukują je pod kątem wycieków.
// Tryb 2: FIT_URL + FIT_HASLO – już działająca usługa (np. docker compose), nic nie jest uruchamiane.
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { K, REPO } from './konfig.mjs'

export const losoweHaslo = () => 'Hf-Test-' + crypto.randomBytes(9).toString('base64url')

async function wolnyPort() {
  return new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }); s.on('error', rej) })
}

/**
 * Uruchamia usługę. opcje: { env: {...dodatkowe}, przygotuj(dirs) – np. zapis atrapy źródła przed startem,
 * konto: true }. Zwraca { url, haslo, dirs, logi(), stop(), restart() }.
 */
export async function uruchom(opcje = {}) {
  if (K.url) return { url: K.url.replace(/\/$/, ''), haslo: K.haslo, login: K.wlasciciel, dirs: null, logi: () => '', stop: async () => {}, restart: async () => {}, zewnetrzny: true }
  const baza = fs.mkdtempSync(path.join(os.tmpdir(), 'hfit-h-'))
  const dirs = { baza, dane: path.join(baza, 'dane'), zrodla: path.join(baza, 'zrodla'), logi: path.join(baza, 'logi') }
  for (const d of [dirs.dane, dirs.zrodla, dirs.logi]) fs.mkdirSync(d, { recursive: true, mode: 0o700 })
  if (opcje.przygotuj) await opcje.przygotuj(dirs)
  const haslo = losoweHaslo()
  const port = await wolnyPort()
  // Nazwy zmiennych – zgodne z api/server.js agenta A (configFromEnv).
  const originy = [`http://127.0.0.1:${port}`, `http://localhost:${port}`, ...(opcje.originy || [])]
  const env = {
    ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port),
    FIT_DATA_DIR: dirs.dane, FIT_SOURCES_DIR: dirs.zrodla, FIT_DIARY: path.join(dirs.dane, 'dziennik.sqlite'),
    FIT_ORIGINS: originy.join(','), FIT_RP_ID: 'localhost', FIT_COOKIE_SECURE: '0', FIT_ACCESS_LOG: '1',
    INTEGRATION_ENABLED: K.gymTesty ? '1' : '0', INTEGRATION_ORIGINS: '*', // jak na produkcji: dowolny origin (echo, bez credentials)
    // łącznik MCP (M) włączony – trasy-401 obejmują też /mcp i OAuth (prośba M-3)
    MCP_ENABLED: '1', FIT_PUBLIC_URL: `http://127.0.0.1:${port}/`,
    ...(typeof opcje.env === 'function' ? opcje.env(dirs) : opcje.env || {}),
  }
  if (opcje.atrapy !== false) await atrapyZeZnacznikiem(dirs.zrodla, opcje.znacznik)
  if (opcje.konto !== false) zalozKonto(env, haslo)
  let bufor = ''
  let dziecko = null
  const start = async () => {
    const [cmd, ...args] = [...(opcje.owijka || []), process.execPath, K.serwer]
    dziecko = spawn(cmd, args, { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] })
    dziecko.stdout.on('data', d => { bufor += d })
    dziecko.stderr.on('data', d => { bufor += d })
    const url = `http://127.0.0.1:${port}`
    const t0 = Date.now()
    while (Date.now() - t0 < 20000) {
      if (dziecko.exitCode !== null) throw new Error('serwer zakończył się przy starcie:\n' + bufor.slice(-3000))
      try { const r = await fetch(url + '/health'); if (r.ok) return { url, ms: Date.now() - t0 } } catch { /* jeszcze nie */ }
      await new Promise(r => setTimeout(r, 100))
    }
    throw new Error('serwer nie odpowiedział na /health w 20 s:\n' + bufor.slice(-3000))
  }
  const stop = async () => {
    if (dziecko && dziecko.exitCode === null) { dziecko.kill('SIGTERM'); await new Promise(r => { dziecko.once('exit', r); setTimeout(r, 5000) }) }
  }
  const s = await start()
  return {
    url: s.url, haslo, login: K.wlasciciel, dirs, env, startMs: s.ms,
    pid: () => dziecko.pid,
    logi: () => bufor + plikiLogow(dirs.logi),
    stop: async () => { await stop(); if (!process.env.FIT_ZOSTAW) fs.rmSync(baza, { recursive: true, force: true }) },
    restart: async () => { await stop(); return (await start()).ms },
  }
}

function plikiLogow(dir) {
  let s = ''
  try { for (const f of fs.readdirSync(dir)) s += '\n' + fs.readFileSync(path.join(dir, f), 'utf8') } catch { /* brak */ }
  return s
}

/**
 * Atrapy źródeł A (api/scripts/atrapy.mjs) w katalogu testu; w atrapie-adapterze stały znacznik A (QXATRAPA,
 * jest w repo) zamieniany na LOSOWY znacznik tego uruchomienia – tylko taki ma sens w skanie repo/obrazów.
 */
export async function atrapyZeZnacznikiem(dir, znacznik) {
  const skrypt = path.join(REPO, 'api/scripts/atrapy.mjs')
  if (!fs.existsSync(skrypt)) return null
  const { makeAtrapy, MARKER } = await import(skrypt)
  makeAtrapy(dir)
  if (!znacznik) return { marker: MARKER }
  const { DatabaseSync } = await import('node:sqlite')
  const f = path.join(dir, 'atrapa-adapter', 'obca-baza.sqlite')
  fs.chmodSync(f, 0o600)
  const db = new DatabaseSync(f)
  db.prepare('UPDATE zywnosc SET nazwa_prod = replace(nazwa_prod, ?, ?)').run(MARKER, znacznik)
  db.close(); fs.chmodSync(f, 0o400)
  fs.rmSync(path.join(dir, 'atrapa-adapter', 'indeks.sqlite'), { force: true })
  return { marker: MARKER, znacznik }
}

/**
 * Konto właściciela w KATALOGU TESTU: `node api/scripts/konto.mjs zaloz` (hasło przez stdin) z FIT_DATA_DIR/FIT_DIARY
 * testu. Celowo NIE przez tools/zaloz-konto.sh – ten robi `docker exec` do działającego openfit-api, czyli
 * trafiłby w prawdziwy/roboczy kontener zamiast w katalog tymczasowy.
 */
export function zalozKonto(env, haslo) {
  if (!env.FIT_DATA_DIR || !env.FIT_DIARY || !env.FIT_DIARY.startsWith(os.tmpdir())) throw new Error('zalozKonto: tylko na katalogu tymczasowym testu')
  const skrypt = path.join(REPO, 'api/scripts/konto.mjs')
  if (fs.existsSync(skrypt)) {
    const r = spawnSync(process.execPath, [skrypt, 'zaloz', K.wlasciciel], { cwd: path.join(REPO, 'api'), env, input: haslo, encoding: 'utf8', timeout: 30000 })
    if (r.status !== 0) throw new Error(`konto.mjs zaloz → ${r.status}: ${(r.stderr || r.stdout || '').slice(-800)}`)
    return r
  }
  const kod = `const { openDiary } = await import(${JSON.stringify(path.join(REPO, 'api/lib/db.js'))}); const { createAuth } = await import(${JSON.stringify(path.join(REPO, 'api/lib/auth.js'))});
    const db = openDiary(process.env.FIT_DIARY); await createAuth(db).setPassword(process.env.HASLO); db.close()`
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', kod], { cwd: REPO, env: { ...env, HASLO: haslo }, encoding: 'utf8' })
  if (r.status !== 0) throw new Error('zakładanie konta (zastępcze): ' + (r.stderr || '').slice(-1500))
  return r
}

/** Klient z ciasteczkami (sesja `hf_sess`). */
export function klient(url, { origin } = {}) {
  const jar = new Map()
  const k = {
    url, jar,
    async req(metoda, sciezka, cialo, naglowki = {}) {
      const h = { Accept: 'application/json', 'Accept-Language': 'pl', ...naglowki }   // testy sprawdzają teksty polskie; bez nagłówka API odpowiada po angielsku
      if (origin) h.Origin = origin
      if (jar.size) h.Cookie = [...jar].map(([a, b]) => `${a}=${b}`).join('; ')
      if (cialo !== undefined && !(typeof cialo === 'string')) h['Content-Type'] = 'application/json'
      const r = await fetch(url + sciezka, { method: metoda, headers: h, body: cialo === undefined ? undefined : typeof cialo === 'string' ? cialo : JSON.stringify(cialo), redirect: 'manual' })
      for (const c of r.headers.getSetCookie?.() || []) {
        const [kv] = c.split(';'); const i = kv.indexOf('='); const n = kv.slice(0, i).trim(); const v = kv.slice(i + 1).trim()
        if (!v || /max-age=0|expires=thu, 01 jan 1970/i.test(c)) jar.delete(n); else jar.set(n, v)
      }
      const tekst = await r.text()
      let json = null; try { json = tekst ? JSON.parse(tekst) : null } catch { /* nie JSON */ }
      return { status: r.status, naglowki: r.headers, tekst, json, setCookie: r.headers.getSetCookie?.() || [] }
    },
    async zaloguj(haslo, extra = {}) {
      const r = await k.req('POST', '/api/login', { identifier: K.wlasciciel, password: haslo, ...extra })
      if (r.status !== 200) throw new Error('logowanie: HTTP ' + r.status + ' ' + r.tekst.slice(0, 200))
      return r
    },
  }
  return k
}

export const dzis = () => new Date().toISOString().slice(0, 10)
