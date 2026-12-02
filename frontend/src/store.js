// Stan aplikacji (zustand). Kolekcje właściciela żyją w pamięci i w IndexedDB; każda zmiana to
// rekord z nowym _ts zapisany lokalnie i dopisany do kolejki – interfejs nigdy nie czeka na sieć.
import { create } from 'zustand'
import { api, setUnauthorizedHandler } from './lib/api.js'
import * as db from './lib/db.js'
import { syncCollection } from './lib/sync.js'
import { stamp, newId, prune } from './lib/merge.js'
import { today, addDays } from './lib/dates.js'
import { entryFields, entryUnit, productFromEntry, productKey, customAsProduct, recipeAsProduct, byMeal, mealName } from './lib/nutri.js'
import { targetFor } from './lib/goals.js'
import { policzCel, celZPropozycji, zmianaWagi } from './lib/algorytm-celow.js'
import { t, getLang, setLang, isLang, takeExplicit } from './i18n/index.js'

const C = db.COLLECTIONS
const emptyDirty = () => Object.fromEntries(C.map(c => [c, []]))
let syncTimer = null, syncing = null, pulledFull = false, booted = false

export const useStore = create((set, get) => ({
  auth: 'boot',            // boot | in | out
  logoutReason: null,
  me: null,
  diary: [], custom: [], recipes: [], targets: [], readings: [], settings: [],
  dirty: emptyDirty(),
  since: {},
  sync: 'idle',            // idle | syncing | offline | error
  lastSync: 0,
  online: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  date: today(),
  sources: null,
  toast: null,
  updateReady: false,      // service worker ma nową wersję aplikacji (lib/pwa.js) – pasek „Odśwież”

  // ---- start, logowanie, wylogowanie ----
  async boot() {
    if (booted) return
    booted = true
    setUnauthorizedHandler(() => get().auth === 'in' && get().logout({ remote: false, reason: 'sesja' }))
    let known = false
    try { known = !!(await db.metaGet('zalogowany')) } catch { /* brak IndexedDB – działamy w pamięci */ }
    if (known) {
      await get().loadLocal()
      get().applyAccountLang()
      set({ auth: 'in' })
      get().syncNow()
      api.me().then(async me => { const before = get().diary.length; await get().adoptAccount(me); set({ me }); if (before && !get().diary.length) get().syncNow() }).catch(() => {})
      return
    }
    try {
      const me = await api.me()
      await get().adoptAccount(me)
      await db.metaSet('zalogowany', 1).catch(() => {})
      set({ me, auth: 'in' })
      get().syncNow()
    } catch { set({ auth: 'out' }) }
  },
  async loadLocal() {
    const out = {}
    for (const c of C) out[c] = prune(await db.all(c).catch(() => []))
    out.dirty = (await db.metaGet('dirty').catch(() => null)) || emptyDirty()
    out.since = (await db.metaGet('since').catch(() => null)) || {}
    set(out)
  },
  // Po każdym udanym wejściu (hasło, klucz dostępu, rejestracja, kod resetu). Urządzenie trzyma dane jednego
  // konta: gdy wchodzi inne niż ostatnio (np. sesja wygasła bez wylogowania), lokalna baza jest czyszczona.
  async signedIn() {
    let me = null
    try { me = await api.me() } catch { /* offline zaraz po logowaniu – dane dociągnie synchronizacja */ }
    await get().adoptAccount(me)
    await db.metaSet('zalogowany', 1).catch(() => {})
    set({ auth: 'in', date: today(), logoutReason: null, me })
    await get().syncNow()
  },
  async adoptAccount(me) {
    if (!me || me.id == null) return
    const prev = await db.metaGet('konto').catch(() => null)
    if (prev && prev !== me.id) {
      await db.wipe(); pulledFull = false
      set({ diary: [], custom: [], recipes: [], targets: [], readings: [], settings: [], dirty: emptyDirty(), since: {} })
    }
    await db.metaSet('konto', me.id).catch(() => {})
  },
  async login(password, identifier) { await api.login(password, identifier); await get().signedIn() },
  async register(body) { await api.register(body); await get().signedIn() },
  async registerPasskey(body) {
    const { startRegistration } = await import('@simplewebauthn/browser')
    const { cid, options } = await api.registerPasskeyOptions(body)
    const credential = await startRegistration({ optionsJSON: options })
    await api.registerPasskeyVerify(cid, credential, (navigator.userAgentData?.platform || navigator.platform || t('common.device')).slice(0, 60))
    await get().signedIn()
  },
  async resetPassword(identifier, code, next) { await api.reset(identifier, code, next); await get().signedIn() },
  async loginPasskey() {
    const { startAuthentication } = await import('@simplewebauthn/browser')
    const { cid, options } = await api.passkeyLoginOptions()
    const credential = await startAuthentication({ optionsJSON: options })
    await api.passkeyLoginVerify(cid, credential)
    await get().signedIn()
  },
  // Wylogowanie czyści wszystko, co aplikacja trzyma na urządzeniu (plan 9.2 C).
  async logout({ remote = true, reason = null, everywhere = false } = {}) {
    if (remote) await (everywhere ? api.logoutAll() : api.logout()).catch(() => {})
    clearTimeout(syncTimer); pulledFull = false
    await db.wipe()
    // po ponownym wejściu aplikacja zaczyna od „Dziś”, nie od ekranu, z którego się wylogowano (zgoda OAuth zostaje)
    try { if (!location.hash.startsWith('#/zgoda')) history.replaceState(null, '', location.pathname + location.search + '#/') } catch { /* brak */ }
    try { navigator.serviceWorker?.controller?.postMessage({ type: 'wipe' }) } catch { /* brak SW */ }
    try { if (globalThis.caches) for (const k of await caches.keys()) await caches.delete(k) } catch { /* brak */ }
    try { const zostaja = ['hfit-motyw', 'hfit-jezyk'].map(k => [k, localStorage.getItem(k)]); localStorage.clear(); sessionStorage.clear(); for (const [k, v] of zostaja) if (v) localStorage.setItem(k, v) } catch { /* brak */ }
    set({ auth: 'out', me: null, diary: [], custom: [], recipes: [], targets: [], readings: [], settings: [], dirty: emptyDirty(), since: {}, sync: 'idle', lastSync: 0, sources: null, logoutReason: reason })
  },

  // ---- zapis rekordu (lokalnie + kolejka) ----
  save(coll, record) {
    const rec = { ...record, _ts: stamp() }
    const list = get()[coll]
    const i = list.findIndex(r => r.id === rec.id)
    const next = i < 0 ? [...list, rec] : list.map(r => (r.id === rec.id ? rec : r))
    const dirty = { ...get().dirty, [coll]: [...new Set([...(get().dirty[coll] || []), rec.id])] }
    set({ [coll]: next, dirty })
    db.putMany(coll, [rec]).catch(() => {})
    db.metaSet('dirty', dirty).catch(() => {})
    get().syncSoon()
    return rec
  },
  remove(coll, id) { return get().save(coll, { id, deleted: true }) },
  restore(coll, record) { return get().save(coll, record) },

  // ---- synchronizacja ----
  syncSoon(ms = 1200) { clearTimeout(syncTimer); syncTimer = setTimeout(() => get().syncNow(), ms) },
  async syncNow() {
    if (get().auth !== 'in') return
    if (syncing) return syncing
    syncing = (async () => {
      set({ sync: 'syncing' })
      try {
        for (const coll of C) {
          const st = get()
          // pierwsze pobranie w sesji – pełne; potem przyrostowe z zakładką (zegary urządzeń się różnią)
          const since = pulledFull && st.since[coll] ? Math.max(0, st.since[coll] - 600000) : 0
          const r = await syncCollection(coll, { api, local: st[coll], dirtyIds: st.dirty[coll] || [], since })
          const cur = get()
          // scalony wynik + to, co właściciel zmienił w trakcie żądania
          const byId = new Map(r.items.map(x => [x.id, x]))
          for (const x of cur[coll]) { const o = byId.get(x.id); if (!o || (x._ts || 0) > (o._ts || 0)) byId.set(x.id, x) }
          const sentOk = new Set(r.sent.filter(s => (byId.get(s.id) || {})._ts === s._ts).map(s => s.id))
          const dirty = { ...cur.dirty, [coll]: (cur.dirty[coll] || []).filter(id => !sentOk.has(id)) }
          const sinceNext = { ...cur.since, [coll]: r.ts }
          set({ [coll]: [...byId.values()], dirty, since: sinceNext })
          await db.putMany(coll, r.changed).catch(() => {})
          await db.metaSet('dirty', dirty).catch(() => {})
          await db.metaSet('since', sinceNext).catch(() => {})
        }
        pulledFull = true
        set({ sync: 'idle', lastSync: Date.now(), online: true })
        get().applyAccountLang()
      } catch (e) {
        if (e && e.unauthorized) return
        set({ sync: e && e.offline ? 'offline' : 'error' })
        clearTimeout(syncTimer); syncTimer = setTimeout(() => get().syncNow(), 30000)
      }
    })()
    try { await syncing } finally { syncing = null }
  },
  setOnline(online) { set({ online }); if (online) get().syncNow(); else set({ sync: 'offline' }) },

  // ---- język interfejsu ----
  // Wybór w ustawieniach: od razu na urządzeniu, a przy zalogowanym koncie także w ustawieniu konta „jezyk”
  // (kolekcja settings, kontrakt 2.4.0) – serwer pisze w nim e-maile, a inne urządzenia konta przejmują wybór.
  setLanguage(id) {
    const l = setLang(id)
    if (get().auth === 'in' && get().setting('jezyk') !== l) get().setSetting('jezyk', l)
    return l
  },
  // Po wczytaniu danych konta: świeży wybór użytkownika z tej sesji (np. na ekranie logowania) wygrywa i trafia do
  // konta; inaczej obowiązuje język konta; konto bez ustawienia dostaje język urządzenia (po pełnej synchronizacji).
  applyAccountLang() {
    if (get().auth !== 'in' && !get().settings.length) return
    const acc = get().setting('jezyk')
    if (takeExplicit()) { if (get().auth === 'in' && acc !== getLang()) get().setSetting('jezyk', getLang()); return }
    if (isLang(acc)) { if (acc !== getLang()) setLang(acc, { chosen: false }) }
    else if (pulledFull && get().auth === 'in') get().setSetting('jezyk', getLang())
  },

  // ---- dziennik ----
  setDate(date) { set({ date }) },
  addEntry(product, qty, unit, { date = get().date, meal, szacunek = false } = {}) {
    return get().save('diary', { id: newId('e'), date, meal, ...entryFields(product, qty, unit), ...(szacunek ? { szacunek: true } : {}) })
  },
  updateEntry(entry, qty, unit, meal = entry.meal) {
    const p = productFromEntry(entry)
    if (!p.porcje.length && entry.portion) p.porcje = [{ nazwa: entry.portion, g: entry.grams / (entry.qty || 1) }]
    return get().save('diary', { ...entry, meal, ...entryFields({ ...p, nazwa: entry.name }, qty, unit), name: entry.name })
  },
  // kopiowanie posiłku lub całego dnia: nowe wpisy z tymi samymi migawkami
  copyEntries(entries, toDate, toMeal) {
    const out = []
    for (const e of entries) {
      if (e.deleted) continue
      const { id, _ts, ...rest } = e
      out.push(get().save('diary', { ...rest, id: newId('e'), date: toDate, meal: toMeal || e.meal }))
    }
    return out
  },
  removeEntries(entries) { for (const e of entries) get().remove('diary', e.id) },

  // ---- ustawienia (kolekcja settings: id = klucz) ----
  setting(id, fallback = null) { const r = get().settings.find(s => s.id === id && !s.deleted); return r && r.value !== undefined ? r.value : fallback },
  setSetting(id, value) { return get().save('settings', { id, value }) },
  toggleFav(product) {
    const list = get().setting('ulubione', [])
    const key = productKey(product)
    const on = list.some(p => productKey(p) === key)
    const { kompletnosc, popularnosc, inneZrodla, ...snap } = product
    get().setSetting('ulubione', on ? list.filter(p => productKey(p) !== key) : [snap, ...list].slice(0, 200))
    return !on
  },
  setReading(date, rodzaj, wartosc) {
    const id = `r-${date}-${rodzaj}`
    if (wartosc == null) return get().remove('readings', id)
    return get().save('readings', { id, date, rodzaj, wartosc, at: Date.now(), zrodlo: 'reczny' })
  },

  // Ręczny pomiar wagi: nowy rekord (kilka dziennie dozwolone) albo poprawka istniejącego ręcznego.
  saveWeight({ id, date, time, kg }) {
    const at = time ? new Date(`${date}T${time}:00`).getTime() : null
    return get().save('readings', { id: id || newId('rw'), date, rodzaj: 'waga', wartosc: Math.round(kg * 10) / 10, at: Number.isFinite(at) ? at : null, zrodlo: 'reczny' })
  },
  // Szybkie kcal: wpis bez produktu (sama energia, makro opcjonalnie) – src i productId puste, 1 porcja.
  addQuick({ name, kcal, bialko = null, tluszcz = null, wegle = null }, { date = get().date, meal } = {}) {
    const n = { kcal: Math.round(kcal), bialko: bialko ?? 0, tluszcz: tluszcz ?? 0, wegle: wegle ?? 0, blonnik: null, cukry: null, nasycone: null, sol: null }
    return get().save('diary', { id: newId('e'), date, meal, src: null, productId: null, name: (name || '').trim() || t('common.quickKcal'), qty: 1, unit: 'porcja', portion: 'porcja',
      grams: 0, na100: n, wartosci: n, note: 'szybkie kcal' })
  },
  // Woda: jeden odczyt na dzień (suma ml). Notatka dnia: ustawienie „notatka-RRRR-MM-DD”.
  addWater(date, ml) {
    const cur = readingOn(get(), date, 'woda') || 0
    const next = Math.max(0, Math.min(20000, cur + ml))
    return next > 0 ? get().save('readings', { id: `r-${date}-woda`, date, rodzaj: 'woda', wartosc: next, at: null, zrodlo: 'reczny' }) : get().remove('readings', `r-${date}-woda`)
  },
  setNote(date, text) {
    const t = String(text || '').trim().slice(0, 2000)
    return t ? get().setSetting('notatka-' + date, t) : (get().settings.some(x => x.id === 'notatka-' + date && !x.deleted) ? get().remove('settings', 'notatka-' + date) : null)
  },

  // ---- profil (ankieta) i cel z algorytmu ----
  saveProfile(patch) {
    const cur = get().setting('profil', {}) || {}
    return get().setSetting('profil', { ...cur, ...patch, zaktualizowano: new Date().toISOString() })
  },
  // Zatwierdzenie propozycji: zapisuje cel „domyslny” i wagę, z której go policzono (do późniejszej propozycji przeliczenia).
  applyProposal(wynik, profil) {
    const prev = get().targets.find(t => t.id === 'domyslny' && !t.deleted) || null
    get().save('targets', celZPropozycji(wynik, profil, prev))
    get().saveProfile({ ...profil, wagaObliczen: wynik.waga, odlozonoPrzy: null })
  },
  postponeProposal(waga) { get().saveProfile({ odlozonoPrzy: Math.round(waga * 10) / 10 }) },

  showToast(text, action) { const id = Date.now(); set({ toast: { id, text, action } }); setTimeout(() => get().toast?.id === id && set({ toast: null }), action ? 6000 : 2600) },
  async loadSources() { try { const r = await api.sources(); set({ sources: r.items || [] }) } catch { /* offline – nazwy źródeł z lib/nutri.js */ } }
}))

