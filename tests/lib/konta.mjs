// Decyzja właściciela 2.12 (druga): aplikacja WIELOKONTOWA – rejestracja na stronie jak w Habcore Gym.
// Trasy kont bierzemy z kontraktu (api/openapi.yaml), a treść żądań budujemy z ich schematów, więc testy nie
// zgadują nazw pól A. Jeśli kontrakt jeszcze nie ma rejestracji – `wielokontowe()` = false i testy kont się pomijają.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { trasy, wczytajOpenapi, SCHEMATY } from './openapi.mjs'
import { klient, losoweHaslo } from './serwer.mjs'

const RE = {
  rejestracja: /\/(register|rejestr|signup|konto\/nowe|accounts?$)/i,
  reset: /(reset|odzysk|recover|forgot|zapomn)/i,
  kody: /(recovery-?codes|kody|codes)/i,
}

export function trasaKont(rodzaj, metoda = 'POST') {
  return trasy().find(t => t.metoda === metoda && RE[rodzaj].test(t.sciezka) && !/passkey/.test(t.sciezka)) || null
}
export const wielokontowe = () => !!trasaKont('rejestracja')

function schematZadania(op) {
  const s = op?.requestBody?.content?.['application/json']?.schema
  if (!s) return {}
  if (s.$ref) { const f = s.$ref.replace('../contract/schemas/', '').split('#')[0]; return JSON.parse(fs.readFileSync(path.join(SCHEMATY, f), 'utf8')) }
  return s
}

/** Treść żądania ze schematu: identyfikator konta, hasło, zgody = true, reszta wg typu. */
export function tresc(op, { login, haslo, email, kod, legal = null, extra = {} } = {}) {
  const s = schematZadania(op)
  const o = {}
  const pola = s.properties || {}
  for (const [k, v] of Object.entries(pola)) {
    const wym = (s.required || []).includes(k)
    if (/^(password|haslo|nowe_?haslo|new_?password|next)$/i.test(k)) o[k] = haslo
    else if (/mail/i.test(k)) o[k] = email
    else if (/^(name|login|username|nazwa|uzytkownik|user|identifier)$/i.test(k)) o[k] = login
    else if (/(kod|code|token)/i.test(k) && kod) o[k] = kod
    else if (/^klient$/.test(k)) continue
    else if (/^legal$/i.test(k)) { if (legal) o[k] = { v: legal, terms: true, health: true } }
    else if (/(zgod|terms|regulamin|consent|akcept)/i.test(k)) o[k] = v.type === 'object' ? Object.fromEntries(Object.keys(v.properties || {}).map(x => [x, true])) : true
    else if (wym && v.enum) o[k] = v.enum[0]
    else if (wym && v.type === 'boolean') o[k] = true
  }
  return { ...o, ...extra }
}

/** Nowe konto przez API (rejestracja z kontraktu) i zalogowany klient. */
export async function noweKonto(url, prefiks = 'h') {
  const los = crypto.randomBytes(4).toString('hex')
  const dane = { login: `${prefiks}test${los}`, email: `${prefiks}-${los}@example.invalid`, haslo: losoweHaslo() }
  const rej = trasaKont('rejestracja')
  const k = klient(url)
  const cfg = (await k.req('GET', '/api/auth/config')).json || {}
  const r = await k.req('POST', rej.sciezka, tresc(rej.op, { ...dane, legal: cfg.dokumenty?.wersja || null }))
  if (r.status >= 300) throw new Error(`rejestracja ${rej.sciezka} → ${r.status} ${r.tekst.slice(0, 200)}`)
  if (!k.jar.size) await zalogujKonto(k, dane)
  return { ...dane, k, rejestracja: r }
}

export async function zalogujKonto(k, dane, naglowki = {}) {
  const op = trasy().find(t => t.klucz === 'POST /api/login')?.op
  const r = await k.req('POST', '/api/login', tresc(op, dane), naglowki)
  if (r.status !== 200) throw new Error('logowanie konta: ' + r.status + ' ' + r.tekst.slice(0, 200))
  return r
}

export { wczytajOpenapi }
