// Wywołania natywnej wtyczki Apple Zdrowie (frontend/ios/App/App/HabcoreHealthPlugin.swift,
// jsName 'HabcoreHealth'). Poza aplikacją iOS (PWA, testy) każda funkcja odpowiada „niedostępne”
// zamiast rzucać – ekran może zawsze zapytać o stan.
//
// Uwaga (doświadczenie z Habcore Gym, coach-secrets.js): registerPlugin() oddaje Proxy, które
// odpowiada na KAŻDĄ nazwę – także `then`. Proxy nie może być wartością obietnicy (await uzna je za
// „thenable” i zawiśnie), dlatego wtyczka jedzie w zwykłym obiekcie { p }.

const NATIVE_TIMEOUT_MS = 20000
let loading = null
let injected = null

/** Tylko testy: podstawia atrapę wtyczki (albo null = brak wtyczki). */
export function setHealthPluginForTests(p) { injected = { p }; loading = null }

function isNativeIOS() {
  const C = globalThis.Capacitor
  try { return !!(C && C.isNativePlatform && C.isNativePlatform() && C.getPlatform && C.getPlatform() === 'ios') } catch { return false }
}

function plugin() {
  if (injected) return Promise.resolve(injected)
  if (!loading) {
    loading = !isNativeIOS()
      ? Promise.resolve({ p: null })
      : import('@capacitor/core')
        .then(m => ({ p: m.registerPlugin('HabcoreHealth') }))
        .catch(() => ({ p: null }))
  }
  return loading
}

const within = (promise, ms = NATIVE_TIMEOUT_MS) => new Promise((resolve, reject) => {
  const tm = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'timeout' })), ms)
  Promise.resolve(promise).then(v => { clearTimeout(tm); resolve(v) }, e => { clearTimeout(tm); reject(e) })
})

/** Kody błędów wtyczki: 'permission' | 'unavailable' | 'failed' | 'timeout' | 'unsupported'. */
export function errorCode(e) {
  const c = e && (e.code || e.errorMessage)
  return ['permission', 'unavailable', 'failed', 'timeout', 'unsupported'].includes(c) ? c : 'failed'
}

async function run(method, args) {
  const { p } = await plugin()
  if (!p) throw Object.assign(new Error('unsupported'), { code: 'unsupported' })
  return within(p[method](args))
}

/** Czy w ogóle jest Zdrowie (aplikacja iOS na iPhonie). */
export async function healthSupported() {
  const { p } = await plugin()
  return !!p
}

/**
 * Stan: { status: 'available' | 'unsupported', canWrite, write: { kcal, protein, ... }, asked }.
 * canWrite = zgoda na zapis energii (bez niej nie zapisujemy posiłków). Odczytu iOS nie zdradza.
 */
export async function healthStatus() {
  try { return await run('status') } catch { return { status: 'unsupported', canWrite: false, write: {}, asked: false } }
}

/** Systemowe okno zgód: { write: true } / { read: true } / oba. → { status, canWrite }. */
export const healthRequest = (what = { write: true, read: true }) => run('requestPermissions', what)

/** meals: wynik toPluginMeal(). → { written: [id], skipped: [{ id, reason }], failed: [id] } */
export const healthWriteMeals = meals => run('writeMeals', { meals })

/** ids: identyfikatory posiłków. → { left: [id] } (te, które Zdrowie jeszcze trzyma). */
export const healthRemoveMeals = ids => run('removeMeals', { ids })

/** from/to: 'YYYY-MM-DD' (maks. 92 dni). → { days: [{ d, active?, basal?, steps? }] } */
export const healthReadDaily = (from, to) => run('readDaily', to ? { from, to } : { from })

/** since: ms. → { records: [{ t, kg, id, origin, clientId? }] } */
export const healthReadWeights = since => run('readWeights', { since })

/** since: ms. → { records: [{ id, sport, type, start, end, kcal?, origin, clientId? }] } */
export const healthReadWorkouts = since => run('readWorkouts', { since })

/** Otwiera aplikację Zdrowie (tam zmienia się zgody po pierwszym pytaniu). */
export const healthOpenSettings = () => run('openSettings')
