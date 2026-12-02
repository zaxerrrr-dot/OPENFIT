// Algorytm celu kcal i makro z ankiety profilu. Czyste funkcje, bez stanu i bez interfejsu – opis wzorów
// i przykłady: docs/ALGORYTM-CELOW.md, testy: algorytm-celow.test.js.
//
//   BMR  = Mifflin–St Jeor: 10·waga + 6,25·wzrost − 5·wiek + (5 dla M | −161 dla K)
//   TDEE = BMR × współczynnik aktywności (praca + treningi w tygodniu, 1,2–1,9)
//   cel  = TDEE ∓ tempo·7700/7, w bezpiecznych granicach (niżej)
//   makro: białko z g/kg, tłuszcz z udziału energii (z minimum g/kg), węglowodany = reszta, błonnik 14 g/1000 kcal
//
// Teksty (nazwy opcji, błędy, uwagi, „Skąd te liczby”) – słownik i18n `algo` (src/i18n/pl|en/algo.js); listy opcji
// mają gettery, bo język zmienia się w trakcie działania.
//
// To szacunek ze wzorów populacyjnych, nie porada medyczna – interfejs zawsze pokazuje wynik jako propozycję.
import { t } from '../i18n/core.js'
import { num, numPlain } from './format.js'

export const KCAL_NA_KG = 7700

export const PRACA = [
  { id: 'siedzaca', get name() { return t('algo.work.siedzaca') }, get hint() { return t('algo.work.siedzaca.hint') }, get wZdaniu() { return t('algo.work.siedzaca.in') }, f: 1.2 },
  { id: 'stojaca', get name() { return t('algo.work.stojaca') }, get hint() { return t('algo.work.stojaca.hint') }, get wZdaniu() { return t('algo.work.stojaca.in') }, f: 1.35 },
  { id: 'fizyczna', get name() { return t('algo.work.fizyczna') }, get hint() { return t('algo.work.fizyczna.hint') }, get wZdaniu() { return t('algo.work.fizyczna.in') }, f: 1.5 }
]
// Treningi w tygodniu: w profilu zapisujemy liczbę (środek przedziału), dodatek do współczynnika rośnie co 2.
export const TRENINGI = [
  { id: 0, name: '0', get label() { return t('algo.train.0') } },
  { id: 2, name: '1–2', get label() { return t('algo.train.2') } },
  { id: 4, name: '3–4', get label() { return t('algo.train.4') } },
  { id: 6, name: '5–6', get label() { return t('algo.train.6') } },
  { id: 7, name: '7+', get label() { return t('algo.train.7') } }
]
export const CELE = [
  { id: 'schudnac', get name() { return t('algo.goal.schudnac') } },
  { id: 'utrzymac', get name() { return t('algo.goal.utrzymac') } },
  { id: 'przytyc', get name() { return t('algo.goal.przytyc') } }
]
export const TEMPA = [0.25, 0.5, 0.75]
export const GRANICE = {
  minKcal: { k: 1200, m: 1500 },   // poniżej tego nie proponujemy
  maxDeficyt: 0.25,                // najwyżej 25% TDEE
  maxNadwyzka: 0.15,               // najwyżej 15% TDEE
  bialko: [1.6, 2.2],              // g na kg masy odniesienia
  bialkoMaxEnergii: 0.40,
  tluszczMinNaKg: { k: 0.9, m: 0.8 },
  tluszczUdzial: { k: 0.30, m: 0.27 },
  tluszczEnergii: [0.20, 0.35],
  blonnikNa1000: 14,
  bmiSkorygowana: 30,              // od tego BMI białko i tłuszcz liczymy od masy docelowej / skorygowanej
  zmianaWagi: 2                    // kg – od takiej zmiany proponujemy przeliczenie celu
}
export const ZAKRESY = { wiek: [13, 100], wzrost: [120, 230], waga: [30, 300] }

const r1 = v => Math.round(v * 10) / 10
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const liczba = v => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export const wiekZ = (rokUrodzenia, rok = new Date().getFullYear()) => (liczba(rokUrodzenia) == null ? null : rok - rokUrodzenia)
export const bmiZ = (waga, wzrost) => (waga > 0 && wzrost > 0 ? waga / (wzrost / 100) ** 2 : null)

