// OpenFIT ↔ Apple Health: zasady bez wtyczki (czyste funkcje, testy w health-fit-core.test.js).
// Bliźniak Swift: frontend/ios/App/App/HealthFitCore.swift – te same nazwy posiłków, limity i
// identyfikatory synchronizacji. Zmieniasz jedno – zmień drugie.
//
// Najważniejsza zasada (plan 3.8): do Zdrowia idzie posiłek pod NAZWĄ POSIŁKU („Obiad”) z zamkniętej
// listy, nigdy nazwy produktów – Zdrowie mogą czytać inne aplikacje. Tu nawet nie przekazujemy nazw
// produktów do wtyczki: posiłek to suma wpisów dziennika (date + meal), a wtyczka dostaje tylko klucz
// posiłku i liczby.

export const SYNC_PREFIX = 'habcorefit-m-'

export const MEALS = {
  sniadanie: { name: 'Śniadanie', hour: 8, min: 0 },
  drugie_sniadanie: { name: 'Drugie śniadanie', hour: 11, min: 0 },
  obiad: { name: 'Obiad', hour: 14, min: 0 },
  podwieczorek: { name: 'Podwieczorek', hour: 17, min: 0 },
  kolacja: { name: 'Kolacja', hour: 19, min: 30 },
  przekaska: { name: 'Przekąska', hour: 21, min: 0 }
}

// Limity na posiłek (jak HealthFitCore.Nutrient.max): powyżej to literówka, nie posiłek.
export const MAX = { kcal: 20000, sodium: 50000, grams: 3000 }

// Sól (g) → sód (mg): sód = sól / 2,5.
export const saltToSodiumMg = g => g * 400

const round1 = v => Math.round(v * 10) / 10
const ok = (v, max) => Number.isFinite(v) && v > 0 && v <= max

/** Identyfikator posiłku w Zdrowiu: dzień + posiłek, np. '2026-12-02-obiad'. */
export const mealId = (date, meal) => `${date}-${meal}`
export const syncId = id => SYNC_PREFIX + id

/** Lokalny czas posiłku (ms): stała godzina dla rodzaju posiłku – wpisy dziennika nie mają godziny. */
export function mealTime(date, meal) {
  const m = MEALS[meal]
  const [y, mo, d] = String(date).split('-').map(Number)
  if (!m || !y || !mo || !d) return NaN
  return new Date(y, mo - 1, d, m.hour, m.min, 0, 0).getTime()
}

/**
 * Wpisy dziennika (kontrakt entry.schema.json) → posiłki dla wtyczki:
 * [{ id, meal, at, version, kcal, protein, carbs, fat, fiber?, sugar?, satFat?, sodium? }].
 * Grupuje po (date, meal); nagrobki (deleted) nie wchodzą do sum, ale podbijają wersję.
 * Bez nazw produktów – wtyczka i Zdrowie ich nie dostają.
 */
