// Start warstwy natywnej w aplikacji iOS (agent D). Front (agent C) woła raz przy starcie:
//
//   import { registerNative } from './platform.js'
//   import { setTransport, api } from './api.js'
//   if (isNative()) import('./native-ios.js').then(m => m.bootNative({ registerNative, setTransport, getEntries }))
//
// Robi trzy rzeczy:
//  1. Sesja: adres serwera i token sesji `hfs_…` (logowanie z `klient: 'natywny'`, kontrakt
//     /api/login) w pęku kluczy iOS (@aparajita/capacitor-secure-storage), nigdy w localStorage;
//     transport API (setTransport) wysyła `Authorization: Bearer hfs_…` na adres serwera.
//  2. registerNative({ scan, scanner, health, session }) – interfejs z platform.js.
//  3. Zdrowie: synchronizacja przy starcie i przy każdym powrocie aplikacji na wierzch.
import { scanBarcode, scanPermission, scanSupported, openScanSettings } from './scan.js'
import { createHealthSync } from './health-sync.js'
import { healthOpenSettings } from './health-apple.js'

const K_SERVER = 'hf.server'
const K_TOKEN = 'hf.token'
const memory = new Map()
const TIMEOUT = 4000

// Moduł w zwykłym obiekcie (Proxy z registerPlugin odpowiada na `then`).
let secure = null
function store() {
  if (!secure) {
    secure = import('@aparajita/capacitor-secure-storage')
      .then(m => ({ s: m && m.SecureStorage && typeof m.SecureStorage.get === 'function' ? m.SecureStorage : null }))
      .catch(() => ({ s: null }))
  }
  return secure
}
const within = (p, ms = TIMEOUT) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('timeout')), ms)
  Promise.resolve(p).then(v => { clearTimeout(t); res(v) }, e => { clearTimeout(t); rej(e) })
})
export async function secureGet(key) {
  const { s } = await store()
  if (s) { try { const v = await within(s.get(key)); return typeof v === 'string' && v ? v : null } catch { /* pamięć procesu */ } }
  return memory.get(key) || null
}
export async function secureSet(key, value) {
  const v = String(value ?? '').trim()
  const { s } = await store()
  if (!v) { if (s) { try { await within(s.remove(key)) } catch { /* nic */ } } memory.delete(key); return }
  if (s) { try { await within(s.set(key, v)); memory.delete(key); return } catch { /* pamięć procesu */ } }
  memory.set(key, v)
}

/** Adres serwera: tylko https:// (wyjątek: http://127.0.0.1 / localhost do testów w symulatorze). */
export function normalizeServer(url) {
  let u
  try { u = new URL(String(url || '').trim()) } catch { return null }
  const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost'
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null
  if (u.username || u.password || u.search || u.hash) return null
  return u.origin + u.pathname.replace(/\/+$/, '')
}

export function createSession({ fetchImpl = (...a) => globalThis.fetch(...a) } = {}) {
  let server = null, token = null
  const ready = (async () => { server = await secureGet(K_SERVER); token = await secureGet(K_TOKEN) })()
  return {
    ready,
    get server() { return server },
    get loggedIn() { return !!token },
    headers: () => (token ? { Authorization: 'Bearer ' + token } : {}),
    async setServer(url) {
      const n = normalizeServer(url)
      if (!n) throw Object.assign(new Error('bad-server'), { code: 'bad-server' })
      if (n !== server) { token = null; await secureSet(K_TOKEN, '') }
      server = n
      await secureSet(K_SERVER, n)
      return n
    },
    /** Logowanie hasłem jako klient natywny → token w pęku kluczy. Rzuca { status } przy błędzie. */
    async login(password) {
      if (!server) throw Object.assign(new Error('no-server'), { code: 'no-server' })
      let res
      try {
        res = await fetchImpl(server + '/api/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ password, klient: 'natywny' })
        })
      } catch { throw Object.assign(new Error('offline'), { code: 'offline', status: 0 }) }
      const data = await res.json().catch(() => null)
      if (!res.ok || !data || typeof data.token !== 'string' || !/^hfs_[A-Za-z0-9_-]{32,}$/.test(data.token)) {
        throw Object.assign(new Error('login-failed'), { code: res.status === 429 ? 'too-many' : 'login-failed', status: res.status })
      }
      token = data.token
      await secureSet(K_TOKEN, token)
      return { expiresAt: data.expiresAt || null }
    },
    async logout() {
      if (server && token) { try { await fetchImpl(server + '/api/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }) } catch { /* offline: token i tak znika */ } }
      token = null
      await secureSet(K_TOKEN, '')
    },
    /** Serwer odrzucił token (401): zapomnij go, ekran logowania poprosi o hasło. */
    async forget() { token = null; await secureSet(K_TOKEN, '') }
  }
}

/**
 * registerNative, setTransport – z platform.js / api.js (agent C).
 * getEntries(from, to) – wpisy dziennika z lokalnej bazy (z nagrobkami).
 * pushReadings(items) – zwykle items => api.push('readings', items).
 */
export async function bootNative({ registerNative, setTransport, getEntries, pushReadings }) {
  const session = createSession()
  await session.ready
  if (setTransport) setTransport({ base: session.server || '.', headers: session.headers })
  const health = createHealthSync({ getEntries, pushReadings })
  const sync = () => health.syncNow().catch(() => null)
  registerNative({
    scan: () => scanBarcode(),
    scanner: { supported: scanSupported, permission: scanPermission, openSettings: openScanSettings },
    health: { ...health, openHealthApp: healthOpenSettings },
    session: {
      get server() { return session.server },
      get loggedIn() { return session.loggedIn },
      setServer: async url => { const s = await session.setServer(url); if (setTransport) setTransport({ base: s }); return s },
      login: session.login, logout: session.logout, forget: session.forget
    }
  })
  sync()
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync() })
  }
  return { session, health }
}
