// Plan 10.6 – droga danych z atrapy źródła-adaptera (LOSOWY znacznik w nazwach produktów) przez całą usługę:
// wyszukiwarka, kod kreskowy, dziennik, integracja z Gym, asystent AI (atrapa Anthropic), ruch wychodzący
// (podsłuch w procesie serwera), logi. Znacznik wolno zobaczyć tylko w odpowiedziach dla właściciela
// (wyszukiwarka, dziennik, eksport) i w ładunku asystenta (bez EAN/ID/dziennika/konta).
// Nigdy: logi, ruch wychodzący poza dostawcą AI, integracja z Habcore Gym, repo/obrazy (bramka danych).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { uruchom, klient, dzis } from '../lib/serwer.mjs'
import { nowyZnacznik } from '../lib/znacznik.mjs'
import { atrapaAI } from '../lib/atrapa-ai.mjs'
import { TESTY } from '../lib/konfig.mjs'

const Z = nowyZnacznik('A')
const D = dzis()
const ZAPYTANIE = 'grillowana' // słowo z nazwy produktu atrapy-adaptera – nie może trafić do logów
let S, W, AI, ruch
const ruchWychodzacy = () => { try { return fs.readFileSync(ruch, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) } catch { return [] } }

before(async () => {
  AI = await atrapaAI()
  S = await uruchom({
    znacznik: Z,
    env: d => ({
      NODE_OPTIONS: `--import ${path.join(TESTY, 'lib/podsluch.mjs')}`,
      HFIT_PODSLUCH: (ruch = path.join(d.baza, 'ruch.jsonl')),
      ANTHROPIC_BASE_URL: AI.url, FIT_ANTHROPIC_BASE_URL: AI.url, ANTHROPIC_API_KEY: 'sk-ant-test-klucz-atrapa-h-000000000000',
    }),
  })
  W = klient(S.url); await W.zaloguj(S.haslo)
})
after(async () => { await S?.stop(); await AI?.stop() })


let produkt
test('wyszukiwarka i kod kreskowy zwracają produkt atrapy-adaptera (znacznik widoczny tylko właścicielowi)', async () => {
  const r = await W.req('GET', '/api/search?q=' + encodeURIComponent('kurczak ' + ZAPYTANIE))
  assert.equal(r.status, 200)
  produkt = r.json.items.find(p => p.nazwa.includes(Z))
  assert.ok(produkt, 'atrapa-adapter nie zwrócona przez wyszukiwarkę: ' + r.tekst.slice(0, 300))
  const k = await W.req('GET', '/api/barcode/' + produkt.ean)
  assert.equal(k.status, 200)
})

test('nieznany kod kreskowy → najwyżej JEDNO zapytanie do Open Food Facts z samym kodem, bez danych właściciela', async () => {
  const ean = '5909990000016'
  await W.req('GET', '/api/barcode/' + ean)
  const wyj = ruchWychodzacy().filter(r => r.rodzaj === 'fetch')
  const off = wyj.filter(r => /openfoodfacts\.(org|net)/.test(r.url))
  assert.ok(off.length <= 1, 'więcej niż jedno zapytanie OFF: ' + off.length)
  for (const r of off) {
    assert.match(new URL(r.url).pathname, new RegExp(ean), 'w adresie nie ma kodu')
    assert.ok(!new URL(r.url).search || /^\?(fields|lc|cc)=/.test(new URL(r.url).search), 'dodatkowe parametry: ' + r.url)
    assert.ok(!r.tresc, 'treść w zapytaniu OFF')
    assert.ok(!/habcore|@/i.test(JSON.stringify(r.naglowki)), 'dane właściciela/projektu w nagłówkach: ' + JSON.stringify(r.naglowki))
  }
  // Drugi raz ten sam kod – z pamięci podręcznej, bez nowego zapytania.
  await W.req('GET', '/api/barcode/' + ean)
  assert.ok(ruchWychodzacy().filter(r => r.rodzaj === 'fetch' && /openfoodfacts/.test(r.url)).length <= 1, 'brak pamięci podręcznej skanów OFF')
})

