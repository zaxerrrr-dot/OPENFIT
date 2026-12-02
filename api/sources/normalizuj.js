// Pomocnicze funkcje wyszukiwarki (B) na bazie api/sources/normalize.js (A).
// Python-bliźniak normalizacji: tools/import/wspolne.py (normalizuj, normalizuj_ean).
import { normalizeName, normalizeEan } from './normalize.js';

export const normalizuj = normalizeName;

/** EAN: jak normalizeEan (A) + GTIN-14 z wiodącym zerem → EAN-13 (tak zapisuje potok importu). */
export function normalizujEan(kod) {
  let k = normalizeEan(kod);
  if (k && k.length === 14 && k.startsWith('0')) k = k.slice(1);
  return k;
}

/** Poprawna cyfra kontrolna EAN-8/EAN-13. */
export function eanPoprawny(k) {
  if (!/^\d{8}$|^\d{13}$/.test(k)) return false;
  const c = [...k].map(Number);
  const ost = c.pop();
  let s = 0;
  c.reverse().forEach((d, i) => { s += d * (i % 2 === 0 ? 3 : 1); });
  return (10 - (s % 10)) % 10 === ost;
}

/**
 * Zapytanie użytkownika → tokeny do FTS5 i do oceny trafności.
 * Lekki „stemmer” polski: token ≥ 5 znaków kończący się samogłoską traci ją w części prefiksowej
 * („pomidory” → pomidor*, „jajka” → jajk*, „naturalny” → naturaln*), więc łapie odmiany.
 */
export function tokenyZapytania(q) {
  const slowa = normalizeName(q).split(' ').filter(Boolean).slice(0, 8);
  return slowa.map((s) => ({
    slowo: s,
    rdzen: s.length >= 5 && /[aeiouy]$/.test(s) ? s.slice(0, -1) : s,
  }));
}

/** Wyrażenie MATCH dla FTS5: każdy token jako prefiks, wszystkie wymagane (cudzysłowy – bez wstrzyknięć). */
export function zapytanieFts(tokeny) {
  if (!tokeny.length) return null;
  // Indeks ma prefiksy 2 i 3 znaków; prefiks 1-znakowy („chleb p”) oznacza przejście po wszystkich słowach na tę
  // literę (100+ ms na pełnym OFF). Gdy zapytanie ma też dłuższe słowa, jednoliterowe pomijamy w MATCH – i tak
  // liczy je ocena trafności (słowo nazwy zaczynające się na tę literę podnosi wynik).
  const dlugie = tokeny.filter((t) => t.rdzen.length >= 2);
  const uzyte = dlugie.length ? dlugie : tokeny;
  return uzyte.map((t) => `"${t.rdzen.replace(/"/g, '')}"*`).join(' ');
}

/** Odległość Damerau–Levenshteina (z zamianą sąsiednich liter), przerywana powyżej `max`. */
export function odleglosc(a, b, max = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let pp = null;
  let p = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    let min = i;
    for (let j = 1; j <= b.length; j++) {
      const koszt = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + koszt);
      if (pp && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2] + 1);
      c[j] = v;
      if (v < min) min = v;
    }
    if (min > max) return max + 1;
    pp = p; p = c;
  }
  return p[b.length];
}
