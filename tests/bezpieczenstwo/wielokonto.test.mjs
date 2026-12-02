// aplikacja WIELOKONTOWA (rejestracja na stronie jak w Habcore Gym).
//  - rejestracja, logowanie, reset hasła, kody odzyskiwania, limity prób;
//  - PEŁNA izolacja danych między kontami: dziennik, własne produkty, przepisy, cele, odczyty, ustawienia,
//    konfiguracja i limity AI, eksport, tokeny – także przy kolizji identyfikatorów rekordów;
//  - źródło-adapter: DOMYŚLNIE widoczne dla wszystkich kont; z flagą manifestu
//    „tylko właściciel” – niewidoczne dla innego konta w wyszukiwarce, skanerze, karcie produktu i asystencie.
// Trasy i pola z kontraktu (lib/konta.mjs). Dopóki kontrakt nie ma rejestracji – cały plik pominięty.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { uruchom, klient, dzis } from '../lib/serwer.mjs'
import { wielokontowe, trasaKont, noweKonto, zalogujKonto, tresc } from '../lib/konta.mjs'
import { nowyZnacznik, wpis } from '../lib/znacznik.mjs'
import { atrapaAI } from '../lib/atrapa-ai.mjs'
import { trasy, podstaw } from '../lib/openapi.mjs'

const WL = wielokontowe()
const pomin = WL ? false : 'kontrakt nie ma jeszcze rejestracji (aplikacja wielokontowa – zmiana A)'
const Z = nowyZnacznik('W') // znacznik w nazwach źródła-adaptera (wspólne źródło – widoczne dla wszystkich przy widocznosc: all)
const ZA = nowyZnacznik('K') // znacznik w danych KONTA A (dziennik, produkty, przepisy, ustawienia)
const D = dzis()
// Widoczność źródła w manifeście (A, kontrakt 2.x): widocznosc: "owner" | "all" (domyślnie all).
let S, AI, A, B

before(async () => {
  if (!WL) return
  AI = await atrapaAI()
  S = await uruchom({
    znacznik: Z,
    przygotuj: async () => {},
    env: { ANTHROPIC_BASE_URL: AI.url, ANTHROPIC_API_KEY: 'sk-ant-test-klucz-atrapa-w-000000000000' },
  })
  // Źródło-adapter oznaczamy jako „tylko dla właściciela”.
  const fs = await import('node:fs')
  const man = path.join(S.dirs.zrodla, 'atrapa-adapter/manifest.json')
  const m = JSON.parse(fs.readFileSync(man, 'utf8')); m.widocznosc = 'owner'; fs.writeFileSync(man, JSON.stringify(m))
  await S.restart()
  A = await noweKonto(S.url, 'a'); B = await noweKonto(S.url, 'b')
})
after(async () => { await S?.stop(); await AI?.stop() })

test('rejestracja: nowe konto działa, ten sam login drugi raz → odmowa, słabe hasło → odmowa', { skip: pomin }, async () => {
  const rej = trasaKont('rejestracja')
  assert.equal((await A.k.req('GET', '/api/me')).status, 200)
  const dubel = await klient(S.url).req('POST', rej.sciezka, tresc(rej.op, { login: A.login, email: A.email, haslo: A.haslo }))
  assert.ok(dubel.status >= 400 && dubel.status < 500, 'drugie konto z tym samym loginem: ' + dubel.status)
  const slabe = await klient(S.url).req('POST', rej.sciezka, tresc(rej.op, { login: 'h-slabe-' + Date.now(), email: `s${Date.now()}@example.invalid`, haslo: 'krotkie1' }))
  assert.ok(slabe.status >= 400 && slabe.status < 500, 'hasło 8 znaków przyjęte: ' + slabe.status)
  // Odpowiedź nie zdradza, czy login istnieje, bardziej niż to konieczne (bez listy kont, bez danych innego konta).
  assert.ok(!dubel.tekst.includes(A.email))
})

test('rejestracja ma limit prób z adresu (masowe zakładanie kont)', { skip: pomin }, async () => {
  const rej = trasaKont('rejestracja')
  let n429 = 0
  for (let i = 0; i < 30; i++) { const r = await klient(S.url).req('POST', rej.sciezka, tresc(rej.op, { login: `h-masowe-${i}-${Date.now()}`, email: `m${i}${Date.now()}@example.invalid`, haslo: 'Hf-Masowe-haslo-' + i })); if (r.status === 429) { n429++; break } }
  assert.ok(n429 > 0, 'brak limitu rejestracji (30 kont z jednego adresu przeszło)')
})

