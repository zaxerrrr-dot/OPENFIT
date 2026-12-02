// Wyszukiwarka po stronie aplikacji: opóźnienie po ostatnim znaku, anulowanie zapytań, które przestały być
// potrzebne, pamięć wyników na czas sesji (tylko w pamięci karty – wyniki bazy nie trafiają na dysk urządzenia)
// i „ostatnio wyszukiwane” (same frazy, na tym urządzeniu; wylogowanie je czyści razem z resztą).
import { fold } from './format.js'

export const MIN_ZNAKOW = 2
// Krótki prefiks pojawia się w trakcie pisania – czekamy chwilę dłużej, bo zaraz przyjdzie następna litera.
export const opoznienie = q => (q.length <= 3 ? 220 : 140)
export const kluczZapytania = q => fold(q).replace(/\s+/g, ' ').trim()

const LIMIT_PAMIECI = 60
export function utworzSzukacza(szukaj, { limit = 25, pamiec = new Map() } = {}) {
  let biezace = null   // { klucz, ctl, obietnica }
  return {
    /** Wynik z pamięci sesji albo undefined – pozwala pokazać listę natychmiast (np. po skasowaniu litery). */
    zPamieci: q => pamiec.get(kluczZapytania(q)),
    /** Zapytanie do serwera; poprzednie niedokończone jest anulowane. Odrzuca z e.aborted, gdy samo zostało anulowane. */
    async szukaj(q) {
      const klucz = kluczZapytania(q)
      const gotowe = pamiec.get(klucz)
      if (gotowe) { pamiec.delete(klucz); pamiec.set(klucz, gotowe); return gotowe }
      if (biezace && biezace.klucz === klucz) return biezace.obietnica
      if (biezace) biezace.ctl.abort()
      const ctl = typeof AbortController === 'undefined' ? { abort() {}, signal: null } : new AbortController()
      const obietnica = (async () => {
        const r = await szukaj(q, limit, ctl.signal)
        const wynik = { items: (r && r.items) || [], poprawione: (r && r.poprawione) || null }
        pamiec.set(klucz, wynik)
        if (pamiec.size > LIMIT_PAMIECI) pamiec.delete(pamiec.keys().next().value)
        return wynik
      })()
      const ja = { klucz, ctl, obietnica }
      biezace = ja
      try { return await obietnica } finally { if (biezace === ja) biezace = null }
    },
    anuluj() { if (biezace) { biezace.ctl.abort(); biezace = null } },
    wyczysc() { pamiec.clear() }
  }
}

// ---- ostatnio wyszukiwane (localStorage, do 8 fraz) ----
const KLUCZ = 'hfit-szukane'
const MAX = 8
const magazyn = () => { try { return globalThis.localStorage || null } catch { return null } }
export function ostatnieFrazy() {
  try { const v = JSON.parse(magazyn()?.getItem(KLUCZ) || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, MAX) : [] } catch { return [] }
}
/** Zapamiętuje frazę, po której coś dodano albo otwarto (nie każdą wpisaną literę). */
export function zapamietajFraze(q) {
  const t = String(q || '').replace(/\s+/g, ' ').trim()
  if (t.length < MIN_ZNAKOW || t.length > 60) return ostatnieFrazy()
  const k = kluczZapytania(t)
  const out = [t, ...ostatnieFrazy().filter(x => kluczZapytania(x) !== k)].slice(0, MAX)
  try { magazyn()?.setItem(KLUCZ, JSON.stringify(out)) } catch { /* brak miejsca / tryb prywatny */ }
  return out
}
export function usunFraze(q) {
  const k = kluczZapytania(q)
  const out = ostatnieFrazy().filter(x => kluczZapytania(x) !== k)
  try { magazyn()?.setItem(KLUCZ, JSON.stringify(out)) } catch { /* brak */ }
  return out
}

// Dopasowanie lokalne („Twoje”): każde słowo zapytania musi być początkiem któregoś słowa nazwy albo marki;
// dla słów ≥ 4 liter wystarczy też jedna literówka (wstawienie, brak albo zamiana litery) – „jogrt” znajdzie jogurt.
export function pasujeLokalnie(tekst, zapytanie) {
  const slowa = fold(tekst).split(/[^a-z0-9]+/).filter(Boolean)
  const q = fold(zapytanie).split(/[^a-z0-9]+/).filter(Boolean)
  if (!q.length) return false
  return q.every(w => slowa.some(s => s.startsWith(w) || (w.length >= 4 && blisko(w, s.slice(0, w.length + 1)))))
}
// odległość edycyjna ≤ 1 (bez tablicy – dwa wskaźniki)
function blisko(a, b) {
  if (a === b) return true
  for (const kand of [b, b.slice(0, a.length), b.slice(0, a.length - 1)]) if (jednaZmiana(a, kand)) return true
  return false
}
function jednaZmiana(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0, j = 0, bledy = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue }
    if (++bledy > 1) return false
    if (a.length === b.length) {
      if (a[i + 1] === b[j] && a[i] === b[j + 1]) { i += 2; j += 2 } else { i++; j++ }   // zamiana sąsiednich albo podmiana
    } else if (a.length > b.length) i++
    else j++
  }
  return bledy + (a.length - i) + (b.length - j) <= 1
}
