// Atrapa API w przeglądarce (VITE_MOCK=1): te same trasy i kształty co kontrakt 0.9.x, dane w pamięci.
// Służy do pracy nad interfejsem, zrzutów ekranu i testów – nie trafia do zwykłej budowy (import dynamiczny
// tylko w trybie atrapy). Warianty: ?mock=pusty (konto bez danych), ?mock=offline (sieć nie odpowiada),
// ?mock=wolno (opóźnienia), ?mock=blad (wyszukiwarka zwraca błąd).
import { PRODUCTS, byName } from './products.js'
import { entryFields } from '../lib/nutri.js'
import { fold } from '../lib/format.js'
import { pasujeLokalnie } from '../lib/search.js'
import { addDays, today } from '../lib/dates.js'
import { DEFAULT_TARGET } from '../lib/goals.js'

const param = () => { try { return new URLSearchParams(location.search).get('mock') || sessionStorage.getItem('hfit-mock') || '' } catch { return '' } }
const variant = param()
try { if (variant) sessionStorage.setItem('hfit-mock', variant) } catch { /* tryb prywatny */ }
// ?funkcje=gym – atrapa udaje serwer z włączoną integracją (me.funkcje.integracja)
let flags = ''
try { flags = new URLSearchParams(location.search).get('funkcje') || sessionStorage.getItem('hfit-funkcje') || ''; if (flags) sessionStorage.setItem('hfit-funkcje', flags) } catch { /* tryb prywatny */ }
const has = v => variant.split(',').includes(v)
const T0 = 1764662400000
const wait = ms => new Promise(r => setTimeout(r, ms))

const db = { diary: [], custom: [], recipes: [], targets: [], readings: [], settings: [] }
let tokens = [], pair = null, session = false
let assistant = { enabled: true, provider: 'anthropic', model: 'claude-opus-5-5', hasKey: true, dailyLimit: 50, usedToday: 3, status: 'gotowy', atrapa: true, effort: 'medium', dailyUsdLimit: 2, usage: { day: today(), requests: 3, refused: 0, input: 5400, output: 900, cacheWrite: 0, cacheRead: 0, usd: 0.12 }, estUsdPerRequest: 0.04 }
let passkeys = [{ id: 'k1', nazwa: 'iPhone', created: '2026-12-01T19:00:00Z', lastUsed: '2026-12-02T06:30:00Z' }]
try { session = localStorage.getItem('hfit-mock-sesja') === '1' } catch { /* brak */ }

