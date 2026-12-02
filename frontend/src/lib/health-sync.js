// Synchronizacja z Apple Zdrowie (tylko aplikacja iOS), za dwoma przełącznikami:
//   - zapis: posiłki z dziennika → Zdrowie (energia + makro, nazwa = posiłek, bez produktów);
//   - odczyt: waga, spalone kcal (aktywne/spoczynkowe), kroki, treningi ← Zdrowie (tam zapisują je
//     Habcore Gym i zegarek) → kolekcja `readings` na serwerze, żeby PWA też je widziała.
//
// Zależności wstrzykiwane (front C podaje swoje, testy atrapy):
//   getEntries(fromDate, toDate) → wpisy dziennika z tych dni (z nagrobkami), kontrakt entry.schema.json
//   pushReadings(items)          → PUT /api/readings (api.push('readings', items))
//   storage                      → localStorage (przełączniki i rejestr tego, co zapisano – per urządzenie)
//   apple                        → funkcje z health-apple.js
// Interfejs pasuje do registerNative({ health }) z frontend/src/lib/platform.js (agent C).
import * as appleDefault from './health-apple.js'
import { mealsFromEntries, planHealthSync, toPluginMeal, mealSignature, readingsFromHealth, changedReadings, localDate } from './health-fit-core.js'

const KEY = 'hf.health.v1'
const DAY = 86400000
export const WRITE_DAYS = 14      // tyle dni wstecz dziennik jest porównywany ze Zdrowiem
export const READ_DAYS_FIRST = 30 // pierwszy odczyt
export const READ_OVERLAP_DAYS = 2 // każdy następny: od ostatniego minus zapas (późne dosyłanie z zegarka)

function memoryStorage() {
  const m = new Map()
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }
}

