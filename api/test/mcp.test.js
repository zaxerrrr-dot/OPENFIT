// Agent M: łącznik MCP – przepływ OAuth (PKCE, DCR, CIMD) z klientem z oficjalnego SDK, narzędzia, izolacja kont,
// limity (anty-wyciąganie bazy), odwołanie dostępu. Wszystko lokalnie na 127.0.0.1, dane w katalogu tymczasowym.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startMcpApp, memoryProvider, connect, consent, parse, PASSWORD } from './mcp-helpers.js';
import { startApp } from './helpers.js';

const pkce = () => { const v = crypto.randomBytes(32).toString('base64url'); return { v, c: crypto.createHash('sha256').update(v).digest('base64url') }; };
const form = o => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
const rpcBody = (method, params = {}, id = 1) => JSON.stringify({ jsonrpc: '2.0', id, method, params });
const D = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(new Date());

/** Ręczny przepływ (bez SDK): rejestracja → authorize → zgoda → token. */
async function manualConnect(t, cookie, { scope = 'fit:read fit:write offline_access', zapis = true, redirect = 'https://claude.ai/api/mcp/auth_callback' } = {}) {
  const reg = await (await t.api('/api/oauth/register', { method: 'POST', body: JSON.stringify({ client_name: 'Claude', redirect_uris: [redirect], grant_types: ['authorization_code', 'refresh_token'] }) })).json();
  const { v, c } = pkce();
  const u = new URL(t.base + '/api/oauth/authorize');
  u.search = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirect, code_challenge: c, code_challenge_method: 'S256', scope, state: 's1', resource: t.mcpUrl }).toString();
  const code = await consent(t, cookie, u.toString(), { zapis });
  const tok = await (await fetch(t.base + '/api/oauth/token', form({ grant_type: 'authorization_code', code, code_verifier: v, client_id: reg.client_id, redirect_uri: redirect, resource: t.mcpUrl }))).json();
  return { reg, tok, v, c, redirect };
}
const mcpCall = (t, token, method, params, extra = {}) => fetch(t.mcpUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...extra }, body: rpcBody(method, params) });
const tool = async (t, token, name, args) => { const r = await mcpCall(t, token, 'tools/call', { name, arguments: args }); assert.equal(r.status, 200); return (await r.json()).result; };

describe('łącznik wyłączony (domyślnie)', () => {
  test('bez MCP_ENABLED żadnej trasy MCP/OAuth – /mcp i metadane jak nieznana ścieżka (401 bez treści)', async () => {
    const t = await startApp({ mcp: false });
    try {
      for (const p of ['/mcp', '/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource/mcp', '/api/oauth/register', '/api/connectors']) {
        const r = await t.api(p, { method: p === '/mcp' || p.endsWith('register') ? 'POST' : 'GET', body: p === '/mcp' ? rpcBody('initialize') : undefined });
        assert.equal(r.status, 401, p);
        assert.equal(r.headers.get('www-authenticate'), null);
      }
    } finally { await t.stop(); }
  });
});