/** Czego brakuje w profilu, żeby policzyć cel (nazwy pól) – pusta lista = komplet. */
export function brakiProfilu(p) {
  const out = []
  if (!p || (p.plec !== 'k' && p.plec !== 'm')) out.push('plec')
  if (!p || liczba(p.rokUrodzenia) == null) out.push('rokUrodzenia')
  if (!p || !(p.wzrost > 0)) out.push('wzrost')
  if (!p || !(p.waga > 0)) out.push('waga')
  return out
}
/** Błędy zakresów (pole → zdanie) – do formularza; puste = dane wyglądają sensownie. */
export function bledyProfilu(p, rok = new Date().getFullYear()) {
  const e = {}
  if (!p) return e
  const wiek = wiekZ(p.rokUrodzenia, rok)
  if (wiek != null && (wiek < ZAKRESY.wiek[0] || wiek > ZAKRESY.wiek[1])) e.rokUrodzenia = t('algo.err.birthYear', { from: rok - ZAKRESY.wiek[1], to: rok - ZAKRESY.wiek[0] })
  if (p.wzrost != null && (p.wzrost < ZAKRESY.wzrost[0] || p.wzrost > ZAKRESY.wzrost[1])) e.wzrost = t('algo.err.height', { from: ZAKRESY.wzrost[0], to: ZAKRESY.wzrost[1] })
  if (p.waga != null && (p.waga < ZAKRESY.waga[0] || p.waga > ZAKRESY.waga[1])) e.waga = t('algo.err.weight', { from: ZAKRESY.waga[0], to: ZAKRESY.waga[1] })
  if (p.wagaDocelowa != null && (p.wagaDocelowa < ZAKRESY.waga[0] || p.wagaDocelowa > ZAKRESY.waga[1])) e.wagaDocelowa = t('algo.err.weight', { from: ZAKRESY.waga[0], to: ZAKRESY.waga[1] })
  return e
}

export function bmr({ plec, waga, wzrost, wiek }) {
  if (!(waga > 0) || !(wzrost > 0) || !(wiek > 0)) return null
  return 10 * waga + 6.25 * wzrost - 5 * wiek + (plec === 'k' ? -161 : 5)
}
/** Współczynnik aktywności 1,2–1,9: praca (1,2 / 1,35 / 1,5) + 0,1 za każde rozpoczęte 2 treningi w tygodniu (najwyżej +0,4). */
export function wspolczynnikAktywnosci({ praca, treningi } = {}) {
  const baza = (PRACA.find(x => x.id === praca) || PRACA[0]).f
  const t = clamp(Math.round(Number(treningi) || 0), 0, 14)
  return Math.round(clamp(baza + Math.min(0.4, Math.ceil(t / 2) * 0.1), 1.2, 1.9) * 100) / 100
}

/** Masa odniesienia do białka i tłuszczu: przy BMI ≥ 30 – waga docelowa (jeśli sensowna) albo masa skorygowana. */
export function masaOdniesienia({ waga, wzrost, wagaDocelowa }) {
  const bmi = bmiZ(waga, wzrost)
  if (bmi == null || bmi < GRANICE.bmiSkorygowana) return { masa: waga, rodzaj: 'aktualna' }
  const przy25 = 25 * (wzrost / 100) ** 2
  if (wagaDocelowa > 0 && wagaDocelowa < waga) return { masa: r1(Math.max(wagaDocelowa, przy25)), rodzaj: 'docelowa' }
  return { masa: r1(przy25 + 0.25 * (waga - przy25)), rodzaj: 'skorygowana' }
}

/**
 * Propozycja celu. profil: { plec, rokUrodzenia, wzrost, waga, praca, treningi, cel, tempo, wagaDocelowa };
 * opcje.waga – aktualna waga (ostatni pomiar), gdy inna niż w profilu; opcje.rok – bieżący rok (testy).
 * Zwraca null, gdy brakuje danych, albo:
 *   { kcal, bialko, tluszcz, wegle, blonnik,            – cel (pełne gramy, kcal do 10)
 *     bmr, tdee, pal, wiek, waga, bmi,                  – skąd to się wzięło
 *     zmiana (kcal/dzień, ujemna = deficyt), tempo (rzeczywiste kg/tydz. po ograniczeniach), tempoWybrane,
 *     cel (rzeczywisty: 'utrzymac', gdy nie proponujemy deficytu), masa: { masa, rodzaj }, bialkoNaKg, tluszczNaKg,
 *     ograniczenia: [kody granic kcal], ograniczeniaMakro: [kody], uwagi: [kody] }
 */
