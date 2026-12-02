// Agent M → zestaw H : łącznik MCP z zewnątrz – prawdziwy proces `node api/server.js`
// (MCP_ENABLED=1), bez zaglądania do kodu. Sprawdza: przepływ OAuth z PKCE, izolację dwóch kont, odwołanie dostępu,
// limity, oraz że ani logi serwera, ani plik bazy nie zawierają tokenów, kodów, zapytań ani nazw produktów.
// Samowystarczalny (własne uruchomienie – lib/serwer.mjs nie przekazuje jeszcze portu do env; H może przepiąć na uruchom()).
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = process.env.FIT_REPO || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const wolnyPort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)) }); s.on('error', rej) })
const pkce = () => { const v = crypto.randomBytes(32).toString('base64url'); return { v, c: crypto.createHash('sha256').update(v).digest('base64url') } }
const formularz = o => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() })
const POWROT = 'https://claude.ai/api/mcp/auth_callback'

let S
const sekrety = []         // wszystko, co nie może trafić do logów ani do pliku bazy
const ZAPYTANIE = 'Jogurt grecki'

before(async () => {
  const baza = fs.mkdtempSync(path.join(os.tmpdir(), 'hfit-m-h-'))
  const dane = path.join(baza, 'dane'), zrodla = path.join(baza, 'zrodla')
  fs.mkdirSync(dane, { recursive: true })
  const at = spawnSync(process.execPath, [path.join(REPO, 'api/scripts/atrapy.mjs'), zrodla], { encoding: 'utf8' })
  assert.equal(at.status, 0, at.stderr)
  const port = await wolnyPort()
  const url = `http://127.0.0.1:${port}`
  const env = { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), FIT_DATA_DIR: dane, FIT_SOURCES_DIR: zrodla,
    FIT_DIARY: path.join(dane, 'dziennik.sqlite'), FIT_ORIGINS: url, FIT_RP_ID: 'localhost', FIT_COOKIE_SECURE: '0', FIT_ACCESS_LOG: '1',
    FIRST_USER_WEB: '1', MCP_ENABLED: '1', FIT_PUBLIC_URL: url + '/', INTEGRATION_ENABLED: '0',
    MCP_WYSZUKIWANIA_DZIEN: '12', MCP_WYNIKI_MAX: '4', MCP_OAUTH_ANON_MIN: '500' }
  let log = ''
  const proc = spawn(process.execPath, [path.join(REPO, 'api/server.js')], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] })
  proc.stdout.on('data', d => { log += d }); proc.stderr.on('data', d => { log += d })
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url + '/health')).ok) break } catch { /* start */ } await new Promise(r => setTimeout(r, 100)) }
  const api = (p, o = {}) => fetch(url + p, { redirect: 'manual', ...o, headers: { 'Content-Type': 'application/json', ...(o.headers || {}) } })
  const konto = async nazwa => {
    const haslo = 'Hf-Test-' + crypto.randomBytes(9).toString('base64url')
    const r = await api('/api/register', { method: 'POST', body: JSON.stringify({ name: nazwa, password: haslo }) })
    assert.equal(r.status, 200, nazwa)
    sekrety.push(haslo)
    return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], haslo }
  }
  S = { url, api, proc, baza, dane, log: () => log, A: await konto('konto-a'), B: await konto('konto-b') }
})
after(async () => { S?.proc.kill('SIGTERM'); await new Promise(r => setTimeout(r, 300)); if (S) fs.rmSync(S.baza, { recursive: true, force: true }) })

async function polacz(cookie, { zapis = true } = {}) {
  const reg = await (await S.api('/api/oauth/register', { method: 'POST', body: JSON.stringify({ client_name: 'Claude', redirect_uris: [POWROT], grant_types: ['authorization_code', 'refresh_token'] }) })).json()
  const p = pkce()
  const u = new URL(S.url + '/api/oauth/authorize')
  u.search = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: POWROT, code_challenge: p.c, code_challenge_method: 'S256', scope: 'fit:read fit:write offline_access', state: 'st', resource: S.url + '/mcp' }).toString()
  const a = await fetch(u, { redirect: 'manual' })
  assert.equal(a.status, 302)
  const id = new URL(a.headers.get('location')).searchParams.get('r')
  const z = await (await S.api(`/api/oauth/requests/${id}/approve`, { method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify({ zapis }) })).json()
  const back = new URL(z.redirect)
  assert.equal(back.searchParams.get('iss'), S.url)
  assert.equal(back.searchParams.get('state'), 'st')
  const kod = back.searchParams.get('code')
  const tok = await (await fetch(S.url + '/api/oauth/token', formularz({ grant_type: 'authorization_code', code: kod, code_verifier: p.v, client_id: reg.client_id, redirect_uri: POWROT }))).json()
  assert.ok(tok.access_token?.startsWith('hfm_') && tok.refresh_token?.startsWith('hfr_'))
  sekrety.push(kod, tok.access_token, tok.refresh_token, p.v)
  return tok
}
async function narzedzie(token, name, args, id = 1) {
  const r = await fetch(S.url + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + token }, body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) })
  return { status: r.status, body: r.status === 200 ? await r.json() : null }
}
const wynik = r => JSON.parse(r.body.result.content[0].text)