export function createHealthSync({ getEntries, pushReadings, storage, apple = appleDefault, now = () => Date.now() } = {}) {
  let store = storage
  if (!store) { try { store = globalThis.localStorage || memoryStorage() } catch { store = memoryStorage() } }
  const load = () => {
    try { const s = JSON.parse(store.getItem(KEY) || 'null'); if (s && typeof s === 'object') return { ledger: {}, sent: {}, ...s } } catch { /* uszkodzony: od nowa */ }
    return { write: false, read: false, ledger: {}, sent: {}, readUntil: 0, lastSync: 0, lastError: null }
  }
  const save = s => { try { store.setItem(KEY, JSON.stringify(s)) } catch { /* brak miejsca: rejestr odtworzy się przy następnej synchronizacji */ } }
  let busy = null

  async function status() {
    const s = load()
    const st = await apple.healthStatus()
    const available = st.status === 'available'
    return {
      available, canWrite: !!st.canWrite, asked: !!st.asked, nutrients: st.write || {},
      write: s.write, read: s.read, lastSync: s.lastSync || null, lastError: s.lastError || null
    }
  }

  async function request(what) {
    const s = load()
    const want = what || { write: s.write || !s.read, read: s.read || !s.write }
    const r = await apple.healthRequest(want)
    return { write: !!r.canWrite, read: !!want.read }
  }

  /** Włączenie pyta o zgodę (systemowe okno tylko za pierwszym razem). Wyłączenie niczego nie usuwa ze Zdrowia. */
  async function setWrite(on) {
    const s = load()
    s.write = !!on
    save(s)
    if (on) { try { await apple.healthRequest({ write: true }) } catch { /* stan pokaże status() */ } }
    return status()
  }
  async function setRead(on) {
    const s = load()
    s.read = !!on
    if (!on) s.readUntil = 0
    save(s)
    if (on) { try { await apple.healthRequest({ read: true }) } catch { /* jw. */ } }
    return status()
  }

  /** Usuwa ze Zdrowia wszystko, co ta aplikacja tam zapisała (wg rejestru). */
  async function removeAll() {
    const s = load()
    const ids = Object.keys(s.ledger)
    if (!ids.length) return { removed: 0, left: [] }
    const { left = [] } = await apple.healthRemoveMeals(ids)
    for (const id of ids) if (!left.includes(id)) delete s.ledger[id]
    save(s)
    return { removed: ids.length - left.length, left }
  }

  async function writePart(s, t) {
    const from = localDate(t - (WRITE_DAYS - 1) * DAY), to = localDate(t)
    const entries = (await getEntries(from, to)) || []
    const dates = []
    for (let d = WRITE_DAYS - 1; d >= 0; d--) dates.push(localDate(t - d * DAY))
    const meals = mealsFromEntries(entries.filter(e => e && e.date >= from && e.date <= to))
    const plan = planHealthSync(meals, s.ledger, { dates })
    const res = { written: 0, removed: 0, failed: 0, skipped: 0 }
    if (plan.remove.length) {
      const { left = [] } = await apple.healthRemoveMeals(plan.remove)
      for (const id of plan.remove) if (!left.includes(id)) { delete s.ledger[id]; res.removed++ }
    }
    if (plan.write.length) {
      const r = await apple.healthWriteMeals(plan.write.map(toPluginMeal))
      const written = new Set(r.written || [])
      for (const m of plan.write) if (written.has(m.id)) { s.ledger[m.id] = mealSignature(m); res.written++ }
      // pominięty (np. brak zgody na dany składnik albo zły wpis): zapamiętany, żeby nie próbować co chwilę;
      // zmiana posiłku zmieni odcisk i spróbuje znowu
      for (const k of r.skipped || []) if (k && k.id) { const m = plan.write.find(x => x.id === k.id); if (m) s.ledger[m.id] = mealSignature(m); res.skipped++ }
      res.failed = (r.failed || []).length
    }
    // rejestr nie rośnie bez końca: dni starsze niż okno porównania wypadają (to, co w Zdrowiu, zostaje)
    for (const id of Object.keys(s.ledger)) if (id.slice(0, 10) < from) delete s.ledger[id]
    return res
  }

  async function readPart(s, t) {
    const since = s.readUntil ? s.readUntil - READ_OVERLAP_DAYS * DAY : t - READ_DAYS_FIRST * DAY
    const from = localDate(Math.max(since, t - 91 * DAY))
    const [daily, weights, workouts] = await Promise.all([
      apple.healthReadDaily(from).then(r => r.days || []),
      apple.healthReadWeights(since).then(r => r.records || []),
      apple.healthReadWorkouts(since).then(r => r.records || [])
    ])
    const items = changedReadings(readingsFromHealth({ daily, weights, workouts }, t), s.sent)
    if (items.length) {
      await pushReadings(items)
      for (const r of items) s.sent[r.id] = [r.wartosc, r.date]
    }
    // rejestr wysłanych tylko z ostatnich 100 dni
    const cut = localDate(t - 100 * DAY)
    for (const [id, v] of Object.entries(s.sent)) if (!Array.isArray(v) || !(v[1] >= cut)) delete s.sent[id]
    s.readUntil = t
    return items.length
  }

  /** → { written, removed, failed, skipped, read } (read = wysłane odczyty). Jedna naraz. */
  function syncNow() {
    if (busy) return busy
    busy = (async () => {
      const s = load()
      const t = now()
      const out = { written: 0, removed: 0, failed: 0, skipped: 0, read: 0 }
      if (!s.write && !s.read) return out
      const st = await apple.healthStatus()
      if (st.status !== 'available') return out
      const errors = []
      if (s.write && st.canWrite) {
        try { Object.assign(out, await writePart(s, t)) } catch (e) { errors.push('zapis: ' + (e?.code || e?.message || e)) }
      }
      if (s.read) {
        try { out.read = await readPart(s, t) } catch (e) { errors.push('odczyt: ' + (e?.code || e?.message || e)) }
      }
      s.lastSync = t
      s.lastError = errors.length ? errors.join('; ') : null
      save(s)
      return out
    })().finally(() => { busy = null })
    return busy
  }

  return { status, request, setWrite, setRead, syncNow, removeAll }
}