test('wpis do dziennika z produktem atrapy → integracja Gym bez znacznika', async t => {
  assert.ok(produkt)
  const g = 150, w = {}
  for (const [k, v] of Object.entries(produkt.na100)) w[k] = v == null ? null : Math.round(v * g) / 100
  const r = await W.req('PUT', '/api/diary', { items: [{ id: 'h-z-1', _ts: Date.now(), date: D, meal: 'obiad', src: produkt.src, productId: produkt.id, name: produkt.nazwa, qty: g, unit: 'g', grams: g, na100: produkt.na100, wartosci: w }] })
  assert.ok(r.status < 300)
  const kod = await W.req('POST', '/api/integration/pair-code')
  if (kod.status !== 200) return t.skip('integracja (E) jeszcze nie działa: ' + kod.status)
  const tok = await fetch(S.url + '/api/v1/integration/pair/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: kod.json.code, app: 'opengym', scopes: ['summary:read'] }) }).then(r => r.json())
  const s = await fetch(`${S.url}/api/v1/integration/summary?from=${D}&to=${D}`, { headers: { Authorization: 'Bearer ' + tok.token } }).then(r => r.text())
  assert.ok(!s.includes(Z) && !s.includes(ZAPYTANIE), 'znacznik/nazwa w odpowiedzi integracji')
})

test('asystent AI: rekordy baz (także adapter) dozwolone, ale bez EAN, ID rekordów, dziennika i danych konta', async t => {
  // Do dostawcy wolno wysłać
  // nazwę i wartości odżywcze kandydatów; NIE wolno: kodów EAN, identyfikatorów rekordów/źródeł, wpisów dziennika, danych konta.
  const cfg = await W.req('PUT', '/api/assistant/config', { enabled: true, dailyLimit: 50 })
  if (cfg.status === 501 || cfg.status === 404) return t.skip('asystent (F) jeszcze nie działa: ' + cfg.status)
  const tekst = 'zjadłem 100 g kurczaka i 20 g ziemniaków'
  const r = await W.req('POST', '/api/assistant/parse-meal', { text: tekst, date: D, meal: 'obiad' })
  const doDostawcy = [...AI.zadania.map(z => z.cialo), ...ruchWychodzacy().filter(x => /anthropic|\/v1\/messages/.test(x.url || '')).map(x => x.tresc || '')]
  assert.ok(doDostawcy.length > 0, 'asystent nie wysłał nic do dostawcy (ANTHROPIC_BASE_URL nieobsługiwane?) – status ' + r.status)
  const zle = new Set()
  for (const c of doDostawcy) {
    if (!c.includes('kurczaka')) zle.add('brak tekstu użytkownika w ładunku')
    if (/\b\d{8}(\d{4,5})?\b/.test(c.replace(/"(max_tokens|budget_tokens|input_tokens|output_tokens)"\s*:\s*\d+/g, ''))) zle.add('kod EAN/długi numer w ładunku')
    if (/\\?"(ean|productId|src|zrodlo|source|ident|kod)\\?"\s*:/.test(c)) zle.add('pole EAN/ID/źródła w ładunku')
    if (/\\?"id\\?"\s*:\s*\\?"(z\d|a-|\d)/.test(c)) zle.add('identyfikator rekordu w ładunku')
    if (/h-z-1|h-p-|"wartosci"|"_ts"/.test(c)) zle.add('wpisy dziennika w ładunku')
    if (/@example\.invalid|hfs_|on_[A-Za-z0-9_-]{16}|hf_sess/.test(c) || c.includes(S.haslo)) zle.add('dane konta/sesji w ładunku')
  }
  assert.deepEqual([...zle], [])
  if (doDostawcy.some(c => c.includes(Z))) console.log('# info: rekordy źródła-adaptera w ładunku AI – dozwolone')
  if (r.status === 200) assert.ok(Array.isArray(r.json.items))
  const g = await W.req('GET', '/api/assistant/config')
  assert.ok(!g.tekst.includes('sk-ant-test'), 'klucz API w odpowiedzi konfiguracji')
})

test('podsłuch ruchu jest aktywny w procesie serwera', () => {
  assert.ok(ruchWychodzacy().some(r => r.rodzaj === 'start'), 'podsłuch nie załadował się (NODE_OPTIONS --import)')
})

test('ruch wychodzący: tylko OFF (sam kod) i dostawca AI – nic więcej', async () => {
  const zle = ruchWychodzacy().filter(r => r.rodzaj !== 'fetch-lokalny' && r.rodzaj !== 'start')
    .filter(r => !(r.rodzaj === 'fetch' && /^https:\/\/([a-z]+\.)?openfoodfacts\.(org|net)\//.test(r.url)) && !(r.rodzaj === 'fetch' && /^https:\/\/api\.anthropic\.com\//.test(r.url)))
    .filter(r => !(r.rodzaj === 'tls' || r.rodzaj === 'net') || !/openfoodfacts|anthropic/.test(r.host))
  assert.deepEqual(zle.map(r => r.url || `${r.host}:${r.port}`), [])
  for (const r of ruchWychodzacy().filter(r => r.rodzaj !== 'fetch-lokalny')) assert.ok(!JSON.stringify(r).includes(Z), 'znacznik w ruchu wychodzącym poza dostawcą AI: ' + (r.url || r.host))
})

test('logi serwera: bez znacznika, nazw produktów, treści zapytań, haseł i tokenów', async () => {
  const l = S.logi()
  assert.ok(l.length > 0, 'brak logów do sprawdzenia (FIT_ACCESS_LOG=1)')
  assert.ok(!l.includes(Z), 'znacznik w logach')
  assert.ok(!l.includes(ZAPYTANIE) && !/kurczak/i.test(l), 'treść zapytania w logach')
  assert.ok(!l.includes(S.haslo), 'hasło w logach')
  assert.ok(!/hfs_[A-Za-z0-9_-]{20}|on_[A-Za-z0-9_-]{20}|sk-ant-/.test(l), 'token/klucz w logach')
})

test('eksport danych jest kompletny i zawiera wpis (znacznik dozwolony – dane właściciela)', async () => {
  const r = await W.req('GET', '/api/export')
  assert.equal(r.status, 200)
  assert.equal(r.json.format, 'habcore-fit.export.v1')
  assert.ok(r.json.diary.some(e => e.id === 'h-z-1'))
  for (const k of ['diary', 'custom', 'recipes', 'targets', 'readings', 'settings']) assert.ok(Array.isArray(r.json[k]), k)
  // Eksport nie zawiera sekretów (hash hasła, sesje, tokeny, klucz AI).
  assert.ok(!/scrypt|password_hash|hfs_|on_[A-Za-z0-9_-]{16}|sk-ant-/.test(r.tekst), 'sekrety w eksporcie')
})
