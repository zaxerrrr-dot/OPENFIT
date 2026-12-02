// Plan 10.1 / 10.6 – testy statyczne kontraktu (api/openapi.yaml + contract/). Nie wymagają działającej usługi.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import yaml from 'js-yaml'
import { OPENAPI, wczytajOpenapi, trasy, walidator, sprawdzSchemat, SCHEMATY, PRZYKLADY } from '../lib/openapi.mjs'
import { PUBLICZNE, PUBLICZNE_KONTA, PUBLICZNE_LACZNIK, KOD_W_TRESCI } from '../lib/konfig.mjs'
import { wielokontowe } from '../lib/konta.mjs'

const doc = wczytajOpenapi()
const T = trasy(doc)

test('api/openapi.yaml to poprawny YAML (bez naprawiania)', () => {
  const w = []
  let tekst = fs.readFileSync(OPENAPI, 'utf8')
  for (let i = 0; i < 50; i++) {
    try { yaml.load(tekst); break } catch (e) {
      const nr = e.mark?.line; if (nr == null) { w.push(e.message); break }
      const linie = tekst.split('\n'); w.push(`wiersz ${nr + 1}: ${linie[nr].trim().slice(0, 90)}`)
      linie[nr] = linie[nr].replace(/^(\s*[\w-]+): (.*)$/, (_, k, v) => `${k}: ${JSON.stringify(v)}`); tekst = linie.join('\n')
    }
  }
  assert.deepEqual(w, [], 'niecytowany dwukropek w wartości – zacytuj wartość')
})

test('kontrakt ma wersję i trasy', () => {
  assert.match(doc.info.version, /^\d+\.\d+\.\d+$/)
  const v = fs.readFileSync(path.join(SCHEMATY, '../VERSION'), 'utf8').trim()
  assert.equal(v, doc.info.version, 'contract/VERSION ≠ info.version w openapi.yaml')
  assert.ok(T.length >= 20, 'za mało tras: ' + T.length)
})

test('brak tras publicznych poza dozwolonymi (plan 1, warunek 2)', () => {
  const publiczne = T.filter(t => t.op['x-public'] === true || (Array.isArray(t.op.security) && t.op.security.length === 0))
    .map(t => t.klucz).filter(k => !KOD_W_TRESCI.has(k))
  const nadmiarowe = publiczne.filter(k => !PUBLICZNE.has(k) && !PUBLICZNE_KONTA.test(k) && !PUBLICZNE_LACZNIK.test(k))
  assert.deepEqual(nadmiarowe, [], 'trasy bez sesji spoza listy dozwolonych')
})

test('każda trasa niepubliczna wymaga uwierzytelnienia i opisuje 401', () => {
  const zle = []
  for (const t of T) {
    if (PUBLICZNE.has(t.klucz) || PUBLICZNE_KONTA.test(t.klucz) || PUBLICZNE_LACZNIK.test(t.klucz)) continue
    const sec = t.op.security ?? doc.security
    if (!KOD_W_TRESCI.has(t.klucz) && (!Array.isArray(sec) || !sec.length)) zle.push(t.klucz + ': brak security')
    if (!t.op.responses?.['401']) zle.push(t.klucz + ': brak odpowiedzi 401')
  }
  assert.deepEqual(zle, [])
})

test('jedno konto: brak tras rejestracji (nieaktualne po decyzji 2.12 o wielu kontach)', { skip: wielokontowe() && 'kontrakt wielokontowy' }, () => {
  const zle = T.filter(t => /regist|rejestr|signup|sign-up|zaloz|invite|zapros|\/users?\b|\/accounts?\b|\/konta?\b/i.test(t.sciezka)).map(t => t.klucz)
  assert.deepEqual(zle, [])
})

test('token integracji (on_) tylko na trasie summary; jedyny zakres summary:read', () => {
  const zIntegracja = T.filter(t => (t.op.security || []).some(s => 'integracja' in s)).map(t => t.klucz)
  assert.deepEqual(zIntegracja, ['GET /api/v1/integration/summary'])
  const sch = JSON.parse(fs.readFileSync(path.join(SCHEMATY, 'pair-redeem-response.schema.json'), 'utf8'))
  assert.deepEqual(sch.properties.scopes.items, { const: 'summary:read' })
  assert.equal(sch.properties.scopes.maxItems, 1)
})

test('wszystkie $ref do contract/schemas istnieją', () => {
  const braki = []
  const chodz = v => {
    if (Array.isArray(v)) return v.forEach(chodz)
    if (!v || typeof v !== 'object') return
    if (typeof v.$ref === 'string' && v.$ref.startsWith('../contract/schemas/')) {
      const f = v.$ref.replace('../contract/schemas/', '').split('#')[0]
      if (!fs.existsSync(path.join(SCHEMATY, f))) braki.push(v.$ref)
    }
    Object.values(v).forEach(chodz)
  }
  chodz(doc)
  assert.deepEqual(braki, [])
})

