import { describe, it, expect } from 'vitest'
import { toGrams, forGrams, sum, byMeal, entryFields, entryUnit, productFromEntry, defaultAmount, unitsOf, recipeTotals, recipeAsProduct, progress, kcalFromMacros, mealForHour, MEALS } from './nutri.js'

const jogurt = { src: 'x', id: 'z1', nazwa: 'Jogurt naturalny 2%', marka: 'Mleczarnia', jednostka: 'g',
  na100: { kcal: 61, bialko: 4.3, tluszcz: 2, wegle: 6.2, blonnik: 0, cukry: 6.2, nasycone: 1.3, sol: null }, porcje: [{ nazwa: 'kubek', g: 180 }, { nazwa: 'sztuka', g: 150 }] }

describe('przeliczenia porcji', () => {
  it('gramy i ml wprost, porcja × waga porcji', () => {
    expect(toGrams(jogurt, 150, 'g')).toBe(150)
    expect(toGrams(jogurt, 2, 'kubek')).toBe(360)
    expect(toGrams(jogurt, 0.5, 'kubek')).toBe(90)
    expect(toGrams(jogurt, 1, 'nie ma takiej')).toBe(0)
    expect(toGrams(jogurt, 0, 'g')).toBe(0)
  })
  it('wartości dla masy; null zostaje null, nie zero', () => {
    const v = forGrams(jogurt.na100, 180)
    expect(v.kcal).toBe(109.8)
    expect(v.bialko).toBe(7.74)
    expect(v.sol).toBeNull()
  })
  it('pola wpisu zgodne z kontraktem (unit g|ml|porcja|szt + portion)', () => {
    const a = entryFields(jogurt, 1, 'kubek')
    expect(a).toMatchObject({ src: 'x', productId: 'z1', name: 'Jogurt naturalny 2%, Mleczarnia', qty: 1, unit: 'porcja', portion: 'kubek', grams: 180 })
    expect(a.wartosci.kcal).toBe(109.8)
    expect(a.na100).toEqual(jogurt.na100)
    expect(entryFields(jogurt, 2, 'sztuka')).toMatchObject({ unit: 'szt', portion: 'sztuka', grams: 300 })
    expect(entryFields(jogurt, 120, 'g')).toMatchObject({ unit: 'g', portion: null, grams: 120 })
  })
  it('wpis → produkt z migawki → ta sama wartość (działa bez sieci)', () => {
    const e = entryFields(jogurt, 2, 'kubek')
    const p = productFromEntry(e)
    expect(entryUnit(e)).toBe('kubek')
    expect(toGrams(p, 2, 'kubek')).toBe(360)
    expect(entryFields(p, 2, 'kubek').wartosci).toEqual(e.wartosci)
  })
  it('domyślna jednostka to gramy (ml dla płynów), domyślna ilość 100 – także gdy produkt ma porcje', () => {
    expect(defaultAmount(jogurt)).toEqual({ qty: 100, unit: 'g' })
    expect(defaultAmount({ ...jogurt, jednostka: 'ml' })).toEqual({ qty: 100, unit: 'ml' })
    expect(defaultAmount({ ...jogurt, porcje: [], jednostka: undefined })).toEqual({ qty: 100, unit: 'g' })
    // ostatnio użyta porcja nie zmienia domyślnej jednostki
    expect(defaultAmount(jogurt, { qty: 2, unit: 'kubek' })).toEqual({ qty: 100, unit: 'g' })
    // szybkie „+”: wpis 100 g, bez porcji; wartości = dokładnie „na 100 g” z listy
    const e = entryFields(jogurt, defaultAmount(jogurt).qty, defaultAmount(jogurt).unit)
    expect(e).toMatchObject({ qty: 100, unit: 'g', portion: null, grams: 100 })
    expect(e.wartosci.kcal).toBe(jogurt.na100.kcal)
    // porcje zostają do wyboru
    expect(unitsOf(jogurt)).toEqual(['g', 'kubek', 'sztuka'])
  })
})

describe('sumy dnia', () => {
  const e = (meal, kcal, bialko, extra = {}) => ({ id: 'e' + Math.random(), meal, wartosci: { kcal, bialko, tluszcz: 1.04, wegle: 2, blonnik: null }, ...extra })
  it('sumuje, pomija usunięte, zaokrągla kcal do całości i makro do 0,1 g', () => {
    const t = sum([e('obiad', 109.8, 7.74), e('obiad', 200.4, 10.11), e('obiad', 999, 99, { deleted: true }), null])
    expect(t.kcal).toBe(310)
    expect(t.bialko).toBe(17.9)
    expect(t.tluszcz).toBe(2.1)
    expect(t.blonnik).toBe(0)
  })
  it('dzieli na posiłki w kolejności dodania (id), każdy posiłek obecny', () => {
    const m = byMeal([{ id: 'e-b', meal: 'obiad' }, { id: 'e-a', meal: 'obiad' }, { id: 'e-c', meal: 'kolacja', deleted: true }])
    expect(Object.keys(m)).toEqual(MEALS.map(x => x.id))
    expect(m.obiad.map(x => x.id)).toEqual(['e-a', 'e-b'])
    expect(m.kolacja).toEqual([])
  })
  it('postęp nie wychodzi ponad 100%, nadwyżka osobno', () => {
    expect(progress(1150, 2300)).toEqual({ frac: 0.5, over: 0, left: 1150 })
    expect(progress(2500, 2300)).toEqual({ frac: 1, over: 200, left: 0 })
    expect(progress(500, 0)).toEqual({ frac: 0, over: 0, left: null })
  })
  it('kcal z makro 4/9/4 i posiłek wg godziny', () => {
    expect(kcalFromMacros({ bialko: 10, tluszcz: 10, wegle: 10 })).toBe(170)
    expect(mealForHour(7)).toBe('sniadanie'); expect(mealForHour(13)).toBe('obiad'); expect(mealForHour(23)).toBe('przekaska')
  })
})

describe('przepis', () => {
  const r = { id: 'p1', nazwa: 'Test', porcje: 2, wagaGotowego: null, skladniki: [
    { name: 'A', grams: 200, na100: { kcal: 100, bialko: 10, tluszcz: 0, wegle: 10 } },
    { name: 'B', grams: 100, na100: { kcal: 400, bialko: 0, tluszcz: 40, wegle: 0 } }] }
  it('suma składników i porcja = całość / liczba porcji', () => {
    expect(recipeTotals(r)).toMatchObject({ grams: 300, total: { kcal: 600, bialko: 20, tluszcz: 40, wegle: 20 } })
    const p = recipeAsProduct(r)
    expect(p.porcje).toEqual([{ nazwa: 'porcja', g: 150 }])
    expect(forGrams(p.na100, 150).kcal).toBe(300)
  })
  it('waga gotowego dania zmienia gęstość, nie sumę', () => {
    const p = recipeAsProduct({ ...r, wagaGotowego: 240 })
    expect(p.na100.kcal).toBe(250)
    expect(Math.round(forGrams(p.na100, p.porcje[0].g).kcal)).toBe(300)
  })
})
