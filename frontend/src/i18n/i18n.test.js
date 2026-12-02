// Słowniki pl/en: komplet kluczy w obu językach, te same parametry, formy liczby mnogiej; klucze użyte w kodzie
// istnieją w słowniku; przełączanie języka zmienia teksty, liczby i daty.
import { describe, it, expect, afterEach } from 'vitest'
import { DICTS, t, tn, setLang, getLang, detectLang, rich } from './index.js'
import { pickLang } from './core.js'
import { num, count, numPlain, PRODUKT } from '../lib/format.js'
import { longDate, relLabel, relLower, dayShort } from '../lib/dates.js'
import { MEALS, LABELS, mealName } from '../lib/nutri.js'
import { TABS } from '../lib/router.js'

const params = v => [...new Set((typeof v === 'string' ? v : Object.values(v).join(' ')).match(/\{\w+\}/g) || [])].sort()
const tags = v => [...new Set((typeof v === 'string' ? v : Object.values(v).join(' ')).match(/<\w+>/g) || [])].sort()
const sources = import.meta.glob(['../**/*.{js,jsx}', '!../**/*.test.{js,jsx}', '!../i18n/pl/*.js', '!../i18n/en/*.js'], { eager: true, query: '?raw', import: 'default' })

afterEach(() => { setLang('pl', { persist: false }) })

describe('słowniki', () => {
  const pl = DICTS.pl, en = DICTS.en
  it('są niepuste i mają wspólne przestrzenie nazw', () => {
    expect(Object.keys(pl).length).toBeGreaterThan(300)
    expect(Object.keys(en).length).toBe(Object.keys(pl).length)
  })
  it('każdy klucz pl ma tłumaczenie en', () => { expect(Object.keys(pl).filter(k => en[k] == null)).toEqual([]) })
  it('każdy klucz en ma odpowiednik pl', () => { expect(Object.keys(en).filter(k => pl[k] == null)).toEqual([]) })
  it('teksty nie są puste, a parametry {…} i znaczniki <…> zgadzają się w obu językach', () => {
    const zle = []
    for (const k of Object.keys(pl)) {
      if (en[k] == null) continue
      for (const v of [pl[k], en[k]]) if (typeof v === 'string' ? !v.length : !Object.values(v).every(x => typeof x === 'string' && x.length)) zle.push(k + ': pusty')
      if (typeof pl[k] !== typeof en[k]) zle.push(k + ': tekst w jednym języku, formy liczby w drugim')
      if (params(pl[k]).join() !== params(en[k]).join()) zle.push(`${k}: parametry ${params(pl[k])} ≠ ${params(en[k])}`)
      if (tags(pl[k]).join() !== tags(en[k]).join()) zle.push(`${k}: znaczniki ${tags(pl[k])} ≠ ${tags(en[k])}`)
    }
    expect(zle).toEqual([])
  })
  it('formy liczby mnogiej: pl one/few/many, en one/other', () => {
    const zle = []
    for (const k of Object.keys(pl)) {
      if (typeof pl[k] !== 'object') continue
      if (!['one', 'few', 'many'].every(f => pl[k][f])) zle.push('pl ' + k)
      if (en[k] && !['one', 'other'].every(f => en[k][f])) zle.push('en ' + k)
    }
    expect(zle).toEqual([])
  })
  it('angielskie teksty nie zawierają polskich znaków ani starej nazwy', () => {
    const zle = Object.entries(en).filter(([, v]) => /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]|Habcore FIT/.test(typeof v === 'string' ? v : Object.values(v).join(' '))).map(([k]) => k)
    expect(zle).toEqual([])
  })
  it('żaden tekst nie ma nazwy aplikacji na sztywno (idzie z app.config.json jako {app})', () => {
    const zle = []
    for (const [l, d] of Object.entries(DICTS)) for (const [k, v] of Object.entries(d)) if (/OpenFIT|Habcore FIT/.test(typeof v === 'string' ? v : Object.values(v).join(' '))) zle.push(l + ' ' + k)
    expect(zle).toEqual([])
  })
})