export function policzCel(profil, { waga: wagaTeraz = null, rok = new Date().getFullYear() } = {}) {
  if (brakiProfilu(profil).length) return null
  const plec = profil.plec
  const waga = wagaTeraz > 0 ? wagaTeraz : profil.waga
  const wzrost = profil.wzrost
  const wiek = wiekZ(profil.rokUrodzenia, rok)
  const b = bmr({ plec, waga, wzrost, wiek })
  if (b == null || !(b > 0)) return null
  const pal = wspolczynnikAktywnosci(profil)
  const tdee = b * pal
  const bmi = bmiZ(waga, wzrost)
  const ograniczenia = [], uwagi = []
  let cel = ['schudnac', 'utrzymac', 'przytyc'].includes(profil.cel) ? profil.cel : 'utrzymac'
  const tempoWybrane = cel === 'utrzymac' ? 0 : clamp(Number(profil.tempo) || 0.5, 0.1, 1)

  // skrajne dane: bez porad – łagodna uwaga i ostrożniejsza propozycja
  if (wiek < 18) { uwagi.push('niepelnoletni'); if (cel === 'schudnac') { cel = 'utrzymac'; ograniczenia.push('bez-deficytu') } }
  if (wiek >= 75) uwagi.push('wiek')
  if (bmi < 18.5) { uwagi.push('niska-waga'); if (cel === 'schudnac') { cel = 'utrzymac'; if (!ograniczenia.includes('bez-deficytu')) ograniczenia.push('bez-deficytu') } }
  if (bmi >= 40) uwagi.push('wysokie-bmi')
  if (cel === 'schudnac' && profil.wagaDocelowa > 0 && bmiZ(profil.wagaDocelowa, wzrost) < 18.5) uwagi.push('niska-docelowa')
  if (cel === 'schudnac' && profil.wagaDocelowa > 0 && profil.wagaDocelowa >= waga) uwagi.push('cel-osiagniety')
  if (cel === 'przytyc' && profil.wagaDocelowa > 0 && profil.wagaDocelowa <= waga) uwagi.push('cel-osiagniety')

  const minKcal = GRANICE.minKcal[plec]
  let kcal = tdee
  if (cel === 'schudnac') {
    let deficyt = tempoWybrane * KCAL_NA_KG / 7
    if (deficyt > GRANICE.maxDeficyt * tdee) { deficyt = GRANICE.maxDeficyt * tdee; ograniczenia.push('deficyt-25') }
    kcal = tdee - deficyt
    if (kcal < b) { kcal = b; ograniczenia.push('bmr') }
  } else if (cel === 'przytyc') {
    let nadwyzka = tempoWybrane * KCAL_NA_KG / 7
    if (nadwyzka > GRANICE.maxNadwyzka * tdee) { nadwyzka = GRANICE.maxNadwyzka * tdee; ograniczenia.push('nadwyzka-15') }
    kcal = tdee + nadwyzka
  }
  // Minimum obowiązuje przy każdym celu. Gdy samo zapotrzebowanie wychodzi poniżej minimum (drobna, starsza,
  // siedząca osoba), nie proponujemy mniej – wzory bywają tu niedokładne – i mówimy o tym wprost.
  if (kcal < minKcal) {
    kcal = minKcal; ograniczenia.push('minimum')
    if (tdee < minKcal) { uwagi.push('niskie-zapotrzebowanie'); cel = 'utrzymac' }
  }
  kcal = Math.round(kcal / 10) * 10
  const zmiana = kcal - Math.round(tdee)
  const tempo = cel === 'utrzymac' ? 0 : Math.round(Math.abs(kcal - tdee) * 7 / KCAL_NA_KG * 20) / 20

  const makro = policzMakro({ kcal, plec, waga, wzrost, wagaDocelowa: profil.wagaDocelowa, cel, tempo: tempoWybrane, treningi: profil.treningi })
  return {
    kcal, ...makro.gramy,
    bmr: Math.round(b), tdee: Math.round(tdee), pal, wiek, waga: r1(waga), bmi: r1(bmi),
    zmiana, tempo, tempoWybrane, cel, celWybrany: profil.cel || 'utrzymac',
    masa: makro.masa, bialkoNaKg: makro.bialkoNaKg, tluszczNaKg: makro.tluszczNaKg,
    ograniczenia, ograniczeniaMakro: makro.ograniczenia, uwagi
  }
}