function seed() {
  // ?mock=nowe – świeżo założone konto: bez celu, profilu i wpisów (ankieta na start)
  if (has('nowe')) return
  const t = today()
  let n = 0
  const add = (date, meal, name, qty, unit) => {
    const p = byName(name)
    db.diary.push({ id: 'e-seed' + String(++n).padStart(4, '0'), _ts: T0 + n, date, meal, ...entryFields(p, qty, unit) })
  }
  db.targets.push({ ...DEFAULT_TARGET, _ts: T0, kalkulator: { wersja: 2, plec: 'm', rokUrodzenia: 1994, wzrost: 180, waga: 84.5, praca: 'siedzaca', treningi: 4, cel: 'schudnac', tempo: 0.25 } })
  // profil z ankiety; cel liczono przy 84,5 kg, ostatni pomiar to 82,4 kg → ekran „Dziś” proponuje przeliczenie
  db.settings.push({ id: 'profil', _ts: T0, value: { plec: 'm', rokUrodzenia: 1994, wzrost: 180, waga: 84.5, praca: 'siedzaca', treningi: 4, cel: 'schudnac', tempo: 0.25, wagaDocelowa: 78, wagaObliczen: 84.5 } })
  db.settings.push({ id: 'ankieta', _ts: T0, value: { zakonczono: '2026-11-20T08:00:00Z' } })
  db.targets.push({ id: 'trening', rodzaj: 'trening', od: null, _ts: T0, kcal: 2600, bialko: 165, tluszcz: 75, wegle: 315, blonnik: 34, dniTygodnia: [1, 3, 5] })
  if (has('pusty')) return
  add(t, 'sniadanie', 'Płatki owsiane górskie', 60, 'g')
  add(t, 'sniadanie', 'Skyr naturalny', 1, 'kubek')
  add(t, 'sniadanie', 'Borówki amerykańskie', 1, 'garść')
  add(t, 'drugie_sniadanie', 'Banan', 1, 'sztuka')
  add(t, 'drugie_sniadanie', 'Kawa z mlekiem', 1, 'kubek')
  add(t, 'obiad', 'Pierś z kurczaka, pieczona', 180, 'g')
  add(t, 'obiad', 'Ryż biały, ugotowany', 200, 'g')
  add(t, 'obiad', 'Brokuł, gotowany', 1, 'porcja')
  add(t, 'obiad', 'Oliwa z oliwek', 1, 'łyżka')
  add(t, 'przekaska', 'Migdały', 1, 'garść')
  const days = [
    [['sniadanie', 'Jajko kurze całe', 3, 'sztuka (M)'], ['sniadanie', 'Chleb żytni razowy', 2, 'kromka'], ['sniadanie', 'Masło ekstra 82%', 2, 'porcja na kromkę'], ['obiad', 'Łosoś atlantycki, pieczony', 1, 'porcja'], ['obiad', 'Ziemniaki gotowane', 250, 'g'], ['podwieczorek', 'Jogurt naturalny 2%', 1, 'kubek'], ['kolacja', 'Twaróg półtłusty', 150, 'g'], ['kolacja', 'Pomidor', 1, 'sztuka'], ['kolacja', 'Chleb żytni razowy', 2, 'kromka'], ['przekaska', 'Czekolada gorzka 70%', 4, 'kostka']],
    [['sniadanie', 'Płatki owsiane górskie', 70, 'g'], ['sniadanie', 'Mleko 2%', 1, 'szklanka'], ['sniadanie', 'Banan', 1, 'sztuka'], ['obiad', 'Makaron pszenny, ugotowany', 250, 'g'], ['obiad', 'Pierś z kurczaka, pieczona', 150, 'g'], ['obiad', 'Oliwa z oliwek', 1, 'łyżka'], ['kolacja', 'Pizza margherita', 3, 'kawałek'], ['przekaska', 'Baton proteinowy', 1, 'sztuka']],
    [['sniadanie', 'Skyr naturalny', 2, 'kubek'], ['sniadanie', 'Orzechy włoskie', 1, 'garść'], ['obiad', 'Kotlet schabowy, panierowany', 1, 'sztuka'], ['obiad', 'Ziemniaki gotowane', 300, 'g'], ['kolacja', 'Tuńczyk w sosie własnym', 1, 'puszka (po odsączeniu)'], ['kolacja', 'Bułka pszenna (kajzerka)', 2, 'sztuka'], ['przekaska', 'Jabłko', 1, 'sztuka']]
  ]
  for (let k = 1; k <= 13; k++) {
    if (k === 5 || k === 11) continue // dni bez wpisów – w historii mają być widoczne luki
    for (const [meal, name, qty, unit] of days[k % 3]) add(addDays(t, -k), meal, name, k % 4 === 0 && unit === 'g' ? qty * 1.2 : qty, unit)
  }
  db.readings.push({ id: 'r-' + t + '-waga', _ts: T0, date: t, rodzaj: 'waga', wartosc: 82.4, at: T0, zrodlo: 'apple_health' })
  db.readings.push({ id: 'r-' + t + '-woda', _ts: T0, date: t, rodzaj: 'woda', wartosc: 750, at: null, zrodlo: 'reczny' })
  db.settings.push({ id: 'notatka-' + addDays(t, -1), _ts: T0, value: 'Trening nóg, po nim większy obiad. Wieczorem bez podjadania.' })
  db.readings.push({ id: 'r-' + t + '-energia_aktywna', _ts: T0, date: t, rodzaj: 'energia_aktywna', wartosc: 420, at: T0, zrodlo: 'apple_health' })
  for (let k = 1; k <= 13; k++) db.readings.push({ id: 'r-' + addDays(t, -k) + '-waga', _ts: T0, date: addDays(t, -k), rodzaj: 'waga', wartosc: Math.round((82.4 + k * 0.09 + (k % 3) * 0.15) * 10) / 10, at: T0, zrodlo: 'apple_health' })
  const p = n => { const x = byName(n); return { src: x.src, productId: x.id, name: x.nazwa, na100: x.na100 } }
  db.recipes.push({ id: 'p-seed0001', _ts: T0, nazwa: 'Owsianka z bananem i masłem orzechowym', porcje: 1, wagaGotowego: null, ulubiony: true, note: null, skladniki: [{ ...p('Płatki owsiane górskie'), grams: 60 }, { ...p('Mleko 2%'), grams: 200 }, { ...p('Banan'), grams: 120 }, { ...p('Masło orzechowe 100%'), grams: 15 }] })
  db.recipes.push({ id: 'p-seed0002', _ts: T0, nazwa: 'Kurczak z ryżem i brokułem', porcje: 3, wagaGotowego: 1150, ulubiony: false, note: 'Na trzy pudełka.', skladniki: [{ ...p('Pierś z kurczaka, surowa'), grams: 540 }, { ...p('Ryż biały, suchy'), grams: 200 }, { ...p('Brokuł, gotowany'), grams: 400 }, { ...p('Oliwa z oliwek'), grams: 20 }] })
  db.custom.push({ id: 'w-seed0001', _ts: T0, nazwa: 'Granola domowa', marka: null, ean: null, jednostka: 'g', ulubiony: true, na100: { kcal: 452, bialko: 11, tluszcz: 20, wegle: 54, blonnik: 7.5, cukry: 16, nasycone: 3.5, sol: 0.1 }, porcje: [{ nazwa: 'porcja', g: 40 }] })
  const fav = ['Skyr naturalny', 'Jajko kurze całe', 'Odżywka białkowa, wanilia'].map(byName)
  db.settings.push({ id: 'ulubione', _ts: T0, value: fav })
  tokens = [{ id: 't1', app: 'opengym', scopes: ['summary:read'], hint: '7Q2K', created: '2026-11-30T18:12:00Z', lastUsed: '2026-12-02T06:40:00Z' }]
}
seed()