test('bez tokenu / ze złym tokenem / z tokenem sesji → 401 z WWW-Authenticate i pustą treścią', async () => {
  for (const h of [{}, { Authorization: 'Bearer hfm_' + 'a'.repeat(43) }, { Authorization: 'Bearer hfs_' + 'b'.repeat(43) }, { Cookie: S.A.cookie }]) {
    const r = await fetch(S.url + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })
    assert.equal(r.status, 401, JSON.stringify(Object.keys(h)))
    assert.equal((await r.text()).length, 0)
    assert.match(r.headers.get('www-authenticate') || '', /resource_metadata="[^"]+\/\.well-known\/oauth-protected-resource\/mcp"/)
  }
})

test('dwa konta: każde widzi i zmienia wyłącznie swój dziennik', async () => {
  const tA = await polacz(S.A.cookie), tB = await polacz(S.B.cookie)
  const s = wynik(await narzedzie(tA.access_token, 'szukaj_produktu', { zapytanie: ZAPYTANIE }))
  assert.ok(s.wyniki.length >= 1 && s.wyniki.length <= 4)
  const dod = wynik(await narzedzie(tA.access_token, 'dodaj_wpisy', { data: '2026-12-01', posilek: 'sniadanie', pozycje: [{ ref: s.wyniki[0].ref, ilosc: 150, jednostka: 'g' }] }))
  assert.equal(dod.zapisano, 1)
  const dB = wynik(await narzedzie(tB.access_token, 'podsumowanie_dnia', { data: '2026-12-01' }))
  assert.equal(dB.wpisow, 0)
  for (const [n, a] of [['usun_wpis', { id: dod.pozycje[0].id }], ['dodaj_wpisy', { posilek: 'obiad', pozycje: [{ ref: s.wyniki[0].ref, ilosc: 1, jednostka: 'g' }] }]]) {
    const r = await narzedzie(tB.access_token, n, a)
    assert.equal(r.body.result.isError, true, n)
  }
  const dzA = await (await S.api('/api/diary?from=2026-12-01&to=2026-12-01', { headers: { Cookie: S.A.cookie } })).json()
  const dzB = await (await S.api('/api/diary?from=2026-12-01&to=2026-12-01', { headers: { Cookie: S.B.cookie } })).json()
  assert.equal(dzA.items.length, 1)
  assert.equal(dzB.items.length, 0)
})

test('odłączenie w aplikacji → natychmiast 401, refresh martwy', async () => {
  const t = await polacz(S.A.cookie)
  assert.equal((await narzedzie(t.access_token, 'podsumowanie_dnia', {})).status, 200)
  const lista = await (await S.api('/api/connectors', { headers: { Cookie: S.A.cookie } })).json()
  for (const p of lista.polaczenia) assert.equal((await S.api('/api/connectors/' + p.id, { method: 'DELETE', headers: { Cookie: S.A.cookie } })).status, 204)
  assert.equal((await narzedzie(t.access_token, 'podsumowanie_dnia', {})).status, 401)
  const r = await (await fetch(S.url + '/api/oauth/token', formularz({ grant_type: 'refresh_token', refresh_token: t.refresh_token }))).json()
  assert.equal(r.error, 'invalid_grant')
})

test('limit wyszukiwań z .env (MCP_WYSZUKIWANIA_DZIEN) i limit wyników (MCP_WYNIKI_MAX)', async () => {
  const t = await polacz(S.B.cookie)
  let ostatni
  for (let i = 0; i < 14; i++) ostatni = await narzedzie(t.access_token, 'szukaj_produktu', { zapytanie: ['ser', 'mleko', 'chleb'][i % 3], limit: 8 }, i)
  assert.equal(ostatni.body.result.isError, true)
  assert.match(ostatni.body.result.content[0].text, /limit/)
})

test('logi serwera i plik bazy: bez tokenów, kodów, haseł, zapytań i nazw produktów', async () => {
  await new Promise(r => setTimeout(r, 200))
  const log = S.log()
  assert.match(log, /POST \/mcp 200/, 'log dostępu działa (wzorzec trasy)')
  for (const s of sekrety) assert.ok(!log.includes(s), 'sekret w logu')
  for (const s of [ZAPYTANIE, 'Jogurt', 'hfm_', 'hfr_', 'code_verifier', 'konto-a']) assert.ok(!log.includes(s), `w logu: ${s}`)
  // SQLite (z WAL): tokeny tylko jako skróty
  const pliki = fs.readdirSync(S.dane).filter(f => f.startsWith('dziennik.sqlite')).map(f => fs.readFileSync(path.join(S.dane, f)))
  for (const s of sekrety.filter(x => /^hf[mr]_/.test(x))) for (const b of pliki) assert.equal(b.indexOf(s), -1, 'token w pliku bazy')
})
