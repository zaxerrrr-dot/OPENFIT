import { describe, it, expect } from 'vitest'
import { newer, mergeLists, prune, stamp, newId } from './merge.js'
import { syncCollection } from './sync.js'

describe('ostatni zapis wygrywa (per rekord)', () => {
  it('wyższy _ts wygrywa; przy remisie nagrobek', () => {
    const a = { id: 'x', _ts: 5, qty: 1 }, b = { id: 'x', _ts: 9, qty: 2 }
    expect(newer(a, b)).toBe(b); expect(newer(b, a)).toBe(b)
    expect(newer(null, a)).toBe(a)
    expect(newer({ id: 'x', _ts: 5 }, { id: 'x', _ts: 5, deleted: true }).deleted).toBe(true)
  })
  it('scala listy: nowe, nowsze i nagrobki; starsze zdalne pomija', () => {
    const local = [{ id: 'a', _ts: 10, v: 'L' }, { id: 'b', _ts: 10, v: 'L' }, { id: 'c', _ts: 10, v: 'L' }]
    const remote = [{ id: 'a', _ts: 5, v: 'R' }, { id: 'b', _ts: 20, v: 'R' }, { id: 'c', _ts: 30, deleted: true }, { id: 'd', _ts: 1, v: 'R' }]
    const { items, changed } = mergeLists(local, remote)
    const by = Object.fromEntries(items.map(r => [r.id, r]))
    expect(by.a.v).toBe('L'); expect(by.b.v).toBe('R'); expect(by.c.deleted).toBe(true); expect(by.d.v).toBe('R')
    expect(changed.map(r => r.id).sort()).toEqual(['b', 'c', 'd'])
  })
  it('stare nagrobki znikają z urządzenia, świeże i żywe rekordy zostają', () => {
    const now = 100 * 864e5
    expect(prune([{ id: 'a', _ts: 1, deleted: true }, { id: 'b', _ts: now - 5, deleted: true }, { id: 'c', _ts: 1 }], now).map(r => r.id)).toEqual(['b', 'c'])
  })
  it('znaczniki rosną także w tej samej milisekundzie; id zgodne z kontraktem i sortowalne', () => {
    const a = stamp(1000), b = stamp(1000)
    expect(b).toBeGreaterThan(a)
    const x = newId('e'), y = newId('e')
    expect(x).toMatch(/^[A-Za-z0-9_-]{1,64}$/)
    expect(x < y).toBe(true)
  })
})

// Dwa urządzenia (telefon, przeglądarka) i serwer w pamięci z tym samym scalaniem co kontrakt.
function server() {
  const rows = new Map()
  let down = false
  return {
    rows, setDown: v => { down = v },
    api: {
      async push(_c, items) { if (down) throw Object.assign(new Error('offline'), { offline: true }); for (const r of items) { const cur = rows.get(r.id); if (!cur || cur._ts < r._ts) rows.set(r.id, r) } },
      async pull(_c, since) { if (down) throw Object.assign(new Error('offline'), { offline: true }); return { items: [...rows.values()].filter(r => r._ts > (since || 0)), ts: 0 } }
    }
  }
}
function device(api) {
  const d = { items: [], dirty: new Set(),
    save(r) { d.items = [...d.items.filter(x => x.id !== r.id), r]; d.dirty.add(r.id) },
    async sync() { const r = await syncCollection('diary', { api, local: d.items, dirtyIds: d.dirty, since: 0 }); d.items = r.items; for (const s of r.sent) d.dirty.delete(s.id) },
    get(id) { return d.items.find(x => x.id === id) } }
  return d
}
describe('synchronizacja offline między telefonem a przeglądarką', () => {
  it('dodanie, edycja i usunięcie bez sieci scalają się poprawnie po powrocie', async () => {
    const s = server(), phone = device(s.api), web = device(s.api)
    phone.save({ id: 'e1', _ts: 100, qty: 1 }); phone.save({ id: 'e2', _ts: 101, qty: 1 })
    await phone.sync(); await web.sync()
    expect(web.items).toHaveLength(2)

    s.setDown(true)
    phone.save({ id: 'e1', _ts: 200, qty: 3 })                 // edycja na telefonie bez sieci
    phone.save({ id: 'e3', _ts: 201, qty: 1 })                 // dodanie bez sieci
    await expect(phone.sync()).rejects.toMatchObject({ offline: true })
    expect(phone.dirty.size).toBe(2)                           // kolejka czeka
    s.setDown(false)
    web.save({ id: 'e1', _ts: 150, qty: 2 })                   // starsza edycja w przeglądarce
    web.save({ id: 'e2', _ts: 250, deleted: true })            // usunięcie w przeglądarce
    await web.sync(); await phone.sync(); await web.sync()

    for (const d of [phone, web]) {
      expect(d.get('e1').qty).toBe(3)                          // późniejsza edycja wygrała
      expect(d.get('e2').deleted).toBe(true)                   // nagrobek dotarł na telefon
      expect(d.get('e3').qty).toBe(1)                          // wpis offline dotarł do przeglądarki
      expect(d.dirty.size).toBe(0)
    }
  })
  it('usunięcie nie wskrzesza się przez starszą kopię z innego urządzenia', async () => {
    const s = server(), phone = device(s.api), web = device(s.api)
    phone.save({ id: 'e1', _ts: 100, qty: 1 }); await phone.sync(); await web.sync()
    phone.save({ id: 'e1', _ts: 300, deleted: true }); await phone.sync()
    web.save({ id: 'e1', _ts: 200, qty: 9 }); await web.sync()
    expect(web.get('e1').deleted).toBe(true)
    expect(s.rows.get('e1').deleted).toBe(true)
  })
})
