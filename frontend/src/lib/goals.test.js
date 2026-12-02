import { describe, it, expect } from 'vitest'
import { targetFor, macrosFromKcal, splitOf, balanceMacros, macrosFromWeight } from './goals.js'
import { num, parseNum, plural, fold, amountLabel } from './format.js'
import { weekDays, weekStart, addDays, relLabel, diffDays } from './dates.js'
import { normalizeEan } from './scan-web.js'

describe('cele', () => {
  it('cel treningowy w dni z wzorca (0 = niedziela), inaczej domyślny; nagrobek wyłącza', () => {
    const base = { id: 'domyslny', rodzaj: 'domyslny', kcal: 2300 }, tr = { id: 'trening', rodzaj: 'trening', kcal: 2600, dniTygodnia: [1, 3, 5] }
    expect(targetFor('2026-12-02', [base, tr]).kcal).toBe(2600)   // środa
    expect(targetFor('2026-12-03', [base, tr]).kcal).toBe(2300)   // czwartek
    expect(targetFor('2026-12-02', [base, { ...tr, deleted: true }]).kcal).toBe(2300)
    expect(targetFor('2026-12-02', [])).toBeNull()
  })
})
describe('makro z celu kcal', () => {
  const kcalOf = m => m.bialko * 4 + m.tluszcz * 9 + m.wegle * 4
  it('domyślny podział 25/30/45% energii, pełne gramy, suma ±5 kcal', () => {
    expect(macrosFromKcal(2000)).toEqual({ bialko: 125, tluszcz: 67, wegle: 224 })
    for (const kcal of [1200, 1537, 1850, 2000, 2300, 2611, 3000, 3999]) {
      const m = macrosFromKcal(kcal)
      expect(Math.abs(kcalOf(m) - kcal)).toBeLessThanOrEqual(5)
      expect(Object.values(m).every(Number.isInteger)).toBe(true)
      expect(Math.abs(m.bialko * 4 / kcal - 0.25)).toBeLessThan(0.01)
      expect(Math.abs(m.tluszcz * 9 / kcal - 0.30)).toBeLessThan(0.01)
    }
    expect(macrosFromKcal(0)).toEqual({ bialko: 0, tluszcz: 0, wegle: 0 })
  })
  it('ręcznie ustawione proporcje zostają przy zmianie kcal', () => {
    const mine = { kcal: 2000, bialko: 200, tluszcz: 67, wegle: 150 }          // 40 / 30 / 30%
    const s = splitOf(mine)
    expect(Math.round(s.bialko * 100)).toBe(40)
    const m = macrosFromKcal(2500, s)
    expect(Math.abs(kcalOf(m) - 2500)).toBeLessThanOrEqual(5)
    expect(Math.round(m.bialko * 4 / 2500 * 100)).toBe(40)
    expect(Math.round(m.tluszcz * 9 / 2500 * 100)).toBe(30)
    expect(splitOf({ bialko: null, tluszcz: null, wegle: null })).toBeNull()
    // wpisywanie kcal cyfra po cyfrze („2”, „25”, „250”, „2500”) z zapamiętanymi proporcjami kończy tak samo
    let last; for (const k of [2, 25, 250, 2500]) last = macrosFromKcal(k, s)
    expect(last).toEqual(m)
  })
  it('„Wyrównaj” rozkłada różnicę na wszystkie trzy makra w obecnych proporcjach', () => {
    const t = { kcal: 2600, bialko: 160, tluszcz: 70, wegle: 255 }             // makro = 2290 kcal, brakuje 310
    const m = balanceMacros(t)
    expect(Math.abs(kcalOf(m) - 2600)).toBeLessThanOrEqual(5)
    expect(m.bialko).toBeGreaterThan(t.bialko); expect(m.tluszcz).toBeGreaterThan(t.tluszcz); expect(m.wegle).toBeGreaterThan(t.wegle)
    const before = splitOf(t), after = splitOf(m)
    for (const k of ['bialko', 'tluszcz', 'wegle']) expect(Math.abs(after[k] - before[k])).toBeLessThan(0.01)
    // w dół też, i bez makro – podział domyślny
    const down = balanceMacros({ kcal: 1800, bialko: 160, tluszcz: 70, wegle: 255 })
    expect(Math.abs(kcalOf(down) - 1800)).toBeLessThanOrEqual(5)
    expect(down.tluszcz).toBeLessThan(70)
    expect(balanceMacros({ kcal: 2000, bialko: 0, tluszcz: 0, wegle: 0 })).toEqual(macrosFromKcal(2000))
    // tylko tłuszcz ustawiony: nie ma czym wyrównać po 4 kcal/g – zostaje zaokrąglenie do grama tłuszczu
    expect(Math.abs(kcalOf(balanceMacros({ kcal: 2000, bialko: 0, tluszcz: 100, wegle: 0 })) - 2000)).toBeLessThanOrEqual(5)
  })
})
describe('makro z wagi', () => {
  it('bez profilu: 1,6 g/kg białka, tłuszcz 27% energii (min. 0,8 g/kg), reszta węglowodany; suma ±5 kcal', () => {
    const m = macrosFromWeight(2300, 82.4)
    expect(m).toMatchObject({ bialko: 132, tluszcz: 69 })
    expect(Math.abs(m.bialko * 4 + m.tluszcz * 9 + m.wegle * 4 - 2300)).toBeLessThanOrEqual(5)
  })
  it('z profilem: redukcja i treningi podnoszą białko, płeć zmienia tłuszcz', () => {
    const m = macrosFromWeight(1800, 70, { plec: 'k', wzrost: 168, cel: 'schudnac', tempo: 0.5, treningi: 4 })
    expect(m.bialko).toBe(140)                               // 1,8 + 0,2 (treningi) g/kg
    expect(m.tluszcz).toBe(63)                               // 0,9 g/kg > 30% energii (60 g)
    expect(Math.abs(m.bialko * 4 + m.tluszcz * 9 + m.wegle * 4 - 1800)).toBeLessThanOrEqual(5)
  })
  it('granice: białko ≤ 40% kcal, tłuszcz 20–35% kcal, węglowodany ≥ 0; bez wagi – null', () => {
    const low = macrosFromWeight(1200, 130)                 // duża waga, mały cel
    expect(low.bialko).toBe(120)                            // 40% z 1200 kcal
    expect(low.tluszcz).toBe(47)                            // 35% z 1200 kcal
    expect(low.wegle).toBeGreaterThanOrEqual(0)
    const high = macrosFromWeight(3500, 50)                 // mała waga, duży cel
    expect(high.tluszcz).toBe(105)                          // 27% energii – powyżej minimum 20%
    expect(macrosFromWeight(2000, null)).toBeNull(); expect(macrosFromWeight(0, 80)).toBeNull()
  })
})
describe('liczby, słowa, daty po polsku', () => {
  it('przecinek dziesiętny, odstęp od pięciu cyfr', () => {
    expect(num(1234)).toBe('1234'); expect(num(12345)).toBe('12 345'); expect(num(7.74, 1)).toBe('7,7'); expect(num(7.0, 1)).toBe('7'); expect(num(null)).toBe('–')
    expect(parseNum('12,5')).toBe(12.5); expect(parseNum('12.5')).toBe(12.5); expect(parseNum('')).toBeNull(); expect(parseNum('1,2,3')).toBeNull()
    expect(amountLabel(1.5, 'kromka')).toBe('1,5 × kromka')
  })
  it('liczba mnoga i wyszukiwanie bez polskich znaków', () => {
    const f = { one: 'produkt', few: 'produkty', many: 'produktów' }
    expect([1, 2, 5, 12, 22, 25, 112].map(n => plural(n, f))).toEqual(['produkt', 'produkty', 'produktów', 'produktów', 'produkty', 'produktów', 'produktów'])
    expect(fold('Żółć gęślą jaźń Łosoś')).toBe('zolc gesla jazn losos')
  })
  it('tydzień od poniedziałku, etykiety dni', () => {
    expect(weekStart('2026-12-02')).toBe('2026-11-30')
    expect(weekDays('2026-12-06')[6]).toBe('2026-12-06')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(diffDays('2026-03-30', '2026-03-28')).toBe(2)          // przez zmianę czasu
    expect(relLabel('2026-12-01', '2026-12-02')).toBe('Wczoraj'); expect(relLabel('2026-11-28', '2026-12-02')).toBe('Sobota')
  })
  it('kody: EAN-13, EAN-8, UPC-A → EAN-13; zła cyfra kontrolna odpada', () => {
    expect(normalizeEan('5900000000015')).toBe('5900000000015')
    expect(normalizeEan('5900000000017')).toBeNull()
    expect(normalizeEan('036000291452')).toBe('0036000291452')
    expect(normalizeEan('96385074')).toBe('96385074')
    expect(normalizeEan('123')).toBeNull()
  })
})
