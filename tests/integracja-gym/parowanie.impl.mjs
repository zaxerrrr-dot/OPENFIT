// Plan 10.2 + 10.6 – żywa usługa Habcore FIT ↔ NIEZMIENIONY kod Habcore Gym (link/readSummary/refresh):
// kod parowania jednorazowy (10 min), token tylko summary:read, odpowiedź wyłącznie z liczbami (schemat
// z zakazem dodatkowych pól + szukanie znaczników), odwołanie tokenu → Gym „wymaga uwagi” (revoked).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { uruchom, klient, dzis } from '../lib/serwer.mjs'
import { zaladujGym } from './gym-moduly.mjs'
import { K } from '../lib/konfig.mjs'
import { sprawdzSchemat } from '../lib/openapi.mjs'
import { nowyZnacznik, wpis } from '../lib/znacznik.mjs'

let S, G, W
const Z = nowyZnacznik('P')
const D = dzis()
before(async () => {
  S = await uruchom(); G = await zaladujGym()
  W = klient(S.url); await W.zaloguj(S.haslo)
  const cel = await W.req('PUT', '/api/targets', { items: [{ id: 'domyslny', _ts: Date.now(), rodzaj: 'domyslny', od: null, kcal: 2300, bialko: 160, tluszcz: 70, wegle: 250, blonnik: 30 }] })
  assert.ok(cel.status < 300, 'PUT /api/targets: ' + cel.status)
  const r = await W.req('PUT', '/api/diary', { items: [
    wpis({ id: 'h-p-1', date: D, meal: 'sniadanie', name: `Produkt ${Z} jeden`, grams: 150 }),
    wpis({ id: 'h-p-2', date: D, meal: 'obiad', name: `Produkt ${Z} dwa`, grams: 250, na100: { kcal: 120, bialko: 25, tluszcz: 2, wegle: 0, blonnik: 0 } }),
  ] })
  assert.ok(r.status < 300, 'PUT /api/diary: ' + r.status + ' ' + r.tekst.slice(0, 200))
})
after(async () => { await S?.stop(); G?.sprzataj() })

const kod = async () => {
  const r = await W.req('POST', '/api/integration/pair-code')
  assert.equal(r.status, 200, 'pair-code: ' + r.status)
  return r.json
}

test('kod parowania: 8 znaków A-Z0-9, ważny ~10 min', async () => {
  const k = await kod()
  assert.match(k.code, /^[A-Z0-9]{8}$/)
  const zostalo = k.expiresAt - Date.now()
  assert.ok(zostalo > 9 * 60e3 && zostalo <= 10 * 60e3 + 5e3, 'ważność kodu ' + zostalo + ' ms')
})