/** Białko g/kg wg celu: utrzymanie 1,6 · masa 1,8 · redukcja 1,8; +0,2 od 3 treningów; +0,2 przy redukcji w tempie ≥ 0,75; 1,6–2,2. */
export function bialkoNaKg({ cel, tempo, treningi }) {
  let g = cel === 'utrzymac' ? 1.6 : 1.8
  if ((Number(treningi) || 0) >= 3) g += 0.2
  if (cel === 'schudnac' && tempo >= 0.75) g += 0.2
  return r1(clamp(g, GRANICE.bialko[0], GRANICE.bialko[1]))
}

export function policzMakro({ kcal, plec, waga, wzrost, wagaDocelowa = null, cel = 'utrzymac', tempo = 0, treningi = 0 }) {
  const masa = masaOdniesienia({ waga, wzrost, wagaDocelowa })
  const ograniczenia = []
  const naKg = bialkoNaKg({ cel, tempo, treningi })
  let bialko = masa.masa * naKg
  const maxB = kcal * GRANICE.bialkoMaxEnergii / 4
  if (bialko > maxB) { bialko = maxB; ograniczenia.push('bialko-40') }
  bialko = Math.round(bialko)

  const [minE, maxE] = GRANICE.tluszczEnergii
  const lo = Math.max(masa.masa * GRANICE.tluszczMinNaKg[plec], kcal * minE / 9)
  const hi = kcal * maxE / 9
  let tluszcz = kcal * GRANICE.tluszczUdzial[plec] / 9
  if (tluszcz < lo) tluszcz = lo
  if (tluszcz > hi) { tluszcz = hi; ograniczenia.push('tluszcz-35') }
  tluszcz = Math.round(tluszcz)

  const wegle = Math.max(0, Math.round((kcal - bialko * 4 - tluszcz * 9) / 4))
  const blonnik = Math.round(kcal * GRANICE.blonnikNa1000 / 1000)
  return {
    gramy: { bialko, tluszcz, wegle, blonnik }, masa, ograniczenia,
    bialkoNaKg: r1(bialko / masa.masa), tluszczNaKg: r1(tluszcz / masa.masa)
  }
}

/** Czy zaproponować przeliczenie celu: waga zmieniła się o ≥ 2 kg względem tej, z której liczono (albo odłożono). */
export function zmianaWagi(profil, wagaTeraz) {
  if (!profil || !(wagaTeraz > 0)) return null
  const baza = profil.wagaObliczen > 0 ? profil.wagaObliczen : null
  if (baza == null) return null
  const odlozono = profil.odlozonoPrzy > 0 ? profil.odlozonoPrzy : null
  const od = odlozono != null ? odlozono : baza
  if (Math.abs(wagaTeraz - od) < GRANICE.zmianaWagi - 1e-9) return null
  return { z: baza, na: wagaTeraz, roznica: r1(wagaTeraz - baza) }
}

// ---- „Skąd te liczby”: krótkie zdania w języku interfejsu (słownik `algo`) ----
// liczby wg języka: całkowite z lib/format num() („1780” / “1,780”), ułamki bez zbędnych zer („1,4” / “1.4”)
const n0 = v => num(v)
const nd = (v, d) => numPlain(Number(v), d)
const OGRANICZENIA = {
  'deficyt-25': () => t('algo.limit.deficit25'),
  bmr: () => t('algo.limit.bmr'),
  minimum: w => t('algo.limit.minimum', { kcal: n0(w.plec === 'k' ? GRANICE.minKcal.k : GRANICE.minKcal.m) }),
  'nadwyzka-15': () => t('algo.limit.surplus15'),
  'bez-deficytu': () => t('algo.limit.noDeficit')
}
const UWAGI = {
  niepelnoletni: () => t('algo.note.minor'),
  wiek: () => t('algo.note.age'),
  'niska-waga': () => t('algo.note.lowWeight'),
  'wysokie-bmi': () => t('algo.note.highBmi'),
  'niskie-zapotrzebowanie': () => t('algo.note.lowNeed'),
  'niska-docelowa': () => t('algo.note.lowTarget'),
  'cel-osiagniety': () => t('algo.note.goalReached')
}
export const opisOgraniczenia = (kod, wynik, profil) => { const o = OGRANICZENIA[kod]; return o ? o({ ...wynik, plec: profil && profil.plec }) : null }
export const opisUwagi = kod => (UWAGI[kod] ? UWAGI[kod]() : null)