function search(text) {
  const words = fold(text).split(/\s+/).filter(Boolean)
  return PRODUCTS.map(p => {
    const hay = fold(p.nazwa + ' ' + (p.marka || ''))
    if (!words.every(w => hay.includes(w))) return null
    return { p, score: (hay.startsWith(words[0]) ? 100 : 0) + p.popularnosc }
  }).filter(Boolean).sort((a, b) => b.score - a.score).map(x => x.p)
}

// „wpisz, co zjadłeś” – prosta lokalna atrapa zadania parse-meal (prawdziwe robi agent F)
function parseMeal(text) {
  const parts = text.split(/,|;|\n|\si\s/).map(s => s.trim()).filter(Boolean)
  return parts.map(part => {
    const m = part.match(/(\d+(?:[.,]\d+)?)\s*(g|gram\w*|ml|szt\w*|x)?\s*(.+)/i)
    let ilosc = 1, jednostka = 'porcja', nazwa = part.replace(/^(zjadłem|zjadłam|wypiłem|do tego)\s+/i, '')
    if (m) { ilosc = Number(m[1].replace(',', '.')); nazwa = m[3]; jednostka = /^g/i.test(m[2] || '') ? 'g' : /^ml/i.test(m[2] || '') ? 'ml' : 'szt' }
    const key = fold(nazwa).split(/\s+/).filter(w => w.length > 2).map(w => w.slice(0, 5))
    const kand = PRODUCTS.filter(p => key.length && key.some(k => fold(p.nazwa).includes(k))).slice(0, 4)
    const dop = kand[0] || null
    if (!dop && /snickers|baton czekoladowy/i.test(nazwa)) return { nazwa, nazwaProduktu: 'Baton czekoladowy z orzeszkami', ilosc: m ? ilosc : 1, jednostka: 'szt', portion: 'sztuka', grams: (m ? ilosc : 1) * 50, gramySkad: 'ai', zrodlo: 'internet', url: 'https://www.example.com/wartosci-odzywcze/baton', zrodloNazwa: 'example.com', pewnosc: 'srednia', dopasowanie: null, kandydaci: [], szacunek: true,
      na100: { kcal: 488, bialko: 8.6, tluszcz: 24, wegle: 59, blonnik: 1.2, cukry: 51, nasycone: 8.4, sol: 0.6 }, wartosci: { kcal: 244, bialko: 4.3, tluszcz: 12, wegle: 29.5, blonnik: 0.6, cukry: 25.5, nasycone: 4.2, sol: 0.3 } }
    if (!dop) return { nazwa, ilosc, jednostka, grams: jednostka === 'g' || jednostka === 'ml' ? ilosc : 100, gramySkad: 'ai', pewnosc: 'niska', dopasowanie: null, kandydaci: [], szacunek: true, wartosci: { kcal: 180, bialko: 6, tluszcz: 8, wegle: 20, blonnik: null, cukry: null, nasycone: null, sol: null } }
    const grams = jednostka === 'g' || jednostka === 'ml' ? ilosc : ilosc * ((dop.porcje[0] || {}).g || 100)
    return { nazwa, ilosc, jednostka, grams, dopasowanie: dop, kandydaci: kand, szacunek: false, wartosci: entryFields(dop, grams, dop.jednostka).wartosci }
  })
}