test('logowanie: złe hasło do konta A nie blokuje konta B; 10 złych → blokada tylko konta A', { skip: pomin }, async () => {
  for (let i = 0; i < 10; i++) await klient(S.url).req('POST', '/api/login', tresc(trasy().find(t => t.klucz === 'POST /api/login').op, { login: A.login, email: A.email, haslo: 'zle-haslo-' + i + '-xxxxxx' }), { 'X-Real-IP': '10.8.0.' + i })
  const zA = await klient(S.url).req('POST', '/api/login', tresc(trasy().find(t => t.klucz === 'POST /api/login').op, { login: A.login, email: A.email, haslo: A.haslo }), { 'X-Real-IP': '10.8.1.1' })
  assert.notEqual(zA.status, 200, 'konto A nie zablokowane po 10 złych hasłach')
  await zalogujKonto(klient(S.url), B, { 'X-Real-IP': '10.8.2.1' }) // B działa
})

test('reset hasła kodem od administratora: zły kod → odmowa, kod jednorazowy, stare sesje B kończą się', { skip: pomin }, async t => {
  const W = klient(S.url); await W.zaloguj(S.haslo) // właściciel = administrator
  const lista = await W.req('GET', '/api/admin/users')
  const b = (lista.json?.items || []).find(u => u.name === B.login)
  if (!b) return t.skip('brak /api/admin/users albo konta B na liście: ' + lista.status)
  const zly = await klient(S.url).req('POST', '/api/password-reset', { identifier: B.login, code: 'ZLYKOD00', next: 'Hf-Nowe-haslo-123456' })
  assert.ok(zly.status >= 400, 'reset ze złym kodem przeszedł: ' + zly.status)
  const kod = await W.req('POST', `/api/admin/users/${encodeURIComponent(b.id)}/password-reset`)
  assert.equal(kod.status, 200, 'kod resetu od administratora: ' + kod.status)
  assert.equal((await B.k.req('GET', '/api/me')).status, 401, 'stara sesja B działa po wydaniu kodu resetu')
  const nowe = 'Hf-Po-resecie-' + Date.now()
  const ok = await klient(S.url).req('POST', '/api/password-reset', { identifier: B.login, code: kod.json.code, next: nowe })
  assert.ok(ok.status < 300, 'reset poprawnym kodem: ' + ok.status + ' ' + ok.tekst.slice(0, 120))
  const drugi = await klient(S.url).req('POST', '/api/password-reset', { identifier: B.login, code: kod.json.code, next: nowe + 'x' })
  assert.ok(drugi.status >= 400, 'kod resetu użyty drugi raz')
  // Zwykłe konto nie może wydać kodu resetu (tylko administrator).
  const a = await A.k.req('POST', `/api/admin/users/${encodeURIComponent(b.id)}/password-reset`)
  assert.ok(a.status === 403 || a.status === 401, 'zwykłe konto wydało kod resetu: ' + a.status)
  B.haslo = nowe; B.k = klient(S.url); await zalogujKonto(B.k, B)
})

test('reset hasła mailem bez SMTP → 503 brak-poczty (nie zdradza, czy konto istnieje)', { skip: pomin }, async () => {
  const r1 = await klient(S.url).req('POST', '/api/password-reset/request', { identifier: B.login })
  const r2 = await klient(S.url).req('POST', '/api/password-reset/request', { identifier: 'nie-ma-takiego-' + Date.now() })
  assert.equal(r1.status, r2.status, 'różna odpowiedź dla istniejącego i nieistniejącego konta')
})

