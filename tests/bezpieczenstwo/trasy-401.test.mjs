// Plan 10.6 – każda trasa z OpenAPI bez sesji → 401 bez treści; to samo ze złym ciasteczkiem, złym Bearerem,
// tokenem integracji na trasach właściciela i sesją właściciela na trasie integracji.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { trasy, podstaw } from '../lib/openapi.mjs'
import { K, PUBLICZNE, PUBLICZNE_KONTA, PUBLICZNE_LACZNIK, KOD_W_TRESCI } from '../lib/konfig.mjs'
import { uruchom, klient } from '../lib/serwer.mjs'

let S
before(async () => { S = await uruchom() })
after(async () => { await S?.stop() })

const T = trasy().filter(t => !PUBLICZNE.has(t.klucz) && !PUBLICZNE_KONTA.test(t.klucz) && !PUBLICZNE_LACZNIK.test(t.klucz))
const CIALO = { PUT: { items: [] }, POST: {}, PATCH: {}, DELETE: undefined, GET: undefined }

async function surowe(metoda, sciezka, naglowki = {}, cialo) {
  const r = await fetch(S.url + sciezka, { method: metoda, headers: { Accept: 'application/json', ...(cialo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...naglowki }, body: cialo === undefined ? undefined : JSON.stringify(cialo), redirect: 'manual' })
  return { status: r.status, tekst: await r.text(), naglowki: r.headers }
}

const zapytanie = t => podstaw(t.sciezka) + (t.sciezka === '/api/search' ? '?q=ser' : t.sciezka.endsWith('/summary') ? '?from=2026-12-01&to=2026-12-02' : '')

test('każda trasa niepubliczna bez sesji → 401 z pustą treścią', async () => {
  const zle = []
  for (const t of T) {
    const r = await surowe(t.metoda, zapytanie(t), {}, KOD_W_TRESCI.has(t.klucz) ? { code: 'ZLYKOD99', app: 'opengym', scopes: ['summary:read'] } : CIALO[t.metoda])
    const integracjaWyl = !K.gymTesty && /\/integration\//.test(t.sciezka) && r.status === 404
    if (!integracjaWyl && (r.status !== 401 || r.tekst.length)) zle.push(`${t.klucz} → ${r.status} (${r.tekst.length} B)`)
  }
  assert.deepEqual(zle, [])
})

test('zła sesja (ciasteczko i Bearer hfs_) → 401', async () => {
  const zle = []
  for (const t of T.filter(t => !KOD_W_TRESCI.has(t.klucz) && !t.sciezka.startsWith('/api/v1/integration'))) {
    for (const h of [{ Cookie: 'hf_sess=' + 'A'.repeat(43) }, { Authorization: 'Bearer hfs_' + 'B'.repeat(43) }, { Authorization: 'Bearer ' }, { Cookie: 'hf_sess=' }]) {
      const r = await surowe(t.metoda, zapytanie(t), h, CIALO[t.metoda])
      if (r.status !== 401) zle.push(`${t.klucz} ${Object.keys(h)[0]} → ${r.status}`)
    }
  }
  assert.deepEqual(zle, [])
})

test('trasa summary: bez tokenu, zły token, sesja właściciela zamiast tokenu → 401', { skip: !K.gymTesty && 'integracja wyłączona (FIT_GYM_TESTY=1 włącza)' }, async () => {
  const k = klient(S.url); await k.zaloguj(S.haslo)
  const p = '/api/v1/integration/summary?from=2026-12-01&to=2026-12-02'
  assert.equal((await surowe('GET', p)).status, 401)
  assert.equal((await surowe('GET', p, { Authorization: 'Bearer on_' + 'x'.repeat(40) })).status, 401)
  const zSesja = await k.req('GET', p)
  assert.equal(zSesja.status, 401, 'sesja właściciela nie może czytać trasy integracji (tylko token on_)')
})

test('ścieżki spoza kontraktu nie zwracają danych ani listingu katalogów', async () => {
  const zle = []
  for (const p of ['/api', '/api/', '/api/users', '/api/register', '/api/signup', '/api/rejestracja', '/api/admin', '/api/debug', '/api/db',
    '/dane/', '/data/', '/zrodla/', '/var/', '/.env', '/.git/config', '/api/../.env', '/node_modules/', '/api/openapi.yaml', '/openapi.yaml', '/metrics']) {
    for (const m of ['GET', 'POST']) {
      const r = await surowe(m, p, {}, m === 'POST' ? {} : undefined)
      if (r.status < 400 || /Index of|<title>Directory|SQLite format|"items"\s*:/i.test(r.tekst)) zle.push(`${m} ${p} → ${r.status}`)
    }
  }
  assert.deepEqual(zle, [])
})

test('nagłówki noindex na każdej odpowiedzi (także 401 i 404)', async () => {
  const zle = []
  for (const [m, p] of [['GET', '/health'], ['GET', '/api/me'], ['GET', '/nie-ma-takiej'], ['POST', '/api/login']]) {
    const r = await surowe(m, p, {}, m === 'POST' ? { identifier: S.login, password: 'x' } : undefined)
    if (!/noindex/i.test(r.naglowki.get('x-robots-tag') || '')) zle.push(`${m} ${p}: brak X-Robots-Tag noindex`)
  }
  assert.deepEqual(zle, [])
})

test('/health zwraca wyłącznie „ok” (bez wersji, ścieżek, liczników)', async () => {
  const r = await surowe('GET', '/health')
  assert.equal(r.status, 200)
  assert.equal(r.tekst.trim(), 'ok')
})