/** Kroki wyliczenia do sekcji „Skąd te liczby”: [{ nazwa, wartosc, opis }]. */
export function wyjasnienie(w, profil) {
  if (!w) return []
  const work = (PRACA.find(x => x.id === profil.praca) || PRACA[0]).wZdaniu
  const tren = Number(profil.treningi) || 0
  const kg = nd(w.masa.masa, 1)
  const masaOpis = w.masa.rodzaj === 'docelowa' ? t('algo.why.mass.docelowa', { kg }) : w.masa.rodzaj === 'skorygowana' ? t('algo.why.mass.skorygowana', { kg }) : `${kg} kg`
  const pal = nd(w.pal, 2)
  const out = [
    { nazwa: t('algo.why.bmr'), wartosc: `${n0(w.bmr)} kcal`, opis: t('algo.why.bmr.desc', { kg: nd(w.waga, 1), cm: n0(profil.wzrost), age: w.wiek, sex: profil.plec === 'k' ? t('algo.why.sex.k') : t('algo.why.sex.m') }) },
    { nazwa: t('algo.why.tdee'), wartosc: `${n0(w.tdee)} kcal`, opis: !tren ? t('algo.why.tdee.descNone', { pal, work }) : tren >= 7 ? t('algo.why.tdee.desc7', { pal, work }) : t('algo.why.tdee.desc', { pal, work, n: tren }) }
  ]
  if (w.cel === 'utrzymac') out.push({ nazwa: t('algo.why.goal'), wartosc: `${n0(w.kcal)} kcal`, opis: w.uwagi.includes('niskie-zapotrzebowanie') ? t('algo.why.goal.minimum') : w.ograniczenia.includes('bez-deficytu') ? t('algo.why.goal.noDeficit') : t('algo.why.goal.keep') })
  else out.push({ nazwa: w.cel === 'schudnac' ? t('algo.why.deficit') : t('algo.why.surplus'), wartosc: `${w.zmiana > 0 ? '+' : '−'}${n0(Math.abs(w.zmiana))} kcal`,
    opis: t('algo.why.change.desc', { rate: nd(w.tempo, 2), perKg: n0(KCAL_NA_KG), kcal: n0(w.kcal) }) })
  const om = w.ograniczeniaMakro || []
  out.push({ nazwa: t('common.nut.bialko'), wartosc: `${n0(w.bialko)} g`, opis: t('algo.why.protein.desc', { perKg: nd(w.bialkoNaKg, 1), mass: masaOpis }) + (om.includes('bialko-40') ? t('algo.why.protein.capped') : '') })
  out.push({ nazwa: t('common.nut.tluszcz'), wartosc: `${n0(w.tluszcz)} g`, opis: t('algo.why.fat.desc', { pct: Math.round(w.tluszcz * 9 / w.kcal * 100), perKg: nd(w.tluszczNaKg, 1) }) + (om.includes('tluszcz-35') ? t('algo.why.fat.capped') : '') })
  out.push({ nazwa: t('common.nut.wegle'), wartosc: `${n0(w.wegle)} g`, opis: t('algo.why.carbs.desc') })
  out.push({ nazwa: t('common.nut.blonnik'), wartosc: `${n0(w.blonnik)} g`, opis: t('algo.why.fibre.desc', { g: GRANICE.blonnikNa1000 }) })
  return out
}

/** Rekord celu (kolekcja targets, id „domyslny”) z propozycji – z migawką wejścia w polu `kalkulator`. */
export function celZPropozycji(w, profil, poprzedni = null) {
  return {
    ...(poprzedni || {}), id: 'domyslny', rodzaj: 'domyslny', od: (poprzedni && poprzedni.od) ?? null,
    kcal: w.kcal, bialko: w.bialko, tluszcz: w.tluszcz, wegle: w.wegle, blonnik: w.blonnik,
    kalkulator: { wersja: 2, plec: profil.plec, rokUrodzenia: profil.rokUrodzenia, wzrost: profil.wzrost, waga: w.waga, praca: profil.praca || 'siedzaca',
      treningi: Number(profil.treningi) || 0, cel: w.celWybrany, tempo: w.tempoWybrane, bmr: w.bmr, tdee: w.tdee }
  }
}
