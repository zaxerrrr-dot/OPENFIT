import { describe, it, expect } from 'vitest'
import { mealsFromEntries, planHealthSync, mealSignature, toPluginMeal, readingsFromHealth, changedReadings, isOwnRecord, mealTime, MEALS } from './health-fit-core.js'

const e = (id, meal, w, extra = {}) => ({ id, _ts: 100, date: '2026-12-02', meal, name: 'Pierś z kurczaka', qty: 100, unit: 'g', grams: 100, wartosci: w, ...extra })

describe('mealsFromEntries', () => {
  it('sumuje wpisy jednego posiłku i nie przenosi nazw produktów', () => {
    const meals = mealsFromEntries([
      e('a', 'obiad', { kcal: 165.4, bialko: 31.04, tluszcz: 3.6, wegle: 0, sol: 0.2 }),
      e('b', 'obiad', { kcal: 77, bialko: 2, tluszcz: 0.1, wegle: 17.5, blonnik: 2.2 }, { _ts: 300 })
    ])
    expect(meals).toHaveLength(1)
    const m = meals[0]
    expect(m).toMatchObject({ id: '2026-12-02-obiad', meal: 'obiad', kcal: 242, protein: 33, fat: 3.7, carbs: 17.5, fiber: 2.2, sodium: 80, version: 300 })
    expect(JSON.stringify(toPluginMeal(m))).not.toMatch(/kurczak/i)
    expect(Object.keys(toPluginMeal(m))).not.toContain('date')
  })
  it('nagrobek podbija wersję, a pusty posiłek jest oznaczony', () => {
    const meals = mealsFromEntries([{ id: 'a', _ts: 900, deleted: true, date: '2026-12-02', meal: 'kolacja' }])
    expect(meals[0]).toMatchObject({ id: '2026-12-02-kolacja', empty: true, version: 900 })
  })
  it('pomija nieznane posiłki, ujemne i nieliczbowe wartości', () => {
    expect(mealsFromEntries([e('a', 'lunch', { kcal: 100 })])).toEqual([])
    const [m] = mealsFromEntries([e('a', 'obiad', { kcal: -5, bialko: 'x', tluszcz: null, wegle: 10 })])
    expect(m.kcal).toBeUndefined(); expect(m.carbs).toBe(10)
  })
  it('stała godzina posiłku (czas lokalny)', () => {
    const d = new Date(mealTime('2026-12-02', 'kolacja'))
    expect([d.getHours(), d.getMinutes()]).toEqual([19, 30])
    expect(Object.keys(MEALS)).toHaveLength(6)
  })
})

describe('planHealthSync', () => {
  const meals = mealsFromEntries([e('a', 'obiad', { kcal: 500, bialko: 30, tluszcz: 10, wegle: 50 })])
  it('zapisuje nowy i zmieniony, pomija niezmieniony', () => {
    expect(planHealthSync(meals, {}).write).toHaveLength(1)
    expect(planHealthSync(meals, { '2026-12-02-obiad': mealSignature(meals[0]) }).write).toHaveLength(0)
    expect(planHealthSync(meals, { '2026-12-02-obiad': 'stary' }).write).toHaveLength(1)
  })
  it('usuwa posiłek, który zniknął z dnia', () => {
    const p = planHealthSync([], { '2026-12-02-sniadanie': 'x', '2026-11-01-obiad': 'y' }, { dates: ['2026-12-02'] })
    expect(p.remove).toEqual(['2026-12-02-sniadanie'])
  })
})

describe('odczyty', () => {
  it('Zdrowie → readings zgodne z kontraktem, bez własnych rekordów', () => {
    const t = Date.UTC(2026, 11, 2, 12)
    const r = readingsFromHealth({
      daily: [{ d: '2026-12-01', active: 512.4, basal: 1700, steps: 8000 }, { d: 'zle' }],
      weights: [{ t, kg: 82.43, id: 'U1', origin: 'pl.habcore.gym', clientId: 'opengym-bw-2026-12-02' },
        { t, kg: 5, id: 'U2', origin: 'x' }, { t, kg: 80, id: 'U3', origin: 'pl.openfit' }],
      workouts: [{ id: 'W1', start: t, end: t + 3600000, kcal: 350.6, origin: 'pl.habcore.gym' }, { id: 'W2', start: t, clientId: 'habcorefit-m-x' }]
    }, 5)
    expect(r.map(x => x.id)).toEqual(['ah-d-energia_aktywna-2026-12-01', 'ah-d-energia_spoczynkowa-2026-12-01', 'ah-d-kroki-2026-12-01', 'ah-U1', 'ah-W1'])
    for (const x of r) {
      expect(x.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
      expect(x).toMatchObject({ _ts: 5, zrodlo: 'apple_health' })
    }
    expect(r[3]).toMatchObject({ rodzaj: 'waga', wartosc: 82.43, date: '2026-12-02' })
    expect(r[4]).toMatchObject({ rodzaj: 'trening', wartosc: 351 })
  })
  it('wysyła tylko zmienione', () => {
    const r = [{ id: 'a', wartosc: 1 }, { id: 'b', wartosc: 2 }]
    expect(changedReadings(r, { a: [1, '2026-12-01'], b: [3, '2026-12-01'] }).map(x => x.id)).toEqual(['b'])
  })
  it('własne rekordy', () => {
    expect(isOwnRecord({ origin: 'pl.openfit.yourname' })).toBe(true)
    expect(isOwnRecord({ origin: 'pl.openfitness' })).toBe(false)
    expect(isOwnRecord({ origin: 'pl.habcore.gym', clientId: 'opengym-w-1' })).toBe(false)
  })
})
