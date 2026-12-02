// Klient API OpenFIT (kontrakt: api/openapi.yaml, wersja 0.9.x). Sesja w ciasteczku hf_sess –
// front nie widzi tokenu. W trybie atrapy (VITE_MOCK=1) odpowiada src/mock/server.js w przeglądarce.
// Aplikacja natywna (agent D) może podać własny transport: setTransport({ base, headers }).
import { getLang, t } from '../i18n/core.js'
const MOCK = !!import.meta.env?.VITE_MOCK
// prefiks podścieżki z budowy: '/fit/' → '/fit', './' → '.'
let transport = { base: (import.meta.env?.BASE_URL || './').replace(/\/$/, '') || '', headers: () => ({}) }
export function setTransport(t) { transport = { ...transport, ...t } }

export class ApiError extends Error {
  constructor(status, code, retryAfter, text) { super(code || 'http ' + status); this.status = status; this.code = code; this.retryAfter = retryAfter; this.text = text || null }
  get offline() { return this.status === 0 }
  get aborted() { return this.status === -1 }
  get unauthorized() { return this.status === 401 }
}

let onUnauthorized = () => {}
export const setUnauthorizedHandler = fn => { onUnauthorized = fn }

async function call(method, path, body, { quiet401 = false, timeout = 15000, signal = null } = {}) {
  let status, data, retryAfter
  if (MOCK) {
    const { handle } = await import('../mock/server.js')
    ;({ status, data, retryAfter } = await handle(method, path, body))
  } else {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout)
    // anulowanie z zewnątrz (wyszukiwarka porzuca zapytanie, gdy użytkownik pisze dalej)
    if (signal) { if (signal.aborted) throw new ApiError(-1, 'anulowane'); signal.addEventListener('abort', () => ctl.abort(), { once: true }) }
    let res
    try {
      res = await fetch(transport.base + path, {
        method, credentials: 'same-origin', signal: ctl.signal,
        headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), Accept: 'application/json', 'Accept-Language': getLang(), ...transport.headers() },
        body: body !== undefined ? JSON.stringify(body) : undefined
      })
    } catch { if (signal && signal.aborted) throw new ApiError(-1, 'anulowane'); throw new ApiError(0, 'offline') } finally { clearTimeout(timer) }
    status = res.status
    retryAfter = Number(res.headers.get('Retry-After')) || undefined
    const text = status === 204 ? '' : await res.text().catch(() => '')
    try { data = text ? JSON.parse(text) : null } catch { data = null }
  }
  if (status >= 200 && status < 300) return data
  if (status === 401 && !quiet401) onUnauthorized()
  throw new ApiError(status, data && (data.error || data.code), retryAfter || (data && data.retryAfter), data && data.message)
}
const q = o => { const s = new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')).toString(); return s ? '?' + s : '' }

const ASYSTENT = { claude: 'Claude', chatgpt: 'ChatGPT' }
const hostOf = u => { try { return new URL(u).host } catch { return null } }
// GET /api/connectors → { enabled, url, clients[], uzycie }
const fromConnectors = r => ({
  enabled: true, url: r && r.adres, uzycie: r && r.uzycie,
  clients: ((r && r.polaczenia) || []).map(p => ({ id: p.id, name: ASYSTENT[p.asystent] || p.klient || t('common.app'), created: p.utworzono, lastUsed: p.ostatnio,
    expires: p.wygasa, host: hostOf(p.adresPowrotu), scopes: p.zapis ? ['fit:read', 'fit:write'] : ['fit:read'] }))
})
// GET /api/oauth/requests/{id} → { client, scopes, redirectHost, loopback, zapis, dni, dniWybor }
const fromRequest = r => ({
  id: r.id, client: { name: ASYSTENT[r.asystent] || r.klient || t('common.app'), verified: r.asystent === 'claude' || r.asystent === 'chatgpt' },
  scopes: r.zakresy || [], redirectHost: hostOf(r.adresPowrotu), loopback: !!r.petlaZwrotna, zapis: r.zapis !== false, dni: r.dni, dniWybor: r.dniWybor, expiresAt: r.wygasa
})

export const api = {
  mock: MOCK,
  // Konta (kontrakt 2.0.0 – wiele kont jak w Habcore Gym). Serwer bez /api/auth/config (kontrakt ≤ 1.1) → tryb
  // „jedno konto, samo hasło” (legacy: true).
  authConfig: () => call('GET', '/api/auth/config', undefined, { quiet401: true }).catch(e => { if (e.offline) throw e; return { legacy: true, rejestracja: 'zamknieta', resetMailem: false, minDlugoscHasla: 12, passkey: true, dokumenty: null } }),
  login: (password, identifier) => call('POST', '/api/login', { password, klient: 'web', ...(identifier ? { identifier } : {}) }, { quiet401: true }),
  register: body => call('POST', '/api/register', { ...body, klient: 'web' }, { quiet401: true }),
  registerPasskeyOptions: body => call('POST', '/api/register/passkey/options', { ...body, klient: 'web' }, { quiet401: true }),
  registerPasskeyVerify: (cid, credential, nazwa) => call('POST', '/api/register/passkey/verify', { cid, credential, nazwa }, { quiet401: true }),
  resetRequest: identifier => call('POST', '/api/password-reset/request', { identifier }, { quiet401: true }),
  reset: (identifier, code, next) => call('POST', '/api/password-reset', { identifier, code, next, klient: 'web' }, { quiet401: true }),
  setEmail: (email, password) => call('POST', '/api/account/email', { email, password }, { quiet401: true }),
  deleteAccount: body => call('POST', '/api/account/delete', body, { quiet401: true }),
  // administrator (me.admin)
  adminUsers: () => call('GET', '/api/admin/users'),
  adminResetCode: id => call('POST', `/api/admin/users/${encodeURIComponent(id)}/password-reset`),
  adminDisable: (id, disabled) => call('POST', `/api/admin/users/${encodeURIComponent(id)}/disable`, { disabled }),
  adminDelete: id => call('DELETE', `/api/admin/users/${encodeURIComponent(id)}`),
  adminInvites: () => call('GET', '/api/admin/invites'),
  adminInviteNew: note => call('POST', '/api/admin/invites', note ? { note } : {}),
  adminInviteDelete: code => call('DELETE', `/api/admin/invites/${encodeURIComponent(code)}`),
  // Łącznik MCP do Claude / ChatGPT (agent M, kontrakt 2.2.0): GET/DELETE /api/connectors[/{id}], ekran zgody
  // /api/oauth/requests/{id}[/approve|/deny]. Odpowiedzi M tłumaczone na kształt używany przez ekrany C.
  connector: () => call('GET', '/api/connectors').then(fromConnectors),
  connectorRevoke: id => call('DELETE', '/api/connectors/' + encodeURIComponent(id)),
  connectorRevokeAll: () => call('DELETE', '/api/connectors'),
  consentGet: id => call('GET', '/api/oauth/requests/' + encodeURIComponent(id)).then(fromRequest),
  consentDecide: (id, allow, { zapis = true, dni } = {}) => call('POST', '/api/oauth/requests/' + encodeURIComponent(id) + (allow ? '/approve' : '/deny'), allow ? { zapis, ...(dni ? { dni } : {}) } : {}),
  logout: () => call('POST', '/api/logout', undefined, { quiet401: true }),
  logoutAll: () => call('POST', '/api/logout-all', undefined, { quiet401: true }),
  changePassword: (current, next) => call('POST', '/api/password', { current, next }, { quiet401: true }),
  // klucze dostępu (WebAuthn): logowanie i zarządzanie – wyzwanie z serwera, odpowiedź przeglądarki z powrotem
  passkeyLoginOptions: () => call('POST', '/api/login/passkey/options', undefined, { quiet401: true }),
  passkeyLoginVerify: (cid, credential) => call('POST', '/api/login/passkey/verify', { cid, credential, klient: 'web' }, { quiet401: true }),
  passkeys: () => call('GET', '/api/passkeys'),
  passkeyAddOptions: () => call('POST', '/api/passkeys/options'),
  passkeyAddVerify: (cid, credential, nazwa) => call('POST', '/api/passkeys/verify', { cid, credential, nazwa }),
  passkeyDelete: id => call('DELETE', '/api/passkeys/' + encodeURIComponent(id)),
  me: () => call('GET', '/api/me'),
  // → { items, poprawione? } (2.3.0: `poprawione` = zapytanie po poprawieniu literówki)
  search: (text, limit = 25, signal = null) => call('GET', '/api/search' + q({ q: text, limit }), undefined, { signal }),
  barcode: ean => call('GET', '/api/barcode/' + encodeURIComponent(ean)),
  sources: () => call('GET', '/api/sources'),
  pull: (coll, since) => call('GET', '/api/' + coll + q({ since: since || undefined })),
  push: (coll, items) => call('PUT', '/api/' + coll, { items }),
  exportAll: () => call('GET', '/api/export'),
  pairCode: () => call('POST', '/api/integration/pair-code'),
  tokens: () => call('GET', '/api/integration/tokens'),
  revokeToken: id => call('DELETE', '/api/integration/tokens/' + encodeURIComponent(id)),
  assistantConfig: () => call('GET', '/api/assistant/config'),
  setAssistantConfig: patch => call('PUT', '/api/assistant/config', patch),
  parseMeal: (text, date, meal) => call('POST', '/api/assistant/parse-meal', { text, date, meal }, { timeout: 60000 })
}