// Dane konta A z znacznikiem we wszystkich kolekcjach.
const ID = 'kolizja-1' // ten sam identyfikator rekordu w obu kontach
const ZB = nowyZnacznik('B') // dane konta B
const kolekcje = {
  diary: (m = ZA) => wpis({ id: ID, date: D, name: `Wpis ${m}`, src: 'wlasne' }),
  custom: (m = ZA) => ({ id: ID, _ts: Date.now(), nazwa: `Produkt ${m}`, jednostka: 'g', na100: { kcal: 100, bialko: 10, tluszcz: 1, wegle: 5 } }),
  recipes: (m = ZA) => ({ id: ID, _ts: Date.now(), nazwa: `Przepis ${m}`, skladniki: [], porcje: 1 }),
  targets: (m = ZA) => ({ id: 'domyslny', _ts: Date.now(), rodzaj: 'domyslny', od: null, kcal: m === ZA ? 1777 : 2000, bialko: m === ZA ? 177 : 100 }),
  readings: (m = ZA) => ({ id: 'ah-' + ID, _ts: Date.now(), date: D, typ: 'waga', wartosc: m === ZA ? 77.7 : 90, zrodlo: 'reczne' }),
  settings: (m = ZA) => ({ id: 'h-test', _ts: Date.now(), wartosc: `Ustawienie ${m}` }),
}

test('izolacja: dane A (wszystkie kolekcje) niewidoczne dla B; B nie nadpisze rekordu A tym samym id', { skip: pomin }, async () => {
  const zapis = []
  for (const [k, f] of Object.entries(kolekcje)) { const r = await A.k.req('PUT', '/api/' + k, { items: [f()] }); zapis.push(`${k}:${r.status}`) }
  // B: odczyt wszystkich kolekcji, eksport, wyszukiwanie po znaczniku, odczyt rekordu po id.
  const zle = []
  for (const k of Object.keys(kolekcje)) {
    const r = await B.k.req('GET', '/api/' + k)
    if (r.tekst.includes(ZA) || /1777|77\.7/.test(r.tekst)) zle.push(`GET /api/${k} konta B zawiera dane A`)
    // Kolizja id: B zapisuje WŁASNY rekord (znacznik ZB) o tym samym id i nowszym _ts – A musi zachować swój.
    await B.k.req('PUT', '/api/' + k, { items: [{ ...kolekcje[k](ZB), _ts: Date.now() + 60e3 }] })
    const a = await A.k.req('GET', '/api/' + k)
    if (['diary', 'custom', 'recipes', 'settings'].includes(k) && !a.tekst.includes(ZA)) zle.push(`/api/${k}: zapis B o tym samym id nadpisał rekord A`)
    if (a.tekst.includes(ZB)) zle.push(`/api/${k}: rekord B widoczny u A`)
  }
  const exp = await B.k.req('GET', '/api/export')
  if (exp.tekst.includes(ZA)) zle.push('eksport B zawiera dane A')
  const exA = await A.k.req('GET', '/api/export')
  if (exA.tekst.includes(ZB)) zle.push('eksport A zawiera dane B')
  if (!exA.tekst.includes(ZA)) zle.push('eksport A nie zawiera danych A (zapis: ' + zapis.join(', ') + ')')
  const s = await B.k.req('GET', '/api/search?q=' + encodeURIComponent('Produkt ' + ZA))
  if (s.tekst.includes(ZA)) zle.push('własny produkt A w wyszukiwarce B')
  const prod = await B.k.req('GET', '/api/product/wlasne/' + ID)
  if (prod.tekst.includes(ZA)) zle.push('własny produkt A po id u B')
  assert.deepEqual(zle, [])
})

test('izolacja: konfiguracja i limit AI per konto (zużycie A nie zmienia licznika B)', { skip: pomin }, async t => {
  const pA = await A.k.req('PUT', '/api/assistant/config', { enabled: true, dailyLimit: 3 })
  if (pA.status === 404 || pA.status === 501) return t.skip('asystent niedostępny')
  const przed = (await B.k.req('GET', '/api/assistant/config')).json
  for (let i = 0; i < 2; i++) await A.k.req('POST', '/api/assistant/parse-meal', { text: 'zjadłem 100 g kurczaka', date: D, meal: 'obiad' })
  const po = (await B.k.req('GET', '/api/assistant/config')).json
  assert.equal(po?.usedToday, przed?.usedToday, 'zużycie AI konta A doliczone do B')
  assert.notEqual(po?.dailyLimit, 3, 'limit ustawiony przez A zmienił konfigurację B')
})