describe('klucze w kodzie', () => {
  it('każde t(\'…\') / tn / rich / count z kluczem na sztywno wskazuje istniejący wpis', () => {
    const brak = []
    for (const [file, src] of Object.entries(sources)) {
      for (const m of String(src).matchAll(/\b(?:t|tn|rich)\(\s*'([a-zA-Z][\w-]*\.[\w.-]+)'\s*[,)]/g)) if (DICTS.pl[m[1]] == null) brak.push(`${file}: ${m[1]}`)
    }
    expect(brak).toEqual([])
  })
  it('klucze sklejane (t(\'prefiks.\' + kod)) mają w słowniku wpisy o tym prefiksie; count() dostaje istniejące formy', () => {
    const brak = []
    for (const [file, src] of Object.entries(sources)) {
      for (const m of String(src).matchAll(/\b(?:t|tn)\(\s*['`]([a-zA-Z][\w-]*\.[\w.-]*\.)(?:'\s*\+|\$\{)/g)) if (!Object.keys(DICTS.pl).some(k => k.startsWith(m[1]))) brak.push(`${file}: ${m[1]}*`)
      for (const m of String(src).matchAll(/\bcount\([^()]*?,\s*'([\w.-]+)'\)/g)) if (typeof DICTS.pl[m[1]] !== 'object') brak.push(`${file}: count ${m[1]}`)
      for (const m of String(src).matchAll(/=\s*'((?:[a-z]+)\.n\.[\w.-]+)'/g)) if (typeof DICTS.pl[m[1]] !== 'object') brak.push(`${file}: formy ${m[1]}`)
    }
    expect(brak).toEqual([])
  })
  it('w ekranach i komponentach nie zostały polskie teksty poza komentarzami', () => {
    const zle = []
    for (const [file, src] of Object.entries(sources)) {
      if (!/\/(views|components)\/|\/App\.jsx$/.test(file)) continue
      String(src).split('\n').forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '').replace(/\{\/\*.*?\*\/\}/g, '').replace(/\/\*.*?\*\//g, '')
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
        if (/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test(code)) zle.push(`${file}:${i + 1}`)
      })
    }
    expect(zle).toEqual([])
  })
})

describe('przełączanie języka', () => {
  it('teksty, posiłki i zakładki', () => {
    expect(getLang()).toBe('pl')
    expect(t('common.cancel')).toBe('Anuluj'); expect(mealName('obiad')).toBe('Obiad'); expect(TABS[0].name).toBe('Dziś'); expect(LABELS.bialko).toBe('Białko')
    setLang('en', { persist: false })
    expect(t('common.cancel')).toBe('Cancel'); expect(mealName('obiad')).toBe('Lunch'); expect(TABS[0].name).toBe('Today'); expect(LABELS.bialko).toBe('Protein')
    expect(MEALS.map(m => m.id)).toHaveLength(6)
    expect(document.documentElement.lang).toBe('en')
  })
  it('liczby i liczba mnoga', () => {
    expect(num(12345.5, 1)).toBe('12 345,5'); expect(num(1234)).toBe('1234'); expect(numPlain(0.5)).toBe('0,5')
    expect([1, 2, 5, 22].map(n => count(n, PRODUKT))).toEqual(['1 produkt', '2 produkty', '5 produktów', '22 produkty'])
    setLang('en', { persist: false })
    expect(num(12345.5, 1)).toBe('12,345.5'); expect(num(1234)).toBe('1,234'); expect(numPlain(0.5)).toBe('0.5')
    expect([1, 2, 5].map(n => count(n, PRODUKT))).toEqual(['1 food', '2 foods', '5 foods'])
    expect(tn('common.n.day', 1)).toBe('day')
  })
  it('daty', () => {
    expect(longDate('2026-12-02')).toBe('2 grudnia'); expect(relLabel('2026-12-01', '2026-12-02')).toBe('Wczoraj'); expect(dayShort('2026-12-02')).toBe('śr')
    expect(relLower('2026-11-28', '2026-12-02')).toBe('sobota')
    setLang('en', { persist: false })
    expect(longDate('2026-12-02')).toMatch(/^(2 December|December 2)$/); expect(relLabel('2026-12-01', '2026-12-02')).toBe('Yesterday'); expect(dayShort('2026-12-02')).toBe('Wed')
    expect(relLower('2026-11-28', '2026-12-02')).toBe('Saturday'); expect(relLower('2026-12-02', '2026-12-02')).toBe('today')
  })
  it('brakujący klucz zwraca klucz, parametry są podstawiane, znaczniki składane', () => {
    expect(t('common.nie-ma-takiego')).toBe('common.nie-ma-takiego')
    expect(t('common.addedTo', { meal: 'Obiad' })).toBe('Dodane do: Obiad')
    expect(rich('common.cancel').props.children).toBe('Anuluj')
  })
})

describe('wybór języka przy pierwszym wejściu', () => {
  it('pierwszy obsługiwany język przeglądarki, inaczej polski', () => {
    expect(pickLang(['en-US', 'pl'])).toBe('en'); expect(pickLang(['pl-PL', 'en'])).toBe('pl')
    expect(pickLang(['de-DE', 'en-GB'])).toBe('en'); expect(pickLang(['de-DE'])).toBe('en'); expect(pickLang([])).toBe('en')
  })
  it('zapisany wybór wygrywa z przeglądarką', () => {
    setLang('en'); expect(localStorage.getItem('hfit-jezyk')).toBe('en'); expect(detectLang()).toBe('en')
    setLang('pl'); expect(detectLang()).toBe('pl')
    localStorage.removeItem('hfit-jezyk')
  })
})
