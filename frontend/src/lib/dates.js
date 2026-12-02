// Daty jako 'RRRR-MM-DD' w czasie lokalnym urządzenia (dzień dziennika = dzień kalendarzowy właściciela).
const pad = n => String(n).padStart(2, '0')
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
export const today = () => iso(new Date())
export const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d) }
export const diffDays = (a, b) => Math.round((parse(a) - parse(b)) / 864e5)
// poniedziałek tygodnia, w którym leży dzień
export const weekStart = s => { const d = parse(s); return addDays(s, -((d.getDay() + 6) % 7)) }
export const weekDays = s => { const a = weekStart(s); return [0, 1, 2, 3, 4, 5, 6].map(i => addDays(a, i)) }
export const range = (from, to) => { const out = []; for (let d = from; d <= to; d = addDays(d, 1)) out.push(d); return out }

// Nazwy dni i miesięcy wg języka interfejsu. Po polsku własne tablice (miesiąc w dopełniaczu: „2 grudnia”),
// po angielsku Intl w odmianie przeglądarki (en-GB “2 December”, en-US “December 2”).
import { getLang, locale, t } from '../i18n/core.js'
const DNI = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota']
const DNI_KR = ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'sb']
const MIES = ['stycznia', 'lutego', 'marca', 'kwietnia', 'maja', 'czerwca', 'lipca', 'sierpnia', 'września', 'października', 'listopada', 'grudnia']
const fmts = {}
const fmt = opts => { const k = locale() + JSON.stringify(opts); return fmts[k] || (fmts[k] = new Intl.DateTimeFormat(locale(), opts)) }
const pl = () => getLang() === 'pl'
export const dayName = s => (pl() ? DNI[parse(s).getDay()] : fmt({ weekday: 'long' }).format(parse(s)))
export const dayShort = s => (pl() ? DNI_KR[parse(s).getDay()] : fmt({ weekday: 'short' }).format(parse(s)).slice(0, 3))
export const dayNum = s => parse(s).getDate()
export const longDate = s => { const d = parse(s); return pl() ? `${d.getDate()} ${MIES[d.getMonth()]}` : fmt({ day: 'numeric', month: 'long' }).format(d) }
// „Dziś”, „Wczoraj”, „Jutro” albo nazwa dnia („Środa”)
export function relLabel(s, now = today()) {
  const k = diffDays(s, now)
  if (k === 0) return t('common.today')
  if (k === -1) return t('common.yesterday')
  if (k === 1) return t('common.tomorrow')
  const n = dayName(s)
  return n[0].toUpperCase() + n.slice(1)
}
// to samo w środku zdania: po polsku małą literą („→ wczoraj”, „środa”), po angielsku dni tygodnia zostają wielką
export function relLower(s, now = today()) {
  const k = diffDays(s, now)
  return pl() || Math.abs(k) <= 1 ? relLabel(s, now).toLowerCase() : relLabel(s, now)
}
export const weekLabel = s => {
  const a = weekStart(s), b = addDays(a, 6)
  if (pl()) return `${parse(a).getDate()}–${longDate(b)}`
  try { return fmt({ day: 'numeric', month: 'long' }).formatRange(parse(a), parse(b)) } catch { return `${longDate(a)} – ${longDate(b)}` }
}
// data i godzina z ISO / znacznika czasu – do list (połączenia, konta, synchronizacja)
const asDate = v => { if (v == null || v === '') return null; const d = new Date(v); return isNaN(d) ? null : d }
export const dateTime = v => { const d = asDate(v); return d ? d.toLocaleString(locale(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '–' }
export const dateShort = v => { const d = asDate(v); return d ? d.toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '–' }
export const timeShort = v => { const d = asDate(v); return d ? d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : '–' }
