import { describe, it, expect, vi } from 'vitest'
import { createHealthSync } from './health-sync.js'

function memory() { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) } }
const NOW = new Date(2026, 11, 2, 20, 0).getTime()
const entry = (id, meal, kcal, extra = {}) => ({ id, _ts: 1, date: '2026-12-02', meal, name: 'x', qty: 1, unit: 'g', grams: 1, wartosci: { kcal, bialko: 10, tluszcz: 5, wegle: 20 }, ...extra })

function fakeApple(over = {}) {
  return {
    healthStatus: vi.fn(async () => ({ status: 'available', canWrite: true, write: { kcal: true }, asked: true })),
    healthRequest: vi.fn(async () => ({ status: 'available', canWrite: true })),
    healthWriteMeals: vi.fn(async meals => ({ written: meals.map(m => m.id), skipped: [], failed: [] })),
    healthRemoveMeals: vi.fn(async () => ({ left: [] })),
    healthReadDaily: vi.fn(async () => ({ days: [{ d: '2026-12-02', active: 400 }] })),
    healthReadWeights: vi.fn(async () => ({ records: [] })),
    healthReadWorkouts: vi.fn(async () => ({ records: [] })),
    ...over
  }
}

describe('createHealthSync', () => {
  it('nic nie robi z wyłączonymi przełącznikami', async () => {
    const apple = fakeApple()
    const h = createHealthSync({ getEntries: async () => [entry('a', 'obiad', 500)], pushReadings: vi.fn(), storage: memory(), apple, now: () => NOW })
    expect(await h.syncNow()).toMatchObject({ written: 0, read: 0 })
    expect(apple.healthWriteMeals).not.toHaveBeenCalled()
  })
  it('zapis: tylko zmiany, usunięcie posiłku usuwa ze Zdrowia', async () => {
    const apple = fakeApple()
    let entries = [entry('a', 'obiad', 500), entry('b', 'kolacja', 300)]
    const h = createHealthSync({ getEntries: async () => entries, pushReadings: vi.fn(), storage: memory(), apple, now: () => NOW })
    await h.setWrite(true)
    expect(apple.healthRequest).toHaveBeenCalledWith({ write: true })
    expect(await h.syncNow()).toMatchObject({ written: 2 })
    expect(apple.healthWriteMeals.mock.calls[0][0].map(m => m.meal)).toEqual(['kolacja', 'obiad'])
    expect(await h.syncNow()).toMatchObject({ written: 0, removed: 0 })
    entries = [entry('a', 'obiad', 650, { _ts: 2 }), { id: 'b', _ts: 3, deleted: true, date: '2026-12-02', meal: 'kolacja' }]
    expect(await h.syncNow()).toMatchObject({ written: 1, removed: 1 })
    expect(apple.healthRemoveMeals).toHaveBeenLastCalledWith(['2026-12-02-kolacja'])
  })
  it('odczyt: wysyła odczyty raz, potem tylko zmienione', async () => {
    const apple = fakeApple()
    const push = vi.fn(async () => ({}))
    const h = createHealthSync({ getEntries: async () => [], pushReadings: push, storage: memory(), apple, now: () => NOW })
    await h.setRead(true)
    expect(await h.syncNow()).toMatchObject({ read: 1 })
    expect(push.mock.calls[0][0][0]).toMatchObject({ id: 'ah-d-energia_aktywna-2026-12-02', wartosc: 400, rodzaj: 'energia_aktywna' })
    expect(await h.syncNow()).toMatchObject({ read: 0 })
  })
  it('błąd zapisu nie zatrzymuje odczytu i trafia do statusu', async () => {
    const apple = fakeApple({ healthWriteMeals: vi.fn(async () => { throw Object.assign(new Error('x'), { code: 'failed' }) }) })
    const storage = memory()
    const h = createHealthSync({ getEntries: async () => [entry('a', 'obiad', 500)], pushReadings: vi.fn(async () => ({})), storage, apple, now: () => NOW })
    await h.setWrite(true); await h.setRead(true)
    expect(await h.syncNow()).toMatchObject({ read: 1 })
    expect((await h.status()).lastError).toMatch(/zapis/)
  })
  it('bez zgody na zapis nie zapisuje', async () => {
    const apple = fakeApple({ healthStatus: vi.fn(async () => ({ status: 'available', canWrite: false })) })
    const h = createHealthSync({ getEntries: async () => [entry('a', 'obiad', 500)], pushReadings: vi.fn(), storage: memory(), apple, now: () => NOW })
    await h.setWrite(true)
    await h.syncNow()
    expect(apple.healthWriteMeals).not.toHaveBeenCalled()
  })
})