let token
test('Gym link() wymienia kod na token i czyta sumy; kod jest jednorazowy', async () => {
  const k = await kod()
  const l = await G.front.link(S.url, k.code, { fetchFn: (u, i) => fetch(u, i) })
  assert.ok(l && l.url === S.url, 'link nie powstał')
  token = globalThis.__gymSecrets.get(G.front.TOKEN_KEY)
  assert.match(token, /^on_[A-Za-z0-9_-]{16,}$/)
  const d = l.days[D]
  assert.ok(d, 'brak dzisiejszego dnia w Gym')
  assert.equal(d.kcal, Math.round((200 * 1.5 + 120 * 2.5) * 10) / 10)
  assert.equal(d.protein, Math.round((20 * 1.5 + 25 * 2.5) * 10) / 10)
  assert.deepEqual(d.target, { kcal: 2300, protein: 160 })
  // Drugi raz ten sam kod → 401.
  const r = await fetch(S.url + '/api/v1/integration/pair/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: k.code, app: 'opengym', scopes: ['summary:read'] }) })
  assert.equal(r.status, 401)
})

test('żywa odpowiedź summary: schemat bez dodatkowych pól, zero nazw/znaczników, przechodzi cleanDay Gym', async () => {
  const r = await fetch(`${S.url}/api/v1/integration/summary?from=${D}&to=${D}`, { headers: { Authorization: 'Bearer ' + token } })
  assert.equal(r.status, 200)
  const t = await r.text()
  assert.ok(!t.includes(Z), 'nazwa produktu (znacznik) w odpowiedzi integracji!')
  assert.ok(!/Produkt|"name"|"nazwa"|"meal"|"src"|productId/i.test(t), 'tekst/klucze nie-liczbowe w odpowiedzi')
  const j = JSON.parse(t)
  assert.equal(sprawdzSchemat('summary.v1.schema.json', j), null)
  for (const d of j.days) assert.ok(G.front.cleanDay(d) && G.serwer.cleanDay(d))
})

test('zakres token: on_ nie działa na trasach właściciela; prośba o inny zakres → odmowa', async () => {
  for (const p of ['/api/me', '/api/diary', '/api/export', '/api/search?q=ser', '/api/integration/tokens']) {
    const r = await fetch(S.url + p, { headers: { Authorization: 'Bearer ' + token } })
    assert.equal(r.status, 401, p)
  }
  const k = await kod()
  const r = await fetch(S.url + '/api/v1/integration/pair/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: k.code, app: 'opengym', scopes: ['summary:read', 'diary:read'] }) })
  if (r.status === 200) assert.deepEqual((await r.json()).scopes, ['summary:read'], 'wydano zakres inny niż summary:read')
  else assert.ok([400, 401, 403].includes(r.status))
})

test('CORS na żywej odpowiedzi: echo originu, bez credentials', async () => {
  const ok = await fetch(`${S.url}/api/v1/integration/summary?from=${D}&to=${D}`, { headers: { Authorization: 'Bearer ' + token, Origin: K.corsOrigin } })
  assert.equal(ok.headers.get('access-control-allow-origin'), K.corsOrigin)
  const zly = await fetch(`${S.url}/api/v1/integration/summary?from=${D}&to=${D}`, { headers: { Authorization: 'Bearer ' + token, Origin: 'https://evil.example' } })
  assert.equal(zly.headers.get('access-control-allow-origin'), 'https://evil.example')
  assert.equal(zly.headers.get('access-control-allow-credentials'), null)
})

test('lista tokenów bez wartości tokenu; odwołanie → Gym refresh() oznacza „revoked”', async () => {
  const lista = await W.req('GET', '/api/integration/tokens')
  assert.equal(lista.status, 200)
  assert.ok(!lista.tekst.includes(token), 'pełna wartość tokenu w liście')
  const moj = lista.json.items.find(t => token.endsWith(t.hint || t.koncowka || t.tail || '@@'))
  assert.ok(moj, 'nie da się znaleźć tokenu po końcówce: ' + lista.tekst.slice(0, 300))
  const del = await W.req('DELETE', '/api/integration/tokens/' + encodeURIComponent(moj.id))
  assert.ok(del.status === 204 || del.status === 200)
  const l = await G.front.refresh({ force: true, fetchFn: (u, i) => fetch(u, i) })
  assert.equal(l.error, 'revoked', 'Gym nie widzi odwołania tokenu')
  assert.ok(Object.keys(l.days).length > 0, 'Gym powinien zachować stare liczby do rozłączenia')
})

test('zły kod → 401; seria złych kodów → 429 (limit jak logowanie)', async () => {
  let ost = null
  for (let i = 0; i < 40; i++) {
    ost = await fetch(S.url + '/api/v1/integration/pair/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'ZLY' + String(i).padStart(5, '0'), app: 'opengym', scopes: ['summary:read'] }) })
    if (i === 0) assert.equal(ost.status, 401)
    if (ost.status === 429) break
  }
  assert.equal(ost.status, 429, 'brak limitu prób kodów parowania')
})

test('wygasanie kodu po 10 min (tylko FIT_DLUGIE=1 – czeka 10 min 5 s)', { skip: !process.env.FIT_DLUGIE }, async () => {
  const k = await kod()
  await new Promise(r => setTimeout(r, 10 * 60e3 + 5e3))
  const r = await fetch(S.url + '/api/v1/integration/pair/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: k.code, app: 'opengym', scopes: ['summary:read'] }) })
  assert.equal(r.status, 401)
})
