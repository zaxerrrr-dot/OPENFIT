import { describe, it, expect } from 'vitest'
import '../i18n/index.js'   // słowniki (teksty „Skąd te liczby” idą przez i18n; język testów: pl)
import { bmr, wspolczynnikAktywnosci, policzCel, policzMakro, bialkoNaKg, masaOdniesienia, zmianaWagi, brakiProfilu, bledyProfilu, wyjasnienie,
  celZPropozycji, opisOgraniczenia, opisUwagi, GRANICE } from './algorytm-celow.js'

const ROK = 2026
const M = { plec: 'm', rokUrodzenia: 1996, wzrost: 180, waga: 80, praca: 'siedzaca', treningi: 4, cel: 'schudnac', tempo: 0.5 }
const K = { plec: 'k', rokUrodzenia: 1991, wzrost: 165, waga: 68, praca: 'siedzaca', treningi: 2, cel: 'schudnac', tempo: 0.5 }
const kcalMakro = w => w.bialko * 4 + w.tluszcz * 9 + w.wegle * 4
const licz = (p, o = {}) => policzCel(p, { rok: ROK, ...o })

describe('BMR i aktywność', () => {
  it('Mifflin–St Jeor: M +5, K −161', () => {
    expect(bmr({ plec: 'm', waga: 80, wzrost: 180, wiek: 30 })).toBe(1780)
    expect(bmr({ plec: 'k', waga: 80, wzrost: 180, wiek: 30 })).toBe(1614)
    expect(bmr({ plec: 'k', waga: 68, wzrost: 165, wiek: 35 })).toBe(1375.25)
    expect(bmr({ plec: 'm', waga: null, wzrost: 180, wiek: 30 })).toBeNull()
  })
  it('współczynnik 1,2–1,9 z pracy i treningów', () => {
    expect(wspolczynnikAktywnosci({ praca: 'siedzaca', treningi: 0 })).toBe(1.2)
    expect(wspolczynnikAktywnosci({ praca: 'siedzaca', treningi: 2 })).toBe(1.3)
    expect(wspolczynnikAktywnosci({ praca: 'siedzaca', treningi: 4 })).toBe(1.4)
    expect(wspolczynnikAktywnosci({ praca: 'stojaca', treningi: 4 })).toBe(1.55)
    expect(wspolczynnikAktywnosci({ praca: 'fizyczna', treningi: 6 })).toBe(1.8)
    expect(wspolczynnikAktywnosci({ praca: 'fizyczna', treningi: 7 })).toBe(1.9)
    expect(wspolczynnikAktywnosci({ praca: 'fizyczna', treningi: 14 })).toBe(1.9)
    expect(wspolczynnikAktywnosci({})).toBe(1.2)
    for (const praca of ['siedzaca', 'stojaca', 'fizyczna']) for (let t = 0; t <= 14; t++) {
      const f = wspolczynnikAktywnosci({ praca, treningi: t })
      expect(f).toBeGreaterThanOrEqual(1.2); expect(f).toBeLessThanOrEqual(1.9)
    }
  })
})

