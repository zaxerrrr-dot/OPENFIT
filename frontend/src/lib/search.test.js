import { describe, it, expect, vi, beforeEach } from 'vitest'
import { utworzSzukacza, opoznienie, kluczZapytania, ostatnieFrazy, zapamietajFraze, usunFraze, pasujeLokalnie } from './search.js'

describe('szukacz: pamięć sesji i anulowanie', () => {
  it('to samo zapytanie drugi raz nie idzie do serwera (bez względu na wielkość liter i ogonki)', async () => {
    const api = vi.fn(async q => ({ items: [{ id: q }] }))
    const s = utworzSzukacza(api)
    expect((await s.szukaj('Żurek')).items).toEqual([{ id: 'Żurek' }])
    expect((await s.szukaj('zurek ')).items).toEqual([{ id: 'Żurek' }])
    expect(api).toHaveBeenCalledTimes(1)
    expect(s.zPamieci('ŻUREK').items).toHaveLength(1)
    expect(s.zPamieci('mleko')).toBeUndefined()
  })
  it('nowe zapytanie anuluje poprzednie niedokończone; poprawka literówki przechodzi do wyniku', async () => {
    const sygnaly = []
    const api = vi.fn((q, limit, signal) => new Promise((res, rej) => {
      sygnaly.push(signal)
      signal.addEventListener('abort', () => rej(Object.assign(new Error('anulowane'), { aborted: true })))
      setTimeout(() => res({ items: [{ id: q }], poprawione: q === 'jogrt' ? 'jogurt' : undefined }), 20)
    }))
    const s = utworzSzukacza(api)
    const a = s.szukaj('jo').catch(e => e)
    const b = s.szukaj('jogrt')
    expect((await a).aborted).toBe(true)
    expect(sygnaly[0].aborted).toBe(true)
    expect(await b).toEqual({ items: [{ id: 'jogrt' }], poprawione: 'jogurt' })
    expect(s.zPamieci('jo')).toBeUndefined()       // anulowane nie trafia do pamięci
  })
  it('równoległe wywołania tego samego zapytania = jedno żądanie; błąd nie jest zapamiętywany', async () => {
    let n = 0
    const api = vi.fn(async () => { if (++n === 1) throw Object.assign(new Error('offline'), { offline: true }); return { items: [] } })
    const s = utworzSzukacza(api)
    await expect(s.szukaj('ser')).rejects.toMatchObject({ offline: true })
    expect((await s.szukaj('ser')).items).toEqual([])
    const wolne = vi.fn(() => new Promise(r => setTimeout(() => r({ items: [1] }), 10)))
    const s2 = utworzSzukacza(wolne)
    await Promise.all([s2.szukaj('ser'), s2.szukaj('ser')])
    expect(wolne).toHaveBeenCalledTimes(1)
  })
  it('krótki prefiks czeka dłużej niż dłuższe słowo', () => {
    expect(opoznienie('ml')).toBeGreaterThan(opoznienie('mleko'))
    expect(kluczZapytania('  Ser   Żółty ')).toBe('ser zolty')
  })
})

describe('ostatnio wyszukiwane', () => {
  beforeEach(() => localStorage.clear())
  it('najnowsze pierwsze, bez powtórzeń, najwyżej 8, usuwanie', () => {
    for (const q of ['mleko', 'ser', 'Mleko ', 'a', 'x'.repeat(80)]) zapamietajFraze(q)
    expect(ostatnieFrazy()).toEqual(['Mleko', 'ser'])
    for (let i = 0; i < 12; i++) zapamietajFraze('fraza ' + i)
    expect(ostatnieFrazy()).toHaveLength(8)
    expect(ostatnieFrazy()[0]).toBe('fraza 11')
    expect(usunFraze('FRAZA 11')[0]).toBe('fraza 10')
  })
  it('zepsuty wpis w magazynie nie wywraca listy', () => {
    localStorage.setItem('hfit-szukane', '{zle')
    expect(ostatnieFrazy()).toEqual([])
  })
})

describe('dopasowanie lokalne', () => {
  it('początek słowa, bez polskich znaków, kilka słów w dowolnej kolejności', () => {
    expect(pasujeLokalnie('Żurek śląski Firma', 'zur sla')).toBe(true)
    expect(pasujeLokalnie('Jogurt naturalny Mleczarnia', 'natur jog')).toBe(true)
    expect(pasujeLokalnie('Jogurt naturalny', 'gurt')).toBe(false)
    expect(pasujeLokalnie('Jogurt naturalny', '')).toBe(false)
  })
  it('jedna literówka w słowie od 4 liter', () => {
    expect(pasujeLokalnie('Jogurt naturalny', 'jogrt')).toBe(true)      // brak litery
    expect(pasujeLokalnie('Jogurt naturalny', 'jogutr')).toBe(true)     // zamiana sąsiednich
    expect(pasujeLokalnie('Jogurt naturalny', 'jogurtt')).toBe(true)    // litera za dużo
    expect(pasujeLokalnie('Mleko 2%', 'mlekko')).toBe(true)
    expect(pasujeLokalnie('Jogurt naturalny', 'jagoda')).toBe(false)
    expect(pasujeLokalnie('Ser żółty', 'sre')).toBe(false)              // za krótkie na literówkę
    expect(pasujeLokalnie('Kurczak pieczony', 'kurcz')).toBe(true)      // prefiks w trakcie pisania
    expect(pasujeLokalnie('Kurczak pieczony', 'kurzc')).toBe(true)
  })
})