describe('łącznik MCP', () => {
  let t, owner, other;
  before(async () => {
    t = await startMcpApp({ limits: { WYSZUKIWANIA_MIN: 1000, WYWOLANIA_MIN: 1000, OAUTH_ANON_MIN: 1000 } });
    owner = await t.login();
    other = await t.register('drugie-konto');
  });
  after(async () => { await t?.stop(); });

  test('odkrywanie: 401 z WWW-Authenticate (resource_metadata, scope), dokument zasobu i metadane serwera', async () => {
    const r = await mcpCall(t, null, 'initialize', {});
    assert.equal(r.status, 401);
    const h = r.headers.get('www-authenticate');
    assert.match(h, /^Bearer /);
    assert.match(h, new RegExp(`resource_metadata="${t.base}/.well-known/oauth-protected-resource/mcp"`));
    assert.match(h, /scope="fit:read fit:write"/);
    const prm = await (await t.api('/.well-known/oauth-protected-resource/mcp')).json();
    assert.equal(prm.resource, t.mcpUrl);
    assert.deepEqual(prm.authorization_servers, [t.base]);
    for (const p of ['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration']) {
      const m = await (await t.api(p)).json();
      assert.equal(m.issuer, t.base);
      assert.deepEqual(m.code_challenge_methods_supported, ['S256']);
      assert.ok(m.token_endpoint_auth_methods_supported.includes('none'));
      assert.equal(m.client_id_metadata_document_supported, true);
      assert.equal(m.authorization_response_iss_parameter_supported, true);
      assert.ok(m.scopes_supported.includes('offline_access'));
      assert.ok(m.registration_endpoint.endsWith('/api/oauth/register'));
    }
    // zły token → 401 z error="invalid_token"
    const bad = await mcpCall(t, 'hfm_' + 'x'.repeat(43), 'initialize', {});
    assert.equal(bad.status, 401);
    assert.match(bad.headers.get('www-authenticate'), /error="invalid_token"/);
  });

  test('pełny przepływ z klientem SDK (DCR + PKCE S256 + offline_access): narzędzia, wyszukiwanie, wpis, podsumowanie', async () => {
    const { client, provider } = await connect(t, owner);
    assert.ok(provider.st.tokens.refresh_token?.startsWith('hfr_'), 'token odświeżania');
    assert.ok(provider.st.tokens.access_token.startsWith('hfm_'));
    assert.ok(client.getInstructions().includes('OpenFIT'));
    const names = (await client.listTools()).tools.map(x => x.name).sort();
    assert.deepEqual(names, ['dodaj_wlasny_produkt', 'dodaj_wpisy', 'moje_produkty', 'moje_przepisy', 'podsumowanie_dnia', 'popraw_wpis', 'szczegoly_produktu', 'szukaj_produktu', 'usun_wpis']);

    const s = parse(await client.callTool({ name: 'szukaj_produktu', arguments: { zapytanie: 'piers z kurczaka' } }));
    assert.ok(s.wyniki.length >= 1 && s.wyniki.length <= 5);
    const kurczak = s.wyniki.find(w => /Pierś z kurczaka surowa/.test(w.nazwa));
    assert.ok(kurczak, JSON.stringify(s));
    // lista dozwolonych pól: bez id/EAN/popularności źródła
    for (const w of s.wyniki) {
      assert.deepEqual(Object.keys(w).filter(k => !['ref', 'nazwa', 'marka', 'baza', 'jednostka', 'na100', 'porcje'].includes(k)), []);
      assert.match(w.ref, /^p[A-Za-z0-9_-]{8}$/);
    }
    const z = parse(await client.callTool({ name: 'szukaj_produktu', arguments: { zapytanie: 'ziemniaki gotowane' } }));
    const ziemniaki = z.wyniki.find(w => /Ziemniaki/.test(w.nazwa));

    const add = parse(await client.callTool({ name: 'dodaj_wpisy', arguments: { posilek: 'obiad', pozycje: [
      { ref: kurczak.ref, ilosc: 100, jednostka: 'g' }, { ref: ziemniaki.ref, ilosc: 20, jednostka: 'g' }] } }));
    assert.equal(add.zapisano, 2);
    assert.equal(add.data, D);
    // FIT liczy: 98 kcal/100 g × 100 g + 77 × 0,2 = 98 + 15
    assert.equal(add.pozycje[0].kcal, 98);
    assert.equal(add.pozycje[1].kcal, 15);
    assert.equal(add.suma.kcal, 113);
    assert.equal(add.dzien.suma.kcal, 113);

    // wpisy są w dzienniku tego konta (synchronizacja aplikacji)
    const diary = await (await t.api(`/api/diary?from=${D}&to=${D}`, { headers: { Cookie: owner } })).json();
    assert.equal(diary.items.length, 2);
    assert.equal(diary.items[0].meal, 'obiad');
    assert.equal(diary.items[0].wartosci.kcal, 98);

    const day = parse(await client.callTool({ name: 'podsumowanie_dnia', arguments: {} }));
    assert.equal(day.suma.kcal, 113);
    assert.equal(day.posilki.obiad.length, 2);
    await client.close();
  });

  test('porcje, podgląd, poprawa i usunięcie wpisu; szczegóły produktu', async () => {
    const { tok } = await manualConnect(t, owner);
    const a = tok.access_token;
    const s = await tool(t, a, 'szukaj_produktu', { zapytanie: 'chleb zytni' });
    const chleb = parse(s).wyniki[0];
    assert.deepEqual(chleb.porcje, [{ nazwa: 'kromka', g: 35 }]);
    const det = parse(await tool(t, a, 'szczegoly_produktu', { ref: chleb.ref }));
    assert.equal(det.na100.blonnik, 8);
    const prev = parse(await tool(t, a, 'dodaj_wpisy', { data: '2026-11-30', posilek: 'sniadanie', tylko_podglad: true, pozycje: [{ ref: chleb.ref, ilosc: 2, jednostka: 'porcja', porcja: 'kromka' }] }));
    assert.equal(prev.zapisano, 0);
    assert.equal(prev.pozycje[0].gramy, 70);
    assert.equal(prev.pozycje[0].kcal, 154);
    const empty = await (await t.api('/api/diary?from=2026-11-30&to=2026-11-30', { headers: { Cookie: owner } })).json();
    assert.equal(empty.items.length, 0, 'podgląd nic nie zapisuje');
    const add = parse(await tool(t, a, 'dodaj_wpisy', { data: '2026-11-30', posilek: 'sniadanie', pozycje: [{ ref: chleb.ref, ilosc: 2, jednostka: 'porcja', porcja: 'kromka' }] }));
    const id = add.pozycje[0].id;
    const fix = parse(await tool(t, a, 'popraw_wpis', { id, ilosc: 3 }));
    assert.equal(fix.poprawiono.gramy, 105);
    assert.equal(fix.poprawiono.kcal, 231);
    // nieznana porcja → błąd dla modelu z listą porcji
    const err = await tool(t, a, 'dodaj_wpisy', { posilek: 'sniadanie', pozycje: [{ ref: chleb.ref, ilosc: 1, jednostka: 'porcja', porcja: 'talerz' }] });
    assert.equal(err.isError, true);
    assert.match(err.content[0].text, /kromka \(35 g\)/);
    const del = parse(await tool(t, a, 'usun_wpis', { id }));
    assert.equal(del.usunieto.id, id);
    assert.equal(del.dzien.suma.kcal, 0);
  });

  test('własny produkt i przepis konta są dostępne przez łącznik', async () => {
    const { tok } = await manualConnect(t, owner);
    const a = tok.access_token;
    const own = parse(await tool(t, a, 'dodaj_wlasny_produkt', { nazwa: 'Owsianka babci', na100: { kcal: 150, bialko: 5, tluszcz: 4, wegle: 22 }, porcje: [{ nazwa: 'miska', g: 300 }] }));
    assert.equal(own.produkt.baza, 'moje produkty');
    const mine = parse(await tool(t, a, 'moje_produkty', { szukaj: 'owsianka' }));
    assert.equal(mine.produkty.length, 1);
    // przepis zapisany w aplikacji
    await t.api('/api/recipes', { method: 'PUT', headers: { Cookie: owner }, body: JSON.stringify({ items: [{ id: 'r1', _ts: 1, nazwa: 'Leczo', porcje: 2, skladniki: [{ name: 'a', grams: 400, na100: { kcal: 50, bialko: 2, tluszcz: 1, wegle: 8 } }] }] }) });
    const rec = parse(await tool(t, a, 'moje_przepisy', {}));
    assert.equal(rec.przepisy[0].naPorcje.kcal, 100);
    const add = parse(await tool(t, a, 'dodaj_wpisy', { data: '2026-11-29', posilek: 'kolacja', pozycje: [{ ref: rec.przepisy[0].ref, ilosc: 1, jednostka: 'porcja' }, { ref: own.produkt.ref, ilosc: 1, jednostka: 'porcja', porcja: 'miska' }] }));
    assert.equal(add.suma.kcal, 100 + 450);
    // wartości złe → odmowa
    const bad = await tool(t, a, 'dodaj_wlasny_produkt', { nazwa: 'X', na100: { kcal: 2000, bialko: 5, tluszcz: 4, wegle: 22 } });
    assert.equal(bad.isError, true);
  });

  test('izolacja kont: drugie konto nie widzi wpisów, refów ani id wpisów pierwszego', async () => {
    const A = (await manualConnect(t, owner)).tok.access_token;
    const B = (await manualConnect(t, other.cookie)).tok.access_token;
    const s = parse(await tool(t, A, 'szukaj_produktu', { zapytanie: 'banan' }));
    const add = parse(await tool(t, A, 'dodaj_wpisy', { data: '2026-11-28', posilek: 'przekaska', pozycje: [{ ref: s.wyniki[0].ref, ilosc: 120, jednostka: 'g' }] }));
    const idA = add.pozycje[0].id;
    const dayB = parse(await tool(t, B, 'podsumowanie_dnia', { data: '2026-11-28' }));
    assert.equal(dayB.wpisow, 0);
    assert.equal(dayB.suma.kcal, 0);
    const useRef = await tool(t, B, 'dodaj_wpisy', { data: '2026-11-28', posilek: 'obiad', pozycje: [{ ref: s.wyniki[0].ref, ilosc: 100, jednostka: 'g' }] });
    assert.equal(useRef.isError, true, 'ref innego konta nie działa');
    for (const [n, args] of [['popraw_wpis', { id: idA, ilosc: 1 }], ['usun_wpis', { id: idA }], ['szczegoly_produktu', { ref: s.wyniki[0].ref }]]) {
      const r = await tool(t, B, n, args);
      assert.equal(r.isError, true, n);
    }
    assert.deepEqual(parse(await tool(t, B, 'moje_produkty', {})).produkty, [], 'własne produkty A niewidoczne dla B');
    assert.deepEqual(parse(await tool(t, B, 'moje_przepisy', {})).przepisy, []);
    const dayA = parse(await tool(t, A, 'podsumowanie_dnia', { data: '2026-11-28' }));
    assert.equal(dayA.wpisow, 1, 'wpis A nietknięty');
    // ekran połączeń: każde konto widzi tylko swoje
    const la = await (await t.api('/api/connectors', { headers: { Cookie: owner } })).json();
    const lb = await (await t.api('/api/connectors', { headers: { Cookie: other.cookie } })).json();
    assert.ok(la.polaczenia.length >= 1 && lb.polaczenia.length >= 1);
    assert.equal(la.polaczenia.filter(p => lb.polaczenia.some(q => q.id === p.id)).length, 0);
    const rm = await t.api(`/api/connectors/${la.polaczenia[0].id}`, { method: 'DELETE', headers: { Cookie: other.cookie } });
    assert.equal(rm.status, 404, 'B nie odłączy połączenia A');
  });

  test('zgoda tylko do odczytu: brak narzędzi zapisu, wywołanie zapisu odrzucone', async () => {
    const { tok } = await manualConnect(t, owner, { zapis: false });
    assert.equal(tok.scope, 'fit:read');
    const list = await (await mcpCall(t, tok.access_token, 'tools/list', {})).json();
    const names = list.result.tools.map(x => x.name);
    assert.ok(!names.includes('dodaj_wpisy') && !names.includes('usun_wpis') && names.includes('szukaj_produktu'));
    const r = await tool(t, tok.access_token, 'dodaj_wpisy', { posilek: 'obiad', pozycje: [{ ref: 'pxxxxxxxx', ilosc: 1, jednostka: 'g' }] });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /tylko odczyt/);
  });

  test('odwołanie: z aplikacji (DELETE /api/connectors/{id}), przez RFC 7009, zmiana hasła, wyłączenie konta → 401', async () => {
    const c1 = (await manualConnect(t, owner)).tok;
    assert.equal((await mcpCall(t, c1.access_token, 'ping')).status, 200);
    const list = await (await t.api('/api/connectors', { headers: { Cookie: owner } })).json();
    const mine = list.polaczenia.find(p => p.asystent === 'claude');
    assert.ok(mine && list.adres === t.mcpUrl);
    assert.equal(list.uzycie.wynikiNaWyszukiwanie, 8);
    // odłączenie wszystkich z aplikacji
    assert.equal((await t.api('/api/connectors', { method: 'DELETE', headers: { Cookie: owner } })).status, 204);
    assert.equal((await mcpCall(t, c1.access_token, 'ping')).status, 401);
    const rr = await (await fetch(t.base + '/api/oauth/token', form({ grant_type: 'refresh_token', refresh_token: c1.refresh_token }))).json();
    assert.equal(rr.error, 'invalid_grant', 'po odłączeniu refresh też nie działa');

    const c2 = (await manualConnect(t, owner)).tok;
    assert.equal((await fetch(t.base + '/api/oauth/revoke', form({ token: c2.refresh_token }))).status, 200);
    assert.equal((await mcpCall(t, c2.access_token, 'ping')).status, 401);

    // zmiana hasła drugiego konta kończy jego połączenia
    const c3 = (await manualConnect(t, other.cookie)).tok;
    const pw = await t.api('/api/password', { method: 'POST', headers: { Cookie: other.cookie }, body: JSON.stringify({ current: other.password, next: other.password + '-nowe' }) });
    assert.equal(pw.status, 204);
    assert.equal((await mcpCall(t, c3.access_token, 'ping')).status, 401);
    other.password += '-nowe';

    // administrator wyłącza konto → połączenie martwe
    const tmp = await t.register('trzecie-konto');
    const c4 = (await manualConnect(t, tmp.cookie)).tok;
    const id = (await (await t.api('/api/me', { headers: { Cookie: tmp.cookie } })).json()).id;
    await t.api(`/api/admin/users/${id}/disable`, { method: 'POST', headers: { Cookie: owner }, body: '{}' });
    assert.equal((await mcpCall(t, c4.access_token, 'ping')).status, 401);
    // usunięcie konta kasuje połączenia (ON DELETE CASCADE)
    await t.api(`/api/admin/users/${id}`, { method: 'DELETE', headers: { Cookie: owner } });
    assert.equal(t.app.db.prepare('SELECT COUNT(*) n FROM mcp_connections WHERE user_id = ?').get(id).n, 0);
  });

  test('token odświeżania: rotacja, stary działa minutę (zgubiona odpowiedź), potem ponowne użycie kończy połączenie', async () => {
    const { tok, reg } = await manualConnect(t, owner);
    assert.equal(tok.expires_in, 3600);
    const r1 = await (await fetch(t.base + '/api/oauth/token', form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: reg.client_id }))).json();
    assert.ok(r1.access_token && r1.refresh_token && r1.refresh_token !== tok.refresh_token);
    assert.equal((await mcpCall(t, tok.access_token, 'ping')).status, 401, 'stary token dostępu martwy');
    assert.equal((await mcpCall(t, r1.access_token, 'ping')).status, 200);
    // inny klient nie odświeży cudzego tokenu
    const other1 = await (await fetch(t.base + '/api/oauth/token', form({ grant_type: 'refresh_token', refresh_token: r1.refresh_token, client_id: 'hfc_inny' }))).json();
    assert.equal(other1.error, 'invalid_grant');
    // ponowne użycie starego tokenu odświeżania po minucie łaski → koniec połączenia
    const row = t.app.db.prepare('SELECT id FROM mcp_connections WHERE refresh_hash = ?').get(crypto.createHash('sha256').update(r1.refresh_token).digest('hex'));
    t.app.db.prepare('UPDATE mcp_connections SET rotated = rotated - 120000 WHERE id = ?').run(row.id);
    const reuse = await (await fetch(t.base + '/api/oauth/token', form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token }))).json();
    assert.equal(reuse.error, 'invalid_grant');
    assert.equal((await mcpCall(t, r1.access_token, 'ping')).status, 401);
  });

  test('OAuth: zły weryfikator PKCE, kod jednorazowy, zły adres powrotu, zły resource, brak PKCE, odmowa użytkownika', async () => {
    const redirect = 'https://chatgpt.com/connector_platform_oauth_redirect';
    const reg = await (await t.api('/api/oauth/register', { method: 'POST', body: JSON.stringify({ client_name: 'ChatGPT', redirect_uris: [redirect] }) })).json();
    assert.equal(reg.token_endpoint_auth_method, 'none');
    const authUrl = (p, extra = {}) => { const u = new URL(t.base + '/api/oauth/authorize'); u.search = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: redirect, code_challenge: p.c, code_challenge_method: 'S256', state: 'xyz', resource: t.mcpUrl, ...extra }).toString(); return u.toString(); };
    const p = pkce();
    const code = await consent(t, owner, authUrl(p));
    const wrong = await (await fetch(t.base + '/api/oauth/token', form({ grant_type: 'authorization_code', code, code_verifier: pkce().v, client_id: reg.client_id }))).json();
    assert.equal(wrong.error, 'invalid_grant');
    const again = await (await fetch(t.base + '/api/oauth/token', form({ grant_type: 'authorization_code', code, code_verifier: p.v, client_id: reg.client_id }))).json();
    assert.equal(again.error, 'invalid_grant', 'kod jednorazowy – po nieudanej próbie też martwy');
    // bez offline_access i bez grantu refresh: token bez odświeżania (żyje do końca połączenia)
    const p2 = pkce();
    const code2 = await consent(t, owner, authUrl(p2));
    const ok = await (await fetch(t.base + '/api/oauth/token', form({ grant_type: 'authorization_code', code: code2, code_verifier: p2.v, client_id: reg.client_id, redirect_uri: redirect }))).json();
    assert.ok(ok.access_token && !ok.refresh_token && ok.expires_in > 86400);
    // zły adres powrotu → błąd u nas, bez przekierowania
    const badRedirect = await fetch(authUrl(pkce(), { redirect_uri: 'https://zly.example/cb' }), { redirect: 'manual' });
    assert.equal(badRedirect.status, 400);
    // zły resource / brak PKCE → przekierowanie z błędem i iss
    for (const [extra, err] of [[{ resource: 'https://inny.example/mcp' }, 'invalid_target'], [{ code_challenge_method: 'plain' }, 'invalid_request']]) {
      const r = await fetch(authUrl(pkce(), extra), { redirect: 'manual' });
      assert.equal(r.status, 302);
      const loc = new URL(r.headers.get('location'));
      assert.equal(loc.origin + loc.pathname, redirect);
      assert.equal(loc.searchParams.get('error'), err);
      assert.equal(loc.searchParams.get('iss'), t.base);
      assert.equal(loc.searchParams.get('state'), 'xyz');
    }
    // odmowa → access_denied z iss
    const back = await consent(t, owner, authUrl(pkce()), { deny: true });
    assert.equal(back.searchParams.get('error'), 'access_denied');
    assert.equal(back.searchParams.get('iss'), t.base);
    // zgoda wymaga sesji
    const r = await fetch(authUrl(pkce()), { redirect: 'manual' });
    const id = new URL(r.headers.get('location')).searchParams.get('r');
    assert.equal((await t.api(`/api/oauth/requests/${id}`)).status, 401);
    assert.equal((await t.api(`/api/oauth/requests/${id}/approve`, { method: 'POST', body: '{}' })).status, 401);
    // rejestracja: adres powrotu http poza localhost odrzucony
    const regBad = await t.api('/api/oauth/register', { method: 'POST', body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }) });
    assert.equal(regBad.status, 400);
  });

  test('pętla zwrotna (Claude Code): dowolny port, ten sam host i ścieżka', async () => {
    const reg = await (await t.api('/api/oauth/register', { method: 'POST', body: JSON.stringify({ client_name: 'Claude Code', redirect_uris: ['http://localhost/callback'] }) })).json();
    const p = pkce();
    const u = new URL(t.base + '/api/oauth/authorize');
    u.search = new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: 'http://localhost:53682/callback', code_challenge: p.c, code_challenge_method: 'S256' }).toString();
    const r = await fetch(u, { redirect: 'manual' });
    const id = new URL(r.headers.get('location')).searchParams.get('r');
    const d = await (await t.api(`/api/oauth/requests/${id}`, { headers: { Cookie: owner } })).json();
    assert.equal(d.petlaZwrotna, true, 'ekran zgody ostrzega przed programem na komputerze');
    assert.equal(d.asystent, 'claude');
  });

  test('Origin z obcej strony → 403; GET/DELETE /mcp → 405; nieobsługiwana wersja protokołu → 400', async () => {
    const { tok } = await manualConnect(t, owner);
    assert.equal((await mcpCall(t, tok.access_token, 'ping', {}, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await fetch(t.mcpUrl, { headers: { Authorization: 'Bearer ' + tok.access_token } })).status, 405);
    assert.equal((await fetch(t.mcpUrl, { method: 'DELETE', headers: { Authorization: 'Bearer ' + tok.access_token } })).status, 405);
    assert.equal((await mcpCall(t, tok.access_token, 'ping', {}, { 'MCP-Protocol-Version': '1999-01-01' })).status, 400);
    const n = await fetch(t.mcpUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok.access_token }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    assert.equal(n.status, 202);
  });
});