describe('cel kcal', () => {
  it('redukcja 0,5 kg/tydz. = 550 kcal deficytu (7700 kcal/kg)', () => {
    const w = licz(M)
    expect(w.bmr).toBe(1780); expect(w.pal).toBe(1.4); expect(w.tdee).toBe(2492)
    expect(w.kcal).toBe(1940)                       // 2492 − 550 = 1942 → do 10
    expect(w.zmiana).toBe(-552); expect(w.tempo).toBe(0.5)
    expect(w.ograniczenia).toEqual([])
  })
  it('utrzymanie = TDEE, masa 0,25 kg/tydz. = +275 kcal', () => {
    expect(licz({ ...M, cel: 'utrzymac' }).kcal).toBe(2490)
    const w = licz({ ...M, cel: 'przytyc', tempo: 0.25 })
    expect(w.kcal).toBe(2770); expect(w.tempo).toBe(0.25)
  })
  it('nadwyżka najwyżej 15% TDEE', () => {
    const w = licz({ ...K, cel: 'przytyc', tempo: 0.75, treningi: 0 })      // TDEE 1650, 825 kcal > 15%
    expect(w.tdee).toBe(1650); expect(w.kcal).toBe(1900)
    expect(w.ograniczenia).toContain('nadwyzka-15'); expect(w.tempo).toBeLessThan(0.75)
  })
  it('deficyt najwyżej 25% TDEE', () => {
    const w = licz({ ...M, praca: 'fizyczna', treningi: 7, tempo: 0.75, waga: 60, wzrost: 170 })   // BMR 1532,5 · 1,9 = 2912; 825 kcal > 25%? nie (728) – tak
    expect(w.ograniczenia).toContain('deficyt-25')
    expect(w.kcal).toBe(Math.round(w.tdee * 0.75 / 10) * 10)
  })
  it('nie poniżej BMR i nie poniżej minimum 1200 K / 1500 M', () => {
    const k = licz({ ...K, treningi: 0, tempo: 0.75 })    // BMR 1375, TDEE 1650 → 25% = 1238 < BMR
    expect(k.kcal).toBe(1380); expect(k.ograniczenia).toEqual(expect.arrayContaining(['deficyt-25', 'bmr']))
    const mala = licz({ plec: 'k', rokUrodzenia: 1956, wzrost: 150, waga: 45, praca: 'siedzaca', treningi: 0, cel: 'schudnac', tempo: 0.5 })
    expect(mala.bmr).toBe(877)
    expect(mala.tdee).toBe(1052)                          // zapotrzebowanie poniżej minimum: proponujemy minimum i mówimy dlaczego
    expect(mala.kcal).toBe(1200); expect(mala.uwagi).toContain('niskie-zapotrzebowanie'); expect(mala.cel).toBe('utrzymac')
    expect(licz({ ...mala, plec: 'k', rokUrodzenia: 1956, wzrost: 150, waga: 45, praca: 'siedzaca', treningi: 0, cel: 'utrzymac' }).kcal).toBe(1200)
    const m = licz({ plec: 'm', rokUrodzenia: 1960, wzrost: 165, waga: 58, praca: 'siedzaca', treningi: 0, cel: 'schudnac', tempo: 0.75 })
    expect(m.kcal).toBe(1500); expect(m.ograniczenia).toContain('minimum')
    for (const p of [M, K]) for (const tempo of [0.25, 0.5, 0.75]) for (const treningi of [0, 2, 4, 6, 7]) {
      const w = licz({ ...p, tempo, treningi })
      expect(w.kcal).toBeGreaterThanOrEqual(GRANICE.minKcal[p.plec])
      expect(w.kcal).toBeGreaterThanOrEqual(w.bmr - 5)
      expect(w.tdee - w.kcal).toBeLessThanOrEqual(w.tdee * 0.25 + 5)
    }
  })
  it('aktualna waga z pomiaru zastępuje wagę z ankiety', () => {
    const w = licz(M, { waga: 76 })
    expect(w.waga).toBe(76); expect(w.bmr).toBe(1740)
  })
  it('brak danych → null; braki i błędy zakresów nazwane', () => {
    expect(licz({ ...M, wzrost: null })).toBeNull()
    expect(licz(null)).toBeNull()
    expect(brakiProfilu({ plec: 'k' })).toEqual(['rokUrodzenia', 'wzrost', 'waga'])
    expect(brakiProfilu(M)).toEqual([])
    expect(Object.keys(bledyProfilu({ rokUrodzenia: 2020, wzrost: 20, waga: 500 }, ROK))).toEqual(['rokUrodzenia', 'wzrost', 'waga'])
    expect(bledyProfilu(M, ROK)).toEqual({})
  })
})