export function mealsFromEntries(entries) {
  const groups = new Map()
  for (const e of entries || []) {
    if (!e || !e.date || !MEALS[e.meal]) continue
    const id = mealId(e.date, e.meal)
    let g = groups.get(id)
    if (!g) groups.set(id, g = { id, date: e.date, meal: e.meal, version: 0, n: 0, s: { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, satFat: 0, salt: 0 } })
    g.version = Math.max(g.version, Number(e._ts) || 0)
    if (e.deleted) continue
    const w = e.wartosci || {}
    const add = (k, v) => { const n = Number(v); if (Number.isFinite(n) && n > 0) g.s[k] += n }
    add('kcal', w.kcal); add('protein', w.bialko); add('carbs', w.wegle); add('fat', w.tluszcz)
    add('fiber', w.blonnik); add('sugar', w.cukry); add('satFat', w.nasycone); add('salt', w.sol)
    g.n++
  }
  const out = []
  for (const g of groups.values()) {
    const m = { id: g.id, date: g.date, meal: g.meal, at: mealTime(g.date, g.meal), version: g.version || undefined }
    if (!g.n) { out.push({ ...m, empty: true }); continue }
    const s = g.s
    if (ok(s.kcal, MAX.kcal)) m.kcal = Math.round(s.kcal)
    for (const k of ['protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat']) if (ok(s[k], MAX.grams)) m[k] = round1(s[k])
    const sodium = Math.round(saltToSodiumMg(s.salt))
    if (ok(sodium, MAX.sodium)) m.sodium = sodium
    const has = ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat', 'sodium'].some(k => m[k] !== undefined)
    out.push(has ? m : { ...m, empty: true })
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** Odcisk posiłku: to, co trafia do Zdrowia. Inny odcisk = zapisz ponownie. */
export function mealSignature(m) {
  return ['at', 'kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat', 'sodium'].map(k => m[k] ?? '').join('|')
}

/**
 * Co zrobić ze Zdrowiem przy synchronizacji: `meals` (z mealsFromEntries) wobec `ledger`
 * ({ [mealId]: signature } – co już tam zapisaliśmy). → { write: [meal], remove: [id] }.
 */
export function planHealthSync(meals, ledger = {}, { dates } = {}) {
  const write = [], remove = []
  const seen = new Set()
  for (const m of meals) {
    seen.add(m.id)
    if (m.empty) { if (ledger[m.id] !== undefined) remove.push(m.id); continue }
    if (ledger[m.id] !== mealSignature(m)) write.push(m)
  }
  // `dates`: dni, których wpisy przekazano w całości – posiłek zapisany kiedyś w Zdrowiu, którego
  // w tych dniach już nie ma (wpisy usunięte, nagrobki wyczyszczone), też wychodzi ze Zdrowia.
  if (dates) {
    const days = new Set(dates)
    for (const id of Object.keys(ledger)) if (!seen.has(id) && days.has(id.slice(0, 10))) remove.push(id)
  }
  return { write, remove }
}

/** Dla wtyczki: tylko pola, które zna (bez date/empty). */
export const toPluginMeal = m => {
  const out = { id: m.id, meal: m.meal, at: m.at }
  if (m.version) out.version = m.version
  for (const k of ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'satFat', 'sodium']) if (m[k] !== undefined) out[k] = m[k]
  return out
}

// ---------------------------------------------------------------- odczyty (Zdrowie → serwer) --

// Identyfikatory pakietów, które są OpenFIT (także po zmianie ustaw-identyfikator.command).
const OWN = /^pl\.openfit(\.|$)/
/** Czy rekord ze Zdrowia jest nasz (nigdy nie czytamy własnych zapisów jako nowych). */
export function isOwnRecord(rec) {
  if (!rec || typeof rec !== 'object') return false
  if (String(rec.clientId || '').startsWith(SYNC_PREFIX)) return true
  return OWN.test(String(rec.origin || ''))
}

const ID_OK = /^[A-Za-z0-9_-]{1,64}$/
const pad = n => String(n).padStart(2, '0')
export const localDate = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const KG = [20, 400]

/**
 * Odczyty ze Zdrowia → rekordy kolekcji `readings` (contract/schemas/reading.schema.json).
 * daily: [{ d, active?, basal?, steps? }], weights: [{ t, kg, id, origin, clientId? }],
 * workouts: [{ id, start, end, kcal?, sport, origin, clientId? }]. `now` = _ts.
 */
export function readingsFromHealth({ daily = [], weights = [], workouts = [] } = {}, now = Date.now()) {
  const out = []
  const push = r => { if (ID_OK.test(r.id) && Number.isFinite(r.wartosc) && r.wartosc >= 0) out.push({ ...r, _ts: now, zrodlo: 'apple_health' }) }
  for (const d of daily) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d?.d || '')) continue
    for (const [k, rodzaj] of [['active', 'energia_aktywna'], ['basal', 'energia_spoczynkowa'], ['steps', 'kroki']]) {
      const v = Number(d[k])
      if (Number.isFinite(v) && v > 0) push({ id: `ah-d-${rodzaj}-${d.d}`, date: d.d, rodzaj, wartosc: Math.round(v), at: null })
    }
  }
  for (const w of weights) {
    if (!w || isOwnRecord(w)) continue
    const kg = Number(w.kg), t = Number(w.t)
    if (!(kg >= KG[0] && kg <= KG[1]) || !Number.isFinite(t)) continue
    push({ id: 'ah-' + String(w.id), date: localDate(t), rodzaj: 'waga', wartosc: Math.round(kg * 100) / 100, at: Math.round(t) })
  }
  for (const w of workouts) {
    if (!w || isOwnRecord(w)) continue
    const t = Number(w.start)
    if (!Number.isFinite(t)) continue
    const kcal = Number(w.kcal)
    push({ id: 'ah-' + String(w.id), date: localDate(t), rodzaj: 'trening', wartosc: Number.isFinite(kcal) && kcal > 0 ? Math.round(kcal) : 0, at: Math.round(t) })
  }
  return out
}

/** Tylko odczyty zmienione od ostatniego wysłania (`sent`: { id: [wartosc, date] }). */
export function changedReadings(readings, sent = {}) {
  return readings.filter(r => !Array.isArray(sent[r.id]) || sent[r.id][0] !== r.wartosc)
}
