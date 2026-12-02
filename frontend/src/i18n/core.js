// i18n – rdzeń bez Reacta i bez przeglądarki (ładuje się też w testach Node).
// Języki: polski (język kluczy/słownika bazowego – DEFAULT_LANG) i angielski (FALLBACK_LANG: każdy, czyja
// przeglądarka nie jest po polsku, dostaje angielski). Słowniki: src/i18n/<język>/<przestrzeń>.js – płaskie obiekty
// { klucz: 'tekst' | { one, few, many, other } }; pełny klucz = 'przestrzeń.klucz'. Test src/i18n/i18n.test.js
// pilnuje, że każdy klucz pl ma en i odwrotnie (te same parametry {…}).
//   t('common.today')                      → tekst
//   t('common.weight.saved', { kg: '72,5' }) → podstawia {kg}
//   tn('common.n.product', 3)               → liczba mnoga wg języka; {n} = sformatowana liczba
//   rich(klucz, params, { a: (x, i) => <a key={i}>{x}</a> })  → (lib w i18n/index.js) tekst ze znacznikami <a>…</a>
export const LANGS = [{ id: 'pl', name: 'Polski' }, { id: 'en', name: 'English' }]
export const DEFAULT_LANG = 'pl'
export const FALLBACK_LANG = 'en'
export const isLang = l => LANGS.some(x => x.id === l)

let dicts = { pl: {}, en: {} }
let lang = DEFAULT_LANG
let region = null            // np. 'en-US' z przeglądarki – tylko do formatu dat
const subs = new Set()

export function _setDicts(d) { dicts = d }
export const getDict = l => dicts[l] || {}
export const getLang = () => lang
export const subscribe = fn => { subs.add(fn); return () => subs.delete(fn) }
export function _setLang(l, reg = null) {
  const next = isLang(l) ? l : DEFAULT_LANG
  region = reg
  if (next === lang) return false
  lang = next
  subs.forEach(fn => fn())
  return true
}
// Lokalizacja formatów (daty, liczby): pl-PL albo angielski w odmianie przeglądarki (en-US, en-GB…), domyślnie en-GB.
export const locale = () => (lang === 'pl' ? 'pl-PL' : (region && /^en\b/i.test(region) ? region : 'en-GB'))

const fill = (s, params) => (params ? s.replace(/\{(\w+)\}/g, (m, k) => (params[k] != null ? String(params[k]) : m)) : s)
function entry(key) {
  const v = dicts[lang] && dicts[lang][key]
  if (v != null) return v
  const d = dicts[DEFAULT_LANG] && dicts[DEFAULT_LANG][key]
  return d != null ? d : null
}
export const has = key => entry(key) != null
export function t(key, params) {
  let v = entry(key)
  if (v == null) return key
  if (typeof v === 'object') v = v.other ?? v.many ?? v.one
  return fill(v, params)
}
const rules = {}
export function pluralForm(n, l = lang) {
  if (l === 'pl') {
    const a = Math.abs(n), d = a % 10, s = a % 100
    if (a === 1) return 'one'
    if (Number.isInteger(a) && d >= 2 && d <= 4 && !(s >= 12 && s <= 14)) return 'few'
    return 'many'
  }
  try { rules[l] = rules[l] || new Intl.PluralRules(l) ; return rules[l].select(n) } catch { return Math.abs(n) === 1 ? 'one' : 'other' }
}
// Liczba mnoga: forma wg języka; w tekście {n} to liczba (sformatowana przez wołającego – params.n – albo surowa).
export function tn(key, n, params) {
  const v = entry(key)
  if (v == null) return key
  const f = typeof v === 'string' ? v : (v[pluralForm(n)] ?? v.other ?? v.many ?? v.one)
  return fill(f, { n, ...params })
}
// Wybór języka przy pierwszym wejściu: pierwszy z języków przeglądarki, który obsługujemy (pl → polski); wszystko inne → angielski.
export function pickLang(list) {
  for (const raw of list || []) {
    const b = String(raw || '').toLowerCase().split('-')[0]
    if (isLang(b)) return b
  }
  return FALLBACK_LANG
}
