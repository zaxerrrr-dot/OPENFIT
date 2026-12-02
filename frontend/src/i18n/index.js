// i18n – część przeglądarkowa: słowniki (wszystkie pliki src/i18n/pl|en/*.js), wybór i pamięć języka, hook Reacta.
// Kolejność wyboru: (1) język zapisany na urządzeniu (hfit-jezyk), (2) język przeglądarki przy pierwszym wejściu,
// (3) po zalogowaniu – ustawienie konta „jezyk” (kolekcja settings; store.js) nadpisuje urządzenie.
import { createElement, Fragment, useSyncExternalStore } from 'react'
import app from '../../app.config.json'
import { LANGS, DEFAULT_LANG, isLang, getLang, subscribe, _setLang, _setDicts, t, tn, has, locale, pickLang, pluralForm } from './core.js'

export { LANGS, DEFAULT_LANG, isLang, getLang, t, tn, has, locale, pluralForm }

const files = import.meta.glob('./{pl,en}/*.js', { eager: true })
export function buildDicts(mods) {
  const out = { pl: {}, en: {} }
  for (const [path, mod] of Object.entries(mods)) {
    const m = /\.\/(pl|en)\/([\w-]+)\.js$/.exec(path)
    if (!m) continue
    for (const [k, v] of Object.entries(mod.default || {})) out[m[1]][m[2] + '.' + k] = v
  }
  return out
}
export const DICTS = buildDicts(files)
_setDicts(DICTS)

const KEY = 'hfit-jezyk'
const browserLangs = () => (typeof navigator === 'undefined' ? [] : (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]))
const region = () => browserLangs().find(l => /^en\b/i.test(l || '')) || null
export function storedLang() { try { const v = localStorage.getItem(KEY); return isLang(v) ? v : null } catch { return null } }
export const detectLang = () => storedLang() || pickLang(browserLangs())

function applyDom(l) {
  if (typeof document === 'undefined') return
  document.documentElement.lang = l
  // manifest PWA i opis w języku interfejsu (ten sam id/start_url – to nadal ta sama aplikacja)
  const link = document.querySelector('link[rel="manifest"]')
  if (link) { const href = l === DEFAULT_LANG ? './manifest.json' : `./manifest.${l}.json`; if (link.getAttribute('href') !== href) link.setAttribute('href', href) }
  const desc = document.querySelector('meta[name="description"]')
  if (desc && app.description) desc.setAttribute('content', app.description[l] || app.description[DEFAULT_LANG])
}
// „explicit”: użytkownik sam wybrał język w tej sesji (np. na ekranie logowania) – po zalogowaniu taki wybór
// wygrywa z ustawieniem konta i jest do niego zapisywany (store.js#applyAccountLang).
let explicit = false
export const takeExplicit = () => { const e = explicit; explicit = false; return e }
export function setLang(l, { persist = true, chosen = persist } = {}) {
  const next = isLang(l) ? l : DEFAULT_LANG
  if (chosen) explicit = true
  if (persist) { try { localStorage.setItem(KEY, next) } catch { /* tryb prywatny */ } }
  _setLang(next, region())
  applyDom(next)
  return next
}
// start aplikacji: bez zapisu – dopóki użytkownik sam nie wybierze, język idzie za przeglądarką
export function initLang() { return setLang(detectLang(), { persist: false }) }
export const useLang = () => useSyncExternalStore(subscribe, getLang, () => DEFAULT_LANG)

// Tekst ze znacznikami: 'Akceptuję <a>regulamin</a> i <b>politykę</b>' + { a: (treść, i) => <a key={i}>…</a> }.
// Znacznik bez funkcji → <b>/<i>/<strong>/<em> wprost, inne – sam tekst. Zwraca tablicę węzłów Reacta.
const PLAIN = new Set(['b', 'i', 'strong', 'em'])
export function rich(key, params, tags = {}) {
  const s = t(key, params)
  const out = []
  const re = /<(\w+)>([\s\S]*?)<\/\1>/g
  let last = 0, m, i = 0
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    const fn = tags[m[1]]
    out.push(fn ? fn(m[2], i) : PLAIN.has(m[1]) ? createElement(m[1], { key: i }, m[2]) : m[2])
    last = m.index + m[0].length; i++
  }
  if (last < s.length) out.push(s.slice(last))
  return createElement(Fragment, null, ...out)
}
