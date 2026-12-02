// Liczby wg języka interfejsu: po polsku przecinek dziesiętny i spacja tysięcy (1234, 12 345),
// po angielsku kropka i przecinek tysięcy (1,234.5). Spacja niełamiąca przed jednostką.
import { getLang, tn } from '../i18n/core.js'
export const NBSP = '\u00a0'
export const decimalSep = () => (getLang() === 'pl' ? ',' : '.')
export function num(v, digits = 0) {
  if (v == null || !isFinite(v)) return '–'
  const r = Number(v).toFixed(digits)
  const [i, f] = r.split('.')
  const pl = getLang() === 'pl'
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, pl ? NBSP : ',')
  // polska zasada: przy czterech cyfrach bez odstępu (1234, 12 345)
  const out = pl && Math.abs(Number(i)) < 10000 ? i : int
  return f && Number(f) !== 0 ? `${out}${pl ? ',' : '.'}${f}` : out
}
// liczba do pola formularza i krótkich etykiet: bez grupowania, separator wg języka („0,5” / “0.5”)
export const numPlain = (v, digits = 2) => (v == null || !isFinite(v) ? '' : String(Math.round(v * 10 ** digits) / 10 ** digits).replace('.', decimalSep()))
export const kcal = v => `${num(v)}${NBSP}kcal`
export const g = (v, d = 0) => `${num(v, d)}${NBSP}g`
// ilość z jednostką: „150 g”, „250 ml”, „2 × sztuka”
export function amountLabel(amount, unit) {
  if (unit === 'g' || unit === 'ml') return `${num(amount, amount % 1 ? 1 : 0)}${NBSP}${unit}`
  return `${num(amount, amount % 1 ? 1 : 0)}${NBSP}×${NBSP}${unit}`
}
// Polska odmiana z jawnych form („1 produkt, 2 produkty, 5 produktów”) – zostaje dla testów i kodu bez słownika.
export function plural(n, { one, few, many }) {
  const a = Math.abs(n), d = a % 10, s = a % 100
  if (a === 1) return one
  if (d >= 2 && d <= 4 && !(s >= 12 && s <= 14)) return few
  return many
}
// „3 produkty” / “3 products”: forms = klucz słownika z formami liczby mnogiej (i18n: tn) albo jawne formy polskie
export const count = (n, forms) => `${num(n)}${NBSP}${typeof forms === 'string' ? tn(forms, n) : plural(n, forms)}`
export const PRODUKT = 'common.n.product'
export const POZYCJA = 'common.n.item'
export const DZIEN = 'common.n.day'
export const PORCJA = 'common.n.serving'
// wejście z klawiatury: „12,5” i „12.5” → 12.5; śmieci → null
export function parseNum(s) {
  if (typeof s === 'number') return isFinite(s) ? s : null
  const t = String(s ?? '').trim().replace(/\s/g, '').replace(',', '.')
  if (!t || !/^\d*\.?\d*$/.test(t)) return null
  const v = Number(t)
  return isFinite(v) ? v : null
}
// wyszukiwanie bez polskich znaków
export const fold = s => String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')