// ---- selektory (czyste funkcje nad stanem) ----
export const live = list => list.filter(r => !r.deleted)
export const entriesOn = (state, date) => state.diary.filter(e => !e.deleted && e.date === date)
export const targetOn = (state, date) => targetFor(date, state.targets)
export const readingOn = (state, date, rodzaj) => {
  const rs = state.readings.filter(r => !r.deleted && r.date === date && r.rodzaj === rodzaj)
  if (!rs.length) return null
  // wiele odczytów dnia: waga – ostatni, reszta – suma (np. kilka treningów)
  return rodzaj === 'waga' ? rs.sort(weightOrder)[0].wartosc : rs.reduce((a, r) => a + (r.wartosc || 0), 0)
}
// Ostatnio używane: z dziennika (migawki), najnowsze pierwsze, bez powtórzeń; z ostatnią ilością.
export function recents(state, limit = 40) {
  const seen = new Map()
  // szybkie kcal to nie produkt – nie mają wartości na 100 g, więc nie trafiają na listy do ponownego dodania
  const list = state.diary.filter(e => !e.deleted && e.name && e.note !== 'szybkie kcal').sort((a, b) => (b.id < a.id ? -1 : 1))
  for (const e of list) {
    const p = productFromEntry(e)
    const key = productKey(p)
    if (seen.has(key)) { seen.get(key).uses++; continue }
    if (seen.size >= limit * 3) break
    seen.set(key, { product: p, last: { qty: e.qty, unit: entryUnit(e) }, uses: 1, meal: e.meal })
  }
  return [...seen.values()].slice(0, limit)
}
// Częste: produkty z co najmniej dwoma wpisami, najczęstsze pierwsze (przy remisie – świeższe).
export function frequent(state, limit = 40) {
  return recents(state, 200).map((r, i) => ({ ...r, i })).filter(r => r.uses >= 2).sort((a, b) => b.uses - a.uses || a.i - b.i).slice(0, limit)
}
export const lastUse = (state, product) => {
  const key = productKey(product)
  const e = state.diary.filter(x => !x.deleted && productKey(productFromEntry(x)) === key).sort((a, b) => (b.id < a.id ? -1 : 1))[0]
  return e ? { qty: e.qty, unit: entryUnit(e) } : null
}
export const ownProducts = state => [
  ...live(state.custom).map(customAsProduct),
  ...live(state.recipes).filter(r => (r.skladniki || []).length).map(recipeAsProduct)
]
// Pomiary wagi (kolekcja readings, rodzaj „waga”): najnowsze pierwsze. Ręczne wpisy (zrodlo: reczny) można
// edytować i usuwać; te z Apple Zdrowia są tylko do odczytu. W obrębie dnia decyduje godzina pomiaru, a gdy jej
// nie podano – chwila wpisania (ręczny wpis bez godziny, dodany po porannym pomiarze ze Zdrowia, jest „ostatni”).
const weightOrder = (a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : ((b.at || b._ts || 0) - (a.at || a._ts || 0)))
export const weights = state => state.readings.filter(r => !r.deleted && r.rodzaj === 'waga' && r.wartosc > 0).sort(weightOrder)
export const lastWeight = state => weights(state)[0] || null
// Profil z ankiety i aktualna waga do obliczeń (ostatni pomiar, a gdy go nie ma – waga z ankiety).
export const profileOf = state => { const r = state.settings.find(s => s.id === 'profil' && !s.deleted); return (r && r.value) || null }
export const currentWeight = state => { const w = lastWeight(state); const p = profileOf(state); return w ? w.wartosc : (p && p.waga) || null }
export const proposalFor = (state, profil = profileOf(state)) => (profil ? policzCel(profil, { waga: (lastWeight(state) || {}).wartosc || null }) : null)
// Propozycja przeliczenia celu po zmianie wagi o ≥ 2 kg (tylko gdy cel policzono z ankiety).
export const weightNudge = state => {
  const p = profileOf(state), w = lastWeight(state)
  const z = p && w ? zmianaWagi(p, w.wartosc) : null
  if (!z) return null
  const nowy = policzCel(p, { waga: w.wartosc })
  const stary = state.targets.find(t => t.id === 'domyslny' && !t.deleted) || null
  return nowy && stary && (nowy.kcal !== stary.kcal || nowy.bialko !== stary.bialko) ? { ...z, nowy, stary } : null
}
// Ankieta na start: po pierwszej synchronizacji, gdy konto nie ma ani profilu, ani celu i nie pominęło ankiety.
export const needsOnboarding = state => state.auth === 'in' && state.lastSync > 0
  && !state.settings.some(s => (s.id === 'profil' || s.id === 'ankieta') && !s.deleted)
  && !state.targets.some(t => !t.deleted && t.kcal > 0)
export const noteOn = (state, date) => { const r = state.settings.find(s => s.id === 'notatka-' + date && !s.deleted); return (r && r.value) || '' }
export const pendingCount = state => C.reduce((a, c) => a + (state.dirty[c] || []).length, 0)
export { byMeal, mealName, addDays }