const ok = (data, status = 200) => ({ status, data })
const account = { name: 'alex', email: null }
let users = [{ id: 'u2', name: 'ola', email: 'ola@example.com', admin: false, owner: false, disabled: false, created: '2026-12-02T09:10:00Z', hasPassword: true, passkeys: 0, lastSeen: '2026-12-02T12:30:00Z' },
  { id: 'u3', name: 'marek', email: null, admin: false, owner: false, disabled: true, created: '2026-12-02T10:00:00Z', hasPassword: true, passkeys: 1, lastSeen: null }]
let invites = [{ code: '3f9a1c07b2de4410', note: 'Kasia', created: '2026-12-02T10:30:00Z', usedAt: null, usedByName: null }, { code: 'a81d55e0c7f3921b', note: null, created: '2026-12-02T09:00:00Z', usedAt: '2026-12-02T09:10:00Z', usedByName: 'ola' }]
let clients = [{ id: 'c1', name: 'Claude', created: '2026-12-02T11:05:00Z', lastUsed: '2026-12-02T13:40:00Z', scopes: ['diary:write', 'diary:read', 'products:read'] }]
const signIn = () => { session = true; try { localStorage.setItem('hfit-mock-sesja', '1') } catch { /* brak */ } }
export async function handle(method, fullPath, body) {
  if (has('wolno')) await wait(1400)
  else await wait(60)
  const [path, qs] = fullPath.split('?')
  const query = new URLSearchParams(qs || '')
  const route = method + ' ' + path
  if (route === 'GET /api/auth/config') return has('offline') ? { status: 0 } : has('jednokonto') ? { status: 404 } : ok({ rejestracja: has('zaproszenie') ? 'zaproszenia' : has('pierwsze') ? 'pierwsze-konto' : 'otwarta', resetMailem: !has('bezpoczty'), minDlugoscHasla: 12, passkey: true, dokumenty: has('dokumenty') ? { wersja: '2026-12' } : null })
  if (route === 'POST /api/register') {
    if (has('offline')) return { status: 0 }
    if (body.name === 'zajety') return { status: 409, data: { error: 'nazwa-zajeta', message: 'Inny profil loguje się już tą nazwą.' } }
    account.name = body.name; account.email = body.email || null; signIn()
    return ok({ ok: true })
  }
  if (route === 'POST /api/password-reset/request') return has('bezpoczty') ? { status: 503, data: { error: 'brak-poczty' } } : { status: 202 }
  if (route === 'POST /api/password-reset') { if (body.code === 'ZLY') return { status: 401, data: { error: 'kod', message: 'Ten kod jest błędny, już użyty albo wygasł.' } }; signIn(); return ok({ ok: true }) }
  if (route === 'POST /api/login') {
    if (has('offline')) return { status: 0 }
    if (!body || !body.password) return { status: 401 }
    if (body.password === 'blokada') return { status: 429, retryAfter: 900 }
    if (body.password === 'zle') return { status: 401 }
    session = true
    try { localStorage.setItem('hfit-mock-sesja', '1') } catch { /* brak */ }
    return ok({ ok: true })
  }
  if (has('offline')) return { status: 0 }
  if (!session) return { status: 401 }
  if (route === 'POST /api/logout') { session = false; try { localStorage.removeItem('hfit-mock-sesja') } catch { /* brak */ } return { status: 204 } }
  if (route === 'GET /api/me') return ok({ id: 'u1', name: account.name, email: account.email, admin: !has('zwykle'), owner: !has('zwykle'), hasPassword: true, passkeys: 1, sessions: 2, contract: '2.0.0', funkcje: { integracja: flags.split(',').includes('gym'), lacznik: flags.split(',').includes('mcp') } })
  if (route === 'GET /api/search') {
    if (has('blad')) return { status: 500, data: { error: 'blad' } }
    const q = query.get('q') || '', limit = Number(query.get('limit')) || 20
    const items = search(q).slice(0, limit)
    if (items.length || q.trim().length < 4) return ok({ items })
    // literówka: jak serwer (kontrakt 2.3.0) – szukamy jeszcze raz po najbliższym słowie i mówimy, po jakim
    const hit = PRODUCTS.find(p => pasujeLokalnie(p.nazwa, q))
    const word = hit && fold(hit.nazwa).split(/[^a-z0-9]+/).find(w => pasujeLokalnie(w, q.trim().split(/\s+/)[0]))
    return word ? ok({ items: search(word).slice(0, limit), poprawione: word }) : ok({ items })
  }
  if (path.startsWith('/api/barcode/')) {
    const p = PRODUCTS.find(x => x.ean === path.split('/').pop())
    return p ? ok(p) : { status: 404 }
  }
  if (route === 'GET /api/sources') return ok({ items: [
    { id: 'atrapa-zbudowana', nazwa: 'Baza próbna (atrapa)', rodzaj: 'zbudowane', wersja: '2026-12-02', zbudowano: '2026-12-02', priorytet: 50, dostepne: true, rekordow: PRODUCTS.length, licencja: { nazwa: 'dane zmyślone', url: null, atrybucja: null, uwagi: 'Tylko do pracy nad interfejsem.' } },
    { id: 'off', nazwa: 'Open Food Facts', rodzaj: 'zbudowane', wersja: null, zbudowano: null, priorytet: 40, dostepne: false, rekordow: null, licencja: { nazwa: 'ODbL 1.0', url: 'https://opendatacommons.org/licenses/odbl/1-0/', atrybucja: '© Open Food Facts contributors', uwagi: null } },
    { id: 'wlasne', nazwa: 'Twoje produkty', rodzaj: 'wewnetrzne', wersja: null, zbudowano: null, priorytet: 100, dostepne: true, rekordow: db.custom.length, licencja: null }
  ] })
  const coll = path.replace('/api/', '')
  if (db[coll]) {
    if (method === 'GET') {
      const since = Number(query.get('since')) || 0
      return ok({ items: db[coll].filter(r => r._ts > since), ts: Date.now() })
    }
    if (method === 'PUT') {
      let applied = 0, skipped = 0
      for (const r of (body && body.items) || []) {
        const i = db[coll].findIndex(x => x.id === r.id)
        if (i < 0) { db[coll].push(r); applied++ } else if (db[coll][i]._ts < r._ts) { db[coll][i] = r; applied++ } else skipped++
      }
      return ok({ applied, skipped, ts: Date.now() })
    }
  }
  if (route === 'GET /api/export') return ok({ schema: 'habcore-fit.export.v1', exportedAt: new Date().toISOString(), ...db })
  if (route === 'POST /api/integration/pair-code') {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    pair = { code: Array.from({ length: 8 }, (_, i) => abc[(Date.now() >> i * 3) * (i + 7) % abc.length]).join(''), expiresAt: Date.now() + 600000 }
    return ok(pair)
  }
  if (route === 'GET /api/integration/tokens') return ok({ items: tokens })
  if (method === 'DELETE' && path.startsWith('/api/integration/tokens/')) { tokens = tokens.filter(t => t.id !== path.split('/').pop()); return { status: 204 } }
  if (route === 'POST /api/account/email') { if (body.password === 'zle') return { status: 401 }; account.email = body.email || null; return ok({ email: account.email }) }
  if (route === 'POST /api/account/delete') { if (body.password === 'zle') return { status: 401 }; session = false; return { status: 204 } }
  if (route === 'GET /api/admin/users') return ok({ items: [{ id: 'u1', name: account.name, email: account.email, admin: true, owner: true, disabled: false, created: '2026-12-02T07:00:00Z', hasPassword: true, passkeys: 1, lastSeen: new Date().toISOString() }, ...users] })
  if (method === 'POST' && /^\/api\/admin\/users\/[^/]+\/password-reset$/.test(path)) { const u = users.find(x => x.id === path.split('/')[4]); return ok({ code: 'K7QM-2XHT-9RDA', expiresAt: Date.now() + 864e5, name: u ? u.name : '' }) }
  if (method === 'POST' && /^\/api\/admin\/users\/[^/]+\/disable$/.test(path)) { const u = users.find(x => x.id === path.split('/')[4]); if (u) u.disabled = !!body.disabled; return ok({ ok: true, disabled: !!body.disabled }) }
  if (method === 'DELETE' && path.startsWith('/api/admin/users/')) { users = users.filter(x => x.id !== path.split('/').pop()); return { status: 204 } }
  if (route === 'GET /api/admin/invites') return ok({ inviteOnly: has('zaproszenie'), items: invites })
  if (route === 'POST /api/admin/invites') { const code = Array.from({ length: 16 }, (_, i) => '0123456789abcdef'[(Date.now() >> i) * (i + 3) % 16]).join(''); invites = [{ code, note: body.note || null, created: new Date().toISOString(), usedAt: null, usedByName: null }, ...invites]; return ok({ code }) }
  if (method === 'DELETE' && path.startsWith('/api/admin/invites/')) { invites = invites.filter(i => i.code !== path.split('/').pop()); return { status: 204 } }
  // łącznik MCP (propozycja interfejsu dla agenta M)
  // łącznik MCP – kształty tras M (kontrakt 2.2.0)
  if (route === 'GET /api/connectors') return ok({ adres: location.origin + location.pathname.replace(/\/$/, '') + '/mcp', polaczenia: clients.map(c => ({ id: c.id, asystent: /chatgpt/i.test(c.name || '') ? 'chatgpt' : 'claude', klient: c.name, adresPowrotu: /chatgpt/i.test(c.name || '') ? 'https://chatgpt.com/connector_platform_oauth_redirect' : 'https://claude.ai/api/mcp/auth_callback', zapis: true, utworzono: c.created, ostatnio: c.lastUsed || null, wygasa: new Date(Date.now() + 90 * 864e5).toISOString() })), uzycie: null })
  if (route === 'DELETE /api/connectors') { clients = []; return { status: 204 } }
  if (method === 'DELETE' && path.startsWith('/api/connectors/')) { clients = clients.filter(c => c.id !== path.split('/').pop()); return { status: 204 } }
  if (method === 'GET' && path.startsWith('/api/oauth/requests/')) { const id = path.split('/').pop(); return id === 'wygasla' ? { status: 404 } : ok({ id, klient: id === 'chatgpt' ? 'ChatGPT' : id === 'obca' ? 'Nieznana' : 'Claude', asystent: id === 'chatgpt' ? 'chatgpt' : id === 'obca' ? 'other' : 'claude', adresPowrotu: id === 'chatgpt' ? 'https://chatgpt.com/connector_platform_oauth_redirect' : 'https://claude.ai/api/mcp/auth_callback', petlaZwrotna: false, zakresy: ['fit:read', 'fit:write', 'offline_access'], zapis: true, dni: 90, dniWybor: [30, 90, 365], wygasa: new Date(Date.now() + 600000).toISOString(), konto: account.name }) }
  if (method === 'POST' && path.startsWith('/api/oauth/requests/')) return ok({ redirect: null })
  if (route === 'GET /api/passkeys') return ok({ items: passkeys })
  if (method === 'DELETE' && path.startsWith('/api/passkeys/')) { passkeys = passkeys.filter(k => k.id !== path.split('/').pop()); return { status: 204 } }
  if (route === 'POST /api/password') return body && body.current === 'zle' ? { status: 401 } : { status: 204 }
  if (route === 'POST /api/logout-all') { session = false; try { localStorage.removeItem('hfit-mock-sesja') } catch { /* brak */ } return { status: 204 } }
  if (route === 'GET /api/assistant/config') return ok(assistant)
  if (route === 'PUT /api/assistant/config') {
    assistant = { ...assistant, ...(body || {}) }
    assistant.status = !assistant.enabled ? 'wylaczony' : assistant.usedToday >= assistant.dailyLimit ? 'limit' : 'gotowy'
    return ok(assistant)
  }
  if (route === 'POST /api/assistant/parse-meal') {
    await wait(900)
    if (!assistant.enabled) return { status: 503, data: { error: 'wylaczony' } }
    if (assistant.usedToday >= assistant.dailyLimit) return { status: 429, data: { error: 'limit-zapytan' } }
    assistant.usedToday++
    const items = parseMeal(body.text || '')
    return ok({ items, meal: body.meal, uwagi: items.some(i => i.szacunek) ? 'Dla części pozycji nie znalazłem produktu w bazie – sprawdź je przed dodaniem.' : null, atrapa: true, model: assistant.model })
  }
  return { status: 404 }
}