test('izolacja: tokeny/sesje – sesja A nie działa jako B; wylogowanie wszędzie A nie wylogowuje B', { skip: pomin }, async () => {
  const meA = (await A.k.req('GET', '/api/me')).tekst, meB = (await B.k.req('GET', '/api/me')).tekst
  assert.notEqual(meA, meB)
  assert.ok(!meB.includes(A.login) && !meB.includes(A.email))
  // (konto A jest już zablokowane testem limitu prób – używamy istniejącej sesji A)
  await A.k.req('POST', '/api/logout-all')
  assert.equal((await A.k.req('GET', '/api/me')).status, 401, '„wyloguj wszędzie” nie zakończyło sesji A')
  assert.equal((await B.k.req('GET', '/api/me')).status, 200, '„wyloguj wszędzie” A wylogowało B')
})

test('źródło z flagą „tylko właściciel”: niewidoczne dla zwykłego konta w wyszukiwarce, skanerze, karcie produktu i asystencie', { skip: pomin }, async t => {
  // Właściciel = konto założone skryptem (S.login). On widzi źródło, zwykłe konto B – nie.
  const W = klient(S.url); await W.zaloguj(S.haslo)
  assert.ok((await W.req('GET', '/api/search?q=' + encodeURIComponent('kurczak grillowana'))).tekst.includes(Z), 'właściciel nie widzi własnego źródła (widocznosc: owner)')
  const s = await B.k.req('GET', '/api/search?q=' + encodeURIComponent('kurczak grillowana'))
  assert.ok(!s.tekst.includes(Z) && !/atrapa-adapter/.test(s.tekst), 'źródło właściciela w wyszukiwarce zwykłego konta')
  const kod = await B.k.req('GET', '/api/barcode/5900000000185')
  assert.ok(!kod.tekst.includes(Z) && !/atrapa-adapter/.test(kod.tekst), 'źródło właściciela w skanerze zwykłego konta')
  const karta = await B.k.req('GET', '/api/product/atrapa-adapter/5')
  assert.ok(karta.status === 404 || karta.status === 403, 'karta produktu źródła właściciela dla zwykłego konta: ' + karta.status)
  const zr = await B.k.req('GET', '/api/sources')
  assert.ok(!/atrapa-adapter/.test(zr.tekst), 'źródło właściciela na liście źródeł zwykłego konta')
  const przed = AI.zadania.length
  const ai = await B.k.req('POST', '/api/assistant/parse-meal', { text: 'zjadłem 100 g kurczaka grillowanego', date: D, meal: 'obiad' })
  if (ai.status === 404 || ai.status === 501) return t.skip('asystent niedostępny')
  assert.ok(!ai.tekst.includes(Z), 'źródło właściciela w odpowiedzi asystenta dla zwykłego konta')
  for (const z of AI.zadania.slice(przed)) assert.ok(!z.cialo.includes(Z), 'źródło właściciela w ładunku AI zwykłego konta')
  // Wpis do dziennika B z ręcznie podanym src=atrapa-adapter nie może „wyciągnąć” rekordu źródła.
  await B.k.req('PUT', '/api/diary', { items: [{ ...wpis({ id: 'h-wyciagniecie', date: D, name: 'x', src: 'atrapa-adapter', productId: '5' }) }] })
  assert.ok(!(await B.k.req('GET', '/api/diary')).tekst.includes(Z))
})

test('każda trasa z danymi: identyfikator konta z żądania (np. ?user=, nagłówek) jest ignorowany', { skip: pomin }, async () => {
  const zle = []
  for (const t of trasy().filter(t => t.metoda === 'GET' && !/\{/.test(t.sciezka) && !/integration|health|login/.test(t.sciezka))) {
    const r = await B.k.req('GET', podstaw(t.sciezka) + (t.sciezka.includes('search') ? '?q=' + ZA + '&' : '?') + `user=${A.login}&userId=1&konto=1&uid=1`, undefined, { 'X-User': A.login, 'X-User-Id': '1' })
    if (r.tekst.includes(ZA)) zle.push(t.klucz)
  }
  assert.deepEqual(zle, [])
})

test('źródło-adapter bez flagi: widoczne dla każdego konta', { skip: pomin }, async () => {
  const S2 = await uruchom({ znacznik: Z })
  try {
    const X = await noweKonto(S2.url, 'x')
    const s = await X.k.req('GET', '/api/search?q=' + encodeURIComponent('kurczak grillowana'))
    assert.ok(s.tekst.includes(Z), 'źródło-adapter niewidoczne dla zwykłego konta mimo braku flagi')
  } finally { await S2.stop() }
})
