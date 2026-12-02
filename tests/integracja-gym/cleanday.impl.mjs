// Plan 10.2 – przykłady kontraktu czytane przez NIEZMIENIONY cleanDay/cleanSummary z Habcore Gym
// (frontend: lib/sister-nutrition.js, serwer trenera: api/sources/nutrition.js). Bez działającej usługi.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { zaladujGym } from './gym-moduly.mjs'
import { K } from '../lib/konfig.mjs'
import { PRZYKLADY, sprawdzSchemat } from '../lib/openapi.mjs'

const G = await zaladujGym()
after(() => G.sprzataj())
const przyklad = JSON.parse(fs.readFileSync(path.join(PRZYKLADY, 'summary.v1.json'), 'utf8'))

test('przykład summary.v1 przechodzi schemat kontraktu', () => {
  assert.equal(sprawdzSchemat('summary.v1.schema.json', przyklad), null)
})

test('Gym (front) cleanSummary czyta przykład: wszystkie dni, liczby zgodne', () => {
  const s = G.front.cleanSummary(przyklad)
  assert.ok(s, 'cleanSummary zwróciło null – Gym uznałby to za „nie openNutrition”')
  assert.equal(s.days.length, przyklad.days.length)
  for (const [i, d] of przyklad.days.entries()) {
    const g = s.days[i]
    assert.equal(g.date, d.date)
    assert.equal(g.kcal, Math.round(d.energy * 10) / 10)
    assert.equal(g.protein, Math.round(d.protein * 10) / 10)
    assert.equal(g.carbs, Math.round(d.carbohydrate * 10) / 10)
    assert.equal(g.fat, Math.round(d.fat * 10) / 10)
    assert.equal(g.partial, d.complete === false)
    if (d.targets) assert.deepEqual(g.target, { kcal: d.targets.energy, protein: d.targets.protein })
    if (d.proteinMeals != null) assert.equal(g.proteinMeals, d.proteinMeals)
  }
  assert.equal(s.fasting, null, 'fasting.enabled=false → Gym nie pokazuje okna')
})

test('Gym (serwer trenera) cleanDay czyta każdy dzień przykładu', () => {
  for (const d of przyklad.days) {
    const g = G.serwer.cleanDay(d)
    assert.ok(g)
    assert.equal(g.kcal, Math.round(d.energy * 10) / 10)
    assert.equal(g.carbs, Math.round(d.carbohydrate * 10) / 10)
    if (d.fibre != null) assert.equal(g.fibre, Math.round(d.fibre * 10) / 10)
  }
})

test('Gym odrzuca odpowiedź o innym schemacie („nie openNutrition”)', () => {
  assert.equal(G.front.cleanSummary({ ...przyklad, schema: 'habcore-fit.v2' }), null)
  assert.equal(G.front.cleanSummary({ schema: 'opennutrition.summary.v1' }), null)
})

test('Gym: błędy HTTP mapowane na właściwe komunikaty (401/403 → revoked, 404 → missing, 429 → busy, zły schemat → notnutrition)', async () => {
  const odp = (status, body) => async () => new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  const kod = async f => { try { await G.front.readSummary('https://fit.example', 'on_' + 'a'.repeat(30), '2026-12-01', '2026-12-02', f); return 'ok' } catch (e) { return e.code } }
  assert.equal(await kod(odp(401)), 'revoked')
  assert.equal(await kod(odp(403)), 'revoked')
  assert.equal(await kod(odp(404)), 'missing')
  assert.equal(await kod(odp(429)), 'busy')
  assert.equal(await kod(odp(200, { schema: 'x', days: [] })), 'notnutrition')
  assert.equal(await kod(async () => { throw new TypeError('fetch failed') }), 'unreachable')
  assert.equal(await kod(odp(200, przyklad)), 'ok')
})

test('kod parowania z kontraktu (8 znaków A-Z0-9) i token on_ pasują do wzorców Gym', () => {
  // Gym link(): kod /^[A-Z0-9]{6,12}$/ po usunięciu spacji/myślników; token wklejony /^on_[A-Za-z0-9_-]{16,}$/.
  const zr = fs.readFileSync(path.join(K.gym, 'frontend/src/lib/sister-nutrition.js'), 'utf8')
  assert.match(zr, /\^\[A-Z0-9\]\{6,12\}\$/)
  assert.match(zr, /\^on_\[A-Za-z0-9_-\]\{16,\}\$/)
  const odp = JSON.parse(fs.readFileSync(path.join(PRZYKLADY, 'pair-redeem-response.json'), 'utf8'))
  assert.match(odp.token, /^on_[A-Za-z0-9_-]{16,}$/)
  const zad = JSON.parse(fs.readFileSync(path.join(PRZYKLADY, 'pair-redeem-request.json'), 'utf8'))
  assert.match(zad.code, /^[A-Z0-9]{6,12}$/)
  assert.deepEqual(zad.scopes, ['summary:read'])
  assert.equal(zad.app, 'opengym')
})

test('sumy kontrolne użytego kodu Gym (do raportu)', () => {
  console.log(`# Gym ${K.gym}: sister-nutrition.js ${G.sumy.front.slice(0, 12)}, api/sources/nutrition.js ${G.sumy.serwer.slice(0, 12)}`)
})
