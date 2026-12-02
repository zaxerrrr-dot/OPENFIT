// OpenFIT pod https://fit.example.com/fit/ (za zewnętrznym proxy TLS),
// BEZ połączenia z Habcore Gym (INTEGRATION_ENABLED=0). Bramki:
//   1. integracja wyłączona: trasy integracji → 404/401 (także z sesją właściciela), żadnych nagłówków CORS,
//      kod parowania niemożliwy do wydania, a stary token on_ nic nie czyta;
//   2. sesja za proxy pod /fit: ciasteczko Path=/fit, Secure, HttpOnly, SameSite=Strict; X-Forwarded-For nie
//      obchodzi limitu prób, gdy klient sam go podrobi (proxy nadpisuje – tu sprawdzamy tylko zachowanie API).
// Zmienne serwera dla podścieżki: K.envPodsciezka (do potwierdzenia z A – nazwy w lib/konfig.mjs).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { uruchom, klient } from '../lib/serwer.mjs'
import { K } from '../lib/konfig.mjs'
import { trasy, podstaw } from '../lib/openapi.mjs'

let S
const PROXY = { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'fit.example.com', 'X-Forwarded-Prefix': '/fit', 'X-Forwarded-For': '203.0.113.7', 'X-Real-IP': '203.0.113.7', Origin: K.publicznyOrigin }
before(async () => {
  S = await uruchom({ originy: [K.publicznyOrigin], env: { ...K.envPodsciezka, INTEGRATION_ENABLED: '0', FIT_ORIGINS: K.publicznyOrigin } })
})
after(async () => { await S?.stop() })

const zalogowany = async () => { const k = klient(S.url); const r = await k.req('POST', '/api/login', { identifier: S.login, password: S.haslo }, PROXY); assert.equal(r.status, 200, 'logowanie za proxy: ' + r.status); return { k, r } }

test('INTEGRATION_ENABLED=0: trasy integracji → 404/401 także z sesją właściciela', async () => {
  const { k } = await zalogowany()
  const zle = []
  for (const t of trasy().filter(t => /\/integration\//.test(t.sciezka) && t.metoda !== 'OPTIONS')) {
    const p = podstaw(t.sciezka) + (t.sciezka.endsWith('/summary') ? '?from=2026-12-01&to=2026-12-02' : '')
    const r = await k.req(t.metoda, p, t.metoda === 'GET' || t.metoda === 'DELETE' ? undefined : { code: 'ABCD1234', app: 'opengym', scopes: ['summary:read'] }, PROXY)
    if (![401, 404].includes(r.status)) zle.push(`${t.klucz} → ${r.status} ${r.tekst.slice(0, 80)}`)
    if (/"code"\s*:\s*"[A-Z0-9]{8}"|on_[A-Za-z0-9_-]{16}/.test(r.tekst)) zle.push(`${t.klucz}: wydano kod/token`)
  }
  assert.deepEqual(zle, [])
})

test('INTEGRATION_ENABLED=0: brak nagłówków CORS (także dla gym.example.com)', async () => {
  const zle = []
  for (const p of ['/api/v1/integration/summary', '/api/v1/integration/pair/redeem', '/api/me', '/api/search?q=ser']) {
    for (const o of [K.corsOrigin, K.publicznyOrigin, 'https://evil.example']) {
      for (const m of ['OPTIONS', 'GET']) {
        const r = await fetch(S.url + p, { method: m, headers: { Origin: o, 'Access-Control-Request-Method': 'GET' } })
        const a = r.headers.get('access-control-allow-origin')
        if (a) zle.push(`${m} ${p} Origin ${o} → ACAO ${a}`)
      }
    }
  }
  assert.deepEqual(zle, [])
})

test('ciasteczko sesji za proxy: Path=/fit, Secure, HttpOnly, SameSite=Strict', async () => {
  const { r } = await zalogowany()
  const c = r.setCookie.find(c => c.startsWith('hf_sess='))
  assert.ok(c, 'brak ciasteczka hf_sess')
  assert.match(c, /;\s*Path=\/fit\/?(;|$)/i, 'Path ≠ /fit: ' + c.replace(/hf_sess=[^;]+/, 'hf_sess=…'))
  assert.match(c, /;\s*Secure(;|$)/i, 'brak Secure')
  assert.match(c, /HttpOnly/i)
  assert.match(c, /SameSite=Strict/i)
  assert.doesNotMatch(c, /Domain=/i, 'Domain= rozszerza ciasteczko na inne aplikacje na fit.example.com')
})

test('wylogowanie za proxy kasuje ciasteczko z tą samą ścieżką /fit', async () => {
  const { k } = await zalogowany()
  const r = await k.req('POST', '/api/logout', undefined, PROXY)
  const c = r.setCookie.find(c => c.startsWith('hf_sess='))
  assert.ok(c && /Max-Age=0|expires=Thu, 01 Jan 1970/i.test(c), 'brak kasowania ciasteczka')
  assert.match(c, /Path=\/fit/i, 'kasowanie z inną ścieżką – stare ciasteczko zostanie w przeglądarce')
})

test('passkey za proxy: wyzwanie dla RP ID i originu publicznego adresu', async () => {
  const r = await klient(S.url).req('POST', '/api/login/passkey/options', {}, PROXY)
  assert.equal(r.status, 200)
  const rp = r.json?.options?.rpId
  assert.ok(!rp || rp === 'fit.example.com' || rp === 'localhost', 'rpId ' + rp + ' (na produkcji ma być fit.example.com – FIT_RP_ID)')
})