describe('limity (wyciąganie bazy)', () => {
  let t, owner;
  before(async () => {
    t = await startMcpApp({ limits: { WYNIKI_MAX: 3, WYNIKI_DOMYSLNIE: 3, WYSZUKIWANIA_DZIEN: 6, REKORDY_DZIEN: 4, WYSZUKIWANIA_MIN: 100, WYWOLANIA_MIN: 100, WPISY_DZIEN: 2 } });
    owner = await t.login();
  });
  after(async () => { await t?.stop(); });

  test('najwyżej WYNIKI_MAX wyników, dzienny limit różnych rekordów i wyszukiwań, limit wpisów', async () => {
    const a = (await manualConnect(t, owner)).tok.access_token;
    const s1 = parse(await tool(t, a, 'szukaj_produktu', { zapytanie: 'ser', limit: 8 }));
    assert.ok(s1.wyniki.length <= 3, 'limit wyników na zapytanie');
    // to samo zapytanie: te same refy, bez nowego zużycia rekordów
    const s1b = parse(await tool(t, a, 'szukaj_produktu', { zapytanie: 'ser', limit: 8 }));
    assert.deepEqual(s1b.wyniki.map(w => w.ref), s1.wyniki.map(w => w.ref));
    const s2 = parse(await tool(t, a, 'szukaj_produktu', { zapytanie: 'mleko' }));
    const s3 = parse(await tool(t, a, 'szukaj_produktu', { zapytanie: 'jablko' }));
    const seen = new Set([...s1.wyniki, ...s2.wyniki, ...s3.wyniki].map(w => w.ref));
    assert.ok(seen.size <= 4, `różnych rekordów ${seen.size}`);
    assert.match(s3.uwaga || s2.uwaga || '', /limit/);
    // krótkie/puste zapytania (próba „wszystko”) odrzucone
    const star = await tool(t, a, 'szukaj_produktu', { zapytanie: '*' });
    assert.equal(star.isError, true, JSON.stringify(star));
    await tool(t, a, 'szukaj_produktu', { zapytanie: 'banan' });
    await tool(t, a, 'szukaj_produktu', { zapytanie: 'jajko' });   // 6. – ostatnie w limicie
    const over = await tool(t, a, 'szukaj_produktu', { zapytanie: 'pomidor' });
    assert.equal(over.isError, true);
    assert.match(over.content[0].text, /limit wyszukiwań/);
    // licznik w ekranie połączeń
    const u = (await (await t.api('/api/connectors', { headers: { Cookie: owner } })).json()).uzycie;
    assert.equal(u.wyszukiwania.uzyto, 6);
    assert.ok(u.rekordy.uzyto <= 4);
    // wpisy: limit dzienny
    const r = s1.wyniki[0].ref;
    const many = await tool(t, a, 'dodaj_wpisy', { posilek: 'obiad', pozycje: [{ ref: r, ilosc: 10, jednostka: 'g' }, { ref: r, ilosc: 10, jednostka: 'g' }, { ref: r, ilosc: 10, jednostka: 'g' }] });
    assert.equal(many.isError, true);
    assert.match(many.content[0].text, /limit zmian/);
  });

  test('złe tokeny z jednego adresu → 429 po progu', async () => {
    let last;
    for (let i = 0; i < 65; i++) last = await mcpCall(t, 'hfm_' + 'z'.repeat(43), 'ping');
    assert.equal(last.status, 429);
  });
});