describe('makro', () => {
  it('suma makro = cel ±5 kcal, pełne gramy, błonnik 14 g/1000 kcal – w całej siatce profili', () => {
    for (const plec of ['k', 'm']) for (const waga of [50, 68, 80, 110, 150]) for (const cel of ['schudnac', 'utrzymac', 'przytyc']) for (const treningi of [0, 4, 7]) {
      const w = licz({ plec, rokUrodzenia: 1990, wzrost: plec === 'k' ? 165 : 180, waga, praca: 'stojaca', treningi, cel, tempo: 0.5 })
      expect(Math.abs(kcalMakro(w) - w.kcal)).toBeLessThanOrEqual(5)
      expect([w.bialko, w.tluszcz, w.wegle, w.blonnik].every(Number.isInteger)).toBe(true)
      expect(w.blonnik).toBe(Math.round(w.kcal * 14 / 1000))
      expect(w.wegle).toBeGreaterThan(0)
      expect(w.bialko * 4 / w.kcal).toBeLessThanOrEqual(0.405)
      const tl = w.tluszcz * 9 / w.kcal
      expect(tl).toBeGreaterThanOrEqual(0.195); expect(tl).toBeLessThanOrEqual(0.355)
    }
  })
  it('białko 1,6–2,2 g/kg: więcej przy redukcji, treningach i ostrym tempie', () => {
    expect(bialkoNaKg({ cel: 'utrzymac', treningi: 0 })).toBe(1.6)
    expect(bialkoNaKg({ cel: 'utrzymac', treningi: 4 })).toBe(1.8)
    expect(bialkoNaKg({ cel: 'przytyc', treningi: 4 })).toBe(2.0)
    expect(bialkoNaKg({ cel: 'schudnac', tempo: 0.5, treningi: 0 })).toBe(1.8)
    expect(bialkoNaKg({ cel: 'schudnac', tempo: 0.5, treningi: 4 })).toBe(2.0)
    expect(bialkoNaKg({ cel: 'schudnac', tempo: 0.75, treningi: 0 })).toBe(2.0)
    expect(bialkoNaKg({ cel: 'schudnac', tempo: 0.75, treningi: 6 })).toBe(2.2)
    const w = licz(M)
    expect(w.bialko).toBe(160); expect(w.bialkoNaKg).toBe(2)
  })
  it('tłuszcz: K 30% energii i min. 0,9 g/kg, M 27% i min. 0,8 g/kg', () => {
    const k = policzMakro({ kcal: 2000, plec: 'k', waga: 60, wzrost: 165 })
    const m = policzMakro({ kcal: 2000, plec: 'm', waga: 60, wzrost: 165 })
    expect(k.gramy.tluszcz).toBe(67); expect(m.gramy.tluszcz).toBe(60)
    expect(policzMakro({ kcal: 2000, plec: 'k', waga: 80, wzrost: 175 }).gramy.tluszcz).toBe(72)   // 0,9 g/kg > 30% (67 g)
    expect(policzMakro({ kcal: 2000, plec: 'm', waga: 80, wzrost: 175 }).gramy.tluszcz).toBe(64)   // 0,8 g/kg > 27% (60 g)
    expect(policzMakro({ kcal: 1500, plec: 'k', waga: 70, wzrost: 170 }).gramy.tluszcz).toBe(58)   // 0,9 g/kg = 63 g, ale najwyżej 35% energii
  })
  it('duża nadwaga (BMI ≥ 30): białko i tłuszcz od masy docelowej albo skorygowanej', () => {
    expect(masaOdniesienia({ waga: 80, wzrost: 180 })).toEqual({ masa: 80, rodzaj: 'aktualna' })
    const s = masaOdniesienia({ waga: 120, wzrost: 175 })                   // BMI 39,2; masa przy BMI 25 = 76,6
    expect(s.rodzaj).toBe('skorygowana'); expect(s.masa).toBe(87.4)
    expect(masaOdniesienia({ waga: 120, wzrost: 175, wagaDocelowa: 90 })).toEqual({ masa: 90, rodzaj: 'docelowa' })
    expect(masaOdniesienia({ waga: 120, wzrost: 175, wagaDocelowa: 60 }).masa).toBe(76.6)   // nie niżej niż BMI 25
    const w = licz({ plec: 'm', rokUrodzenia: 1986, wzrost: 175, waga: 120, praca: 'siedzaca', treningi: 2, cel: 'schudnac', tempo: 0.5, wagaDocelowa: 90 })
    expect(w.bialko).toBe(162)                                              // 1,8 g/kg × 90 kg, nie × 120
    expect(w.masa.rodzaj).toBe('docelowa')
  })
})