test('schematy kontraktu kompilują się (JSON Schema 2020-12)', () => {
  const a = walidator()
  for (const f of fs.readdirSync(SCHEMATY).filter(f => f.endsWith('.json'))) assert.ok(a.getSchema(f), f)
})

// Przykład → schemat (nazwa pliku przykładu bez sufiksów -put/-request/-response/-deleted).
const MAPA = {
  'diary-put.json': null, // SyncPut z elementami entry
  'entry-deleted.json': 'entry.schema.json',
  'summary.v1.json': 'summary.v1.schema.json',
}
test('przykłady z contract/examples przechodzą schematy', () => {
  for (const f of fs.readdirSync(PRZYKLADY).filter(f => f.endsWith('.json'))) {
    const dane = JSON.parse(fs.readFileSync(path.join(PRZYKLADY, f), 'utf8'))
    let sch = f in MAPA ? MAPA[f] : f.replace(/\.json$/, '.schema.json')
    if (f === 'diary-put.json') { for (const e of dane.items) assert.equal(sprawdzSchemat('entry.schema.json', e), null, f); continue }
    if (!fs.existsSync(path.join(SCHEMATY, sch))) { test.skip?.(); continue }
    assert.equal(sprawdzSchemat(sch, dane), null, f + ' vs ' + sch)
  }
})

test('summary.v1: additionalProperties:false na każdym poziomie obiektu', () => {
  const sch = JSON.parse(fs.readFileSync(path.join(SCHEMATY, 'summary.v1.schema.json'), 'utf8'))
  const zle = []
  const chodz = (s, p) => {
    if (!s || typeof s !== 'object') return
    if (s.type === 'object' || s.properties) { if (s.additionalProperties !== false) zle.push(p || '/') }
    for (const [k, v] of Object.entries(s.properties || {})) chodz(v, p + '/' + k)
    if (s.items) chodz(s.items, p + '[]')
  }
  chodz(sch, '')
  assert.deepEqual(zle, [])
  // Nic tekstowego poza datą, schematem i znacznikami czasu postu – żadnych nazw.
  const tekstowe = []
  const t = (s, p) => {
    if (!s || typeof s !== 'object') return
    const typy = [].concat(s.type || [])
    if (typy.includes('string') && !/^\/(schema|days\[\]\/date|fasting\/(startedAt|last\/(start|end)|window\/(opensAt|closesAt)))$/.test(p)) tekstowe.push(p)
    for (const [k, v] of Object.entries(s.properties || {})) t(v, p + '/' + k)
    if (s.items) t(s.items, p + '[]')
  }
  t(sch, '')
  assert.deepEqual(tekstowe, [], 'pola tekstowe w summary (ryzyko nazw produktów)')
  // Złośliwe pole „meals”/„name” musi być odrzucone.
  const zly = { schema: 'opennutrition.summary.v1', days: [{ date: '2026-12-01', energy: 1, protein: 1, carbohydrate: 1, fat: 1, complete: true, name: 'X' }] }
  assert.notEqual(sprawdzSchemat('summary.v1.schema.json', zly), null)
})

test('wpis dziennika: wymagana migawka wartości (plan 1 MVP)', () => {
  const e = JSON.parse(fs.readFileSync(path.join(PRZYKLADY, 'entry.json'), 'utf8'))
  const bez = { ...e }; delete bez.wartosci
  assert.notEqual(sprawdzSchemat('entry.schema.json', bez), null, 'wpis bez migawki „wartosci” nie może przejść')
  assert.equal(sprawdzSchemat('entry.schema.json', { id: 'x', _ts: 1, deleted: true }), null, 'nagrobek musi przejść')
})

test('logowanie: bez pola nazwy użytkownika (jedno konto)', { skip: wielokontowe() && 'kontrakt wielokontowy' }, () => {
  const sch = JSON.parse(fs.readFileSync(path.join(SCHEMATY, 'login-request.schema.json'), 'utf8'))
  assert.equal(sch.additionalProperties, false)
  assert.ok(!Object.keys(sch.properties).some(k => /user|login|email|nazwa/i.test(k)))
})

test('wielokontowe: rejestracja i reset hasła publiczne, z odpowiedzią 429 (limit prób)', { skip: !wielokontowe() && 'kontrakt jednokontowy' }, () => {
  const zle = T.filter(t => PUBLICZNE_KONTA.test(t.klucz) && t.metoda === 'POST').filter(t => !t.op.responses?.['429']).map(t => t.klucz + ': brak 429')
  assert.deepEqual(zle, [])
})