describe('CIMD i podścieżka /fit', () => {
  let t, owner;
  const CIMD = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
  const GPT = 'https://chatgpt.com/oauth/client.json';
  const fetchDoc = async url => {
    // prawdziwy dokument ChatGPT (2.12.2026): private_key_jwt, ale z „none” na liście
    if (url === GPT) return { client_id: GPT, client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'], token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'], grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'], response_types: ['code'], jwks_uri: 'https://chatgpt.com/oauth/jwks.json' };
    if (url === CIMD) return { client_id: CIMD, client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], grant_types: ['authorization_code', 'refresh_token'], token_endpoint_auth_method: 'none' };
    throw new Error('nie ma');
  };
  before(async () => { t = await startMcpApp({ prefix: '/fit', fetchDoc }); owner = await t.login(); });
  after(async () => { await t?.stop(); });

  test('metadane pod adresami z wstawioną podścieżką (RFC 8414/9728) i pod /fit/.well-known (nginx zdejmuje prefiks)', async () => {
    for (const p of ['/.well-known/oauth-authorization-server/fit', '/.well-known/openid-configuration/fit', '/.well-known/oauth-authorization-server']) {
      const m = await (await t.api(p)).json();
      assert.equal(m.issuer, t.base + '/fit', p);
      assert.equal(m.authorization_endpoint, t.base + '/fit/api/oauth/authorize');
    }
    const prm = await (await t.api('/.well-known/oauth-protected-resource/fit/mcp')).json();
    assert.equal(prm.resource, t.base + '/fit/mcp');
    assert.equal((await t.api('/.well-known/oauth-authorization-server/inna')).status, 404);
    const r = await t.api('/mcp', { method: 'POST', body: rpcBody('initialize') });
    assert.match(r.headers.get('www-authenticate'), new RegExp(`resource_metadata="${t.base}/fit/.well-known/oauth-protected-resource/mcp"`));
  });

  test('CIMD: client_id = adres dokumentu Claude, bez rejestracji; host spoza listy odrzucony', async () => {
    const p = pkce();
    const u = new URL(t.base + '/api/oauth/authorize');
    u.search = new URLSearchParams({ response_type: 'code', client_id: CIMD, redirect_uri: 'https://claude.ai/api/mcp/auth_callback', code_challenge: p.c, code_challenge_method: 'S256', scope: 'fit:read fit:write offline_access', resource: t.base + '/fit/mcp' }).toString();
    const r = await fetch(u, { redirect: 'manual' });
    assert.equal(r.status, 302);
    const loc = new URL(r.headers.get('location'));
    assert.equal(loc.pathname, '/fit/polacz.html');
    const code = await consent(t, owner, u.toString());
    const tok = await (await fetch(t.base + '/api/oauth/token', form({ grant_type: 'authorization_code', code, code_verifier: p.v, client_id: CIMD, resource: t.base + '/fit/mcp' }))).json();
    assert.ok(tok.access_token && tok.refresh_token);
    assert.equal(t.app.db.prepare('SELECT COUNT(*) n FROM mcp_clients').get().n, 0, 'CIMD nie zapisuje klienta');
    // ChatGPT (CIMD z private_key_jwt + none) – działa jako klient publiczny
    const pg = pkce();
    const g = new URL(t.base + '/api/oauth/authorize');
    g.search = new URLSearchParams({ response_type: 'code', client_id: GPT, redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect', code_challenge: pg.c, code_challenge_method: 'S256', resource: t.base + '/fit/mcp' }).toString();
    const gcode = await consent(t, owner, g.toString());
    const gtok = await (await fetch(t.base + '/api/oauth/token', form({ grant_type: 'authorization_code', code: gcode, code_verifier: pg.v, client_id: GPT }))).json();
    assert.ok(gtok.access_token && gtok.refresh_token, JSON.stringify(gtok));
    const lst = await (await t.api('/api/connectors', { headers: { Cookie: owner } })).json();
    assert.ok(lst.polaczenia.some(p => p.asystent === 'chatgpt') && lst.polaczenia.some(p => p.asystent === 'claude'));
    const evil = new URL(u); evil.searchParams.set('client_id', 'https://evil.example/client.json');
    assert.equal((await fetch(evil, { redirect: 'manual' })).status, 400);
  });
});

describe('kontrakt (prośba do A)', () => {
  test('fragment docs/mcp/openapi-lacznik.yaml = trasy modułu MCP (metoda + ścieżka, x-public = auth public)', async () => {
    const fs = await import('node:fs');
    const YAML = (await import('yaml')).default;
    const spec = YAML.parse(fs.readFileSync(new URL('../../docs/mcp/openapi-lacznik.yaml', import.meta.url), 'utf8'), { merge: true });
    const t = await startMcpApp({ prefix: '/fit' });
    try {
      const mine = t.app.routes.filter(r => r.pattern === '/mcp' || r.pattern.startsWith('/.well-known/') || r.pattern.startsWith('/api/oauth/') || r.pattern.startsWith('/api/connectors'));
      const code = new Set(mine.map(r => `${r.method} ${r.pattern}`));
      const specOps = [];
      for (const [p, item] of Object.entries(spec.paths)) for (const m of ['get', 'post', 'put', 'delete']) if (item[m]) specOps.push({ k: `${m.toUpperCase()} ${p}`, pub: !!item[m]['x-public'] });
      assert.deepEqual([...code].sort(), specOps.map(o => o.k).sort());
      for (const o of specOps) assert.equal(mine.find(r => `${r.method} ${r.pattern}` === o.k).auth === 'public', o.pub, o.k);
      // każda trasa sesyjna i /mcp bez uwierzytelnienia → 401 bez treści (jak auth-401.test.js)
      for (const o of specOps.filter(x => !x.pub)) {
        const [method, p] = o.k.split(' ');
        const r = await t.api(p.replace('{id}', 'x1'), { method, body: method === 'POST' ? '{}' : undefined });
        assert.equal(r.status, 401, o.k);
        assert.equal((await r.text()).length, 0, o.k);
      }
    } finally { await t.stop(); }
  });
});

describe('oauth – jednostkowe', () => {
  test('blokada SSRF dokumentu CIMD, adresy powrotu, zakresy, MCP_CIMD=0', async () => {
    const o = await import('../mcp/oauth.js');
    for (const ip of ['127.0.0.1', '10.0.0.7', '192.168.1.5', '172.20.0.2', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '0.0.0.0']) assert.equal(o.publicAddress(ip), false, ip);
    for (const ip of ['160.79.104.10', '1.1.1.1', '2606:4700::1111']) assert.equal(o.publicAddress(ip), true, ip);
    assert.equal(o.isCimdId('https://claude.ai/oauth/x'), true);
    for (const bad of ['http://claude.ai/x', 'https://claude.ai', 'https://127.0.0.1/x', 'https://localhost/x', 'https://claude.ai:8443/x', 'https://u:p@claude.ai/x']) assert.equal(o.isCimdId(bad), false, bad);
    assert.equal(o.redirectOk('http://evil.example/cb'), false);
    assert.equal(o.redirectOk('https://claude.ai/api/mcp/auth_callback#x'), false);
    assert.equal(o.sameRedirect('http://127.0.0.1/callback', 'http://127.0.0.1:4242/callback'), true);
    assert.equal(o.sameRedirect('http://127.0.0.1/callback', 'http://127.0.0.1:4242/inna'), false);
    assert.equal(o.sameRedirect('https://claude.ai/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback/'), false);
    assert.deepEqual(o.scopesFrom('fit:write'), ['fit:read', 'fit:write']);
    assert.deepEqual(o.scopesFrom('openid email'), ['fit:read', 'fit:write']);
    assert.deepEqual(o.scopesFrom('fit:read offline_access'), ['fit:read']);
    assert.equal('client_id_metadata_document_supported' in o.authServerMetadata('https://x/fit', { cimd: false }), false);
    const { mcpConfig } = await import('../mcp/index.js');
    assert.equal(mcpConfig({}, { MCP_ENABLED: '1' }).enabled, false, 'bez FIT_PUBLIC_URL wyłączony');
    assert.equal(mcpConfig({}, { MCP_ENABLED: '1', FIT_PUBLIC_URL: 'http://fit.example.com/fit/' }).enabled, false, 'http poza localhost odrzucony');
    const c = mcpConfig({}, { MCP_ENABLED: '1', FIT_PUBLIC_URL: 'https://fit.example.com/fit/', MCP_CIMD: '0' });
    assert.equal(c.enabled, true); assert.equal(c.issuer, 'https://fit.example.com/fit'); assert.equal(c.mcpUrl, 'https://fit.example.com/fit/mcp'); assert.equal(c.prefix, 'fit'); assert.equal(c.cimd, false);
  });
});