describe('skrajne dane: łagodna uwaga zamiast deficytu', () => {
  it('niska waga albo niepełnoletni: bez deficytu', () => {
    const w = licz({ ...K, waga: 47, wzrost: 170 })       // BMI 16,3
    expect(w.cel).toBe('utrzymac'); expect(w.kcal).toBe(Math.round(w.tdee / 10) * 10)
    expect(w.uwagi).toContain('niska-waga'); expect(w.ograniczenia).toContain('bez-deficytu')
    const n = licz({ ...M, rokUrodzenia: 2010 })
    expect(n.uwagi).toContain('niepelnoletni'); expect(n.cel).toBe('utrzymac')
    expect(licz({ ...M, waga: 140, wzrost: 170 }).uwagi).toContain('wysokie-bmi')
    expect(licz({ ...K, wagaDocelowa: 45 }).uwagi).toContain('niska-docelowa')
    expect(licz({ ...K, wagaDocelowa: 70 }).uwagi).toContain('cel-osiagniety')
  })
  it('każdy kod ma zdanie po polsku, bez słów „musisz”, „dieta”, „lekarz zaleca”', () => {
    for (const kod of ['deficyt-25', 'bmr', 'minimum', 'nadwyzka-15', 'bez-deficytu']) expect(opisOgraniczenia(kod, licz(K), K)).toMatch(/\.$/)
    for (const kod of ['niepelnoletni', 'wiek', 'niska-waga', 'wysokie-bmi', 'niskie-zapotrzebowanie', 'niska-docelowa', 'cel-osiagniety']) { expect(opisUwagi(kod)).toBeTruthy(); expect(opisUwagi(kod)).not.toMatch(/musisz|powinieneś|powinnaś/) }
    expect(opisOgraniczenia('minimum', licz(K), K)).toContain('1200'); expect(opisOgraniczenia('minimum', licz(M), M)).toContain('1500')
  })
})

describe('zmiana wagi i zapis', () => {
  it('propozycja przeliczenia od ±2 kg względem wagi z obliczeń; odłożona wraca po kolejnych 2 kg', () => {
    const p = { ...M, wagaObliczen: 80 }
    expect(zmianaWagi(p, 79)).toBeNull(); expect(zmianaWagi(p, 81.9)).toBeNull()
    expect(zmianaWagi(p, 78)).toEqual({ z: 80, na: 78, roznica: -2 })
    expect(zmianaWagi(p, 82.5).roznica).toBe(2.5)
    expect(zmianaWagi({ ...p, odlozonoPrzy: 78 }, 77)).toBeNull()
    expect(zmianaWagi({ ...p, odlozonoPrzy: 78 }, 76).roznica).toBe(-4)
    expect(zmianaWagi(M, 70)).toBeNull()                  // cel nie był liczony z ankiety
    expect(zmianaWagi(null, 70)).toBeNull()
  })
  it('wyjaśnienie: BMR → TDEE → deficyt → makro; rekord celu z migawką wejścia', () => {
    const w = licz(M), kroki = wyjasnienie(w, M)
    expect(kroki.map(k => k.nazwa)).toEqual(['Przemiana spoczynkowa (BMR)', 'Z aktywnością (TDEE)', 'Deficyt', 'Białko', 'Tłuszcz', 'Węglowodany', 'Błonnik'])
    expect(kroki[0].wartosc).toBe('1780 kcal'); expect(kroki[1].opis).toContain('1,4'); expect(kroki[2].wartosc).toBe('−552 kcal')
    expect(wyjasnienie(licz({ ...M, cel: 'utrzymac' }), M)[2].nazwa).toBe('Cel')
    // granice makro nie są alarmem – trafiają do opisu kroku, nie do listy ograniczeń kcal
    const ciasno = licz({ ...K, treningi: 4, tempo: 0.75 })
    expect(ciasno.ograniczeniaMakro).toContain('tluszcz-35'); expect(ciasno.ograniczenia).not.toContain('tluszcz-35')
    expect(wyjasnienie(ciasno, K).find(k => k.nazwa === 'Tłuszcz').opis).toContain('Ograniczony do 35%')
    const t = celZPropozycji(w, M, { id: 'domyslny', _ts: 5, od: null, blonnik: 99 })
    expect(t).toMatchObject({ id: 'domyslny', rodzaj: 'domyslny', kcal: 1940, bialko: 160, blonnik: 27 })
    expect(t.kalkulator).toMatchObject({ wersja: 2, waga: 80, tempo: 0.5, cel: 'schudnac', tdee: 2492 })
  })
})
