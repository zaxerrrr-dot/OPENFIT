// Plan 10.6 – logowanie jednego użytkownika: limit prób i blokada, brak drugiego konta, ciasteczko sesji,
// wylogowanie (także „wszędzie”), CORS tylko na trasach integracji.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { uruchom, klient, zalozKonto, losoweHaslo } from '../lib/serwer.mjs'
import { K, PUBLICZNE } from '../lib/konfig.mjs'
import { trasy, podstaw } from '../lib/openapi.mjs'
import { wielokontowe } from '../lib/konta.mjs'

let S
before(async () => { S = await uruchom() })
after(async () => { await S?.stop() })

test('ciasteczko sesji: HttpOnly, SameSite=Strict, Path=/; logowanie nie zdradza istnienia konta', async () => {
  const k = klient(S.url)
  const r = await k.zaloguj(S.haslo)
  const c = r.setCookie.find(c => c.startsWith('hf_sess='))
  assert.ok(c, 'brak ciasteczka hf_sess')
  assert.match(c, /HttpOnly/i)
  assert.match(c, /SameSite=Strict/i)
  assert.match(c, /Path=\//i)
  assert.ok((await k.req('GET', '/api/me')).status === 200)
  const zle = await klient(S.url).req('POST', '/api/login', { identifier: S.login, password: 'zle-haslo-123456' })
  assert.equal(zle.status, 401)
  assert.equal(zle.tekst, '')
})

test('logowanie natywne zwraca token hfs_ i działa jako Bearer', async () => {
  const r = await klient(S.url).req('POST', '/api/login', { identifier: S.login, password: S.haslo, klient: 'natywny' })
  assert.equal(r.status, 200)
  assert.match(r.json?.token || '', /^hfs_[A-Za-z0-9_-]{32,}$/)
  const me = await fetch(S.url + '/api/me', { headers: { Authorization: 'Bearer ' + r.json.token } })
  assert.equal(me.status, 200)
})

test('wyloguj i „wyloguj wszędzie” unieważniają sesje', async () => {
  const a = klient(S.url), b = klient(S.url)
  await a.zaloguj(S.haslo); await b.zaloguj(S.haslo)
  const stara = [...a.jar]
  assert.equal((await a.req('POST', '/api/logout')).status < 300, true)
  // Stare ciasteczko po wylogowaniu nie działa (nie tylko skasowane w przeglądarce).
  const ponownie = klient(S.url); for (const [n, v] of stara) ponownie.jar.set(n, v)
  assert.equal((await ponownie.req('GET', '/api/me')).status, 401)
  const c = klient(S.url); await c.zaloguj(S.haslo)
  assert.equal((await b.req('POST', '/api/logout-all')).status < 300, true)
  assert.equal((await c.req('GET', '/api/me')).status, 401, '„wyloguj wszędzie” nie unieważniło innej sesji')
})

test('zmiana hasła: minimum 12 znaków', async () => {
  const k = klient(S.url); await k.zaloguj(S.haslo)
  const r = await k.req('POST', '/api/password', { current: S.haslo, next: 'krotkie1' })
  assert.ok(r.status >= 400 && r.status < 500, 'hasło 8 znaków przyjęte: ' + r.status)
})

test('drugie konto niemożliwe: skrypt odmawia albo zastępuje (nigdy dwa działające hasła)', async t => {
  if (!S.env) return t.skip('usługa zewnętrzna (FIT_URL)')
  if (wielokontowe()) return t.skip('kontrakt wielokontowy – izolacja w wielokonto.test.mjs')
  const drugie = losoweHaslo()
  let odmowa = false
  try { zalozKonto(S.env, drugie) } catch { odmowa = true }
  const stare = await klient(S.url).req('POST', '/api/login', { identifier: S.login, password: S.haslo })
  const nowe = await klient(S.url).req('POST', '/api/login', { identifier: S.login, password: drugie })
  assert.ok(!(stare.status === 200 && nowe.status === 200), 'działają DWA hasła – drugi użytkownik/drugie poświadczenie')
  if (!odmowa && nowe.status === 200) S.haslo = drugie // skrypt zastąpił hasło – dalej używamy nowego
})

test('CORS: tylko trasy integracji (echo dowolnego originu, bez credentials; przy wyłączonej integracji – nigdzie)', async () => {
  const zle = []
  const integracja = ['/api/v1/integration/summary', '/api/v1/integration/pair/redeem']
  for (const p of K.gymTesty ? integracja : []) {
    const ok = await fetch(S.url + p, { method: 'OPTIONS', headers: { Origin: K.corsOrigin, 'Access-Control-Request-Method': p.endsWith('summary') ? 'GET' : 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' } })
    if (ok.headers.get('access-control-allow-origin') !== K.corsOrigin) zle.push(`${p}: brak ACAO dla ${K.corsOrigin}`)
    if (!/origin/i.test(ok.headers.get('vary') || '')) zle.push(`${p}: brak Vary: Origin`)
    // Instancje openGym stoją na dowolnych domenach: echo originu, ale nigdy credentials i nigdy `*`.
    for (const inny of ['https://gym.example.org', 'http://gym.example.com']) {
      const r = await fetch(S.url + p, { method: 'OPTIONS', headers: { Origin: inny, 'Access-Control-Request-Method': 'GET' } })
      const a = r.headers.get('access-control-allow-origin')
      if (a !== inny) zle.push(`${p}: ACAO=${a} dla originu ${inny}`)
      if (r.headers.get('access-control-allow-credentials')) zle.push(`${p}: credentials dla ${inny}`)
    }
  }
  for (const t of trasy().filter(t => !K.gymTesty || !t.sciezka.startsWith('/api/v1/integration'))) {
    const r = await fetch(S.url + podstaw(t.sciezka), { method: t.metoda === 'GET' ? 'GET' : 'OPTIONS', headers: { Origin: K.corsOrigin, 'Access-Control-Request-Method': t.metoda } })
    const a = r.headers.get('access-control-allow-origin')
    // Wyjątek 2.2.0: publiczne dokumenty odkrywania OAuth łącznika (bez danych, bez poświadczeń) – ACAO: * jak w RFC 8414/9728.
    if (a === '*' && t.metoda === 'GET' && t.sciezka.startsWith('/.well-known/')) continue
    if (a) zle.push(`${t.klucz}: ACAO=${a} poza integracją`)
  }
  assert.deepEqual(zle, [])
})

// Na końcu: blokada konta (psuje logowanie hasłem na 15 min w tej instancji).
test('10 złych haseł → blokada; poprawne hasło w czasie blokady → odmowa (429), Retry-After', async () => {
  let ostatni = null
  for (let i = 0; i < 10; i++) ostatni = await klient(S.url).req('POST', '/api/login', { identifier: S.login, password: 'zle-haslo-' + i + '-xxxxxx' }, { 'X-Forwarded-For': '10.9.9.' + i })
  assert.ok([401, 429].includes(ostatni.status))
  const r = await klient(S.url).req('POST', '/api/login', { identifier: S.login, password: S.haslo })
  assert.notEqual(r.status, 200, 'poprawne hasło przeszło mimo 10 złych prób')
  assert.equal(r.status, 429)
  assert.ok(Number(r.naglowki.get('retry-after')) > 0, 'brak Retry-After')
  // Nagłówek X-Forwarded-For nie może obchodzić limitu (usługa za openfit-web/nginx – zaufany tylko ten proxy).
})

test('limit z adresu: 70 prób w minutę (limit 60/min jak Gym) → 429 (nie da się obejść X-Forwarded-For)', async () => {
  let n429 = 0
  for (let i = 0; i < 70; i++) { const r = await klient(S.url).req('POST', '/api/login', { identifier: S.login, password: 'x' + i }, { 'X-Forwarded-For': `10.0.${i}.1` }); if (r.status === 429) n429++ }
  assert.ok(n429 > 0, 'brak limitu prób z adresu')
})
