// Parowanie, tokeny on_…, limity i CORS – przez HTTP, jak zobaczy je Habcore Gym.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIntegration } from '../index.js';
import { normalizeCode, newCode, CODE_TTL_MS } from '../tokens.js';
import { allowedOrigins } from '../cors.js';
import { testDb, serve, schema, validate, addEntry } from './helpers.js';

const OWN = { 'X-Test-Session': 'ok' };
const GYM = 'https://gym.example.com';

async function setup(clock = { t: Date.parse('2026-12-02T10:00:00Z') }) {
  const db = testDb();
  addEntry(db, { id: 'a', date: '2026-12-02', meal: 'obiad', name: 'X', wartosci: { kcal: 500, bialko: 40, tluszcz: 10, wegle: 50 } });
  const mod = createIntegration({ db, now: () => clock.t, origins: allowedOrigins('') });
  const srv = await serve(mod.routes);
  const j = async (method, p, { body, headers = {} } = {}) => {
    const r = await fetch(srv.base + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    return { status: r.status, headers: r.headers, text, json: text ? JSON.parse(text) : null };
  };
  return { db, srv, j, clock };
}
const code = async j => (await j('POST', '/api/integration/pair-code', { headers: OWN })).json.code;
const redeem = (j, c, extra = {}) => j('POST', '/api/v1/integration/pair/redeem', { body: { code: c, app: 'opengym', scopes: ['summary:read'] }, ...extra });
const sum = (j, tok, q = 'from=2026-12-01&to=2026-12-02', headers = {}) => j('GET', '/api/v1/integration/summary?' + q, { headers: { Authorization: 'Bearer ' + tok, ...headers } });

test('kod: 8 znaków z bezpiecznego alfabetu; wpisany ze spacjami/myślnikiem/małymi literami też działa', () => {
  for (let i = 0; i < 200; i++) assert.match(newCode(), /^[A-HJKMNP-Z2-9]{8}$/);
  assert.equal(normalizeCode('ab cd-23 45'), 'ABCD2345');
  assert.equal(normalizeCode('za-krótki'), null);
});

test('pełny przepływ: kod (sesja) → token → sumy; kod jednorazowy; trasy właściciela bez sesji = 401', async () => {
  const { j, srv } = await setup();
  try {
    assert.equal((await j('POST', '/api/integration/pair-code')).status, 401);
    assert.equal((await j('GET', '/api/integration/tokens')).status, 401);
    const c = await code(j);
    assert.match(c, /^[A-Z0-9]{8}$/);
    const r = await redeem(j, c.slice(0, 4).toLowerCase() + '-' + c.slice(4));
    assert.equal(r.status, 200);
    assert.deepEqual(validate(schema('pair-redeem-response.schema.json'), r.json), []);
    assert.deepEqual(r.json.scopes, ['summary:read']);
    const again = await redeem(j, c);
    assert.equal(again.status, 401);
    assert.equal(again.text, '');                                  // 401 bez treści
    const s = await sum(j, r.json.token);
    assert.equal(s.status, 200);
    assert.deepEqual(validate(schema('summary.v1.schema.json'), s.json), []);
    assert.equal(s.json.days[0].energy, 500);
    // Lista tokenów: bez wartości tokenu, tylko końcówka.
    const list = await j('GET', '/api/integration/tokens', { headers: OWN });
    assert.equal(list.json.items.length, 1);
    for (const it of list.json.items) assert.deepEqual(validate(schema('integration-token.schema.json'), it), []);
    assert.ok(!list.text.includes(r.json.token));
    assert.equal(list.json.items[0].hint, r.json.token.slice(-4));
    assert.ok(list.json.items[0].lastUsed);
  } finally { await srv.close(); }
});

test('kod wygasa po 10 minutach; nowy kod unieważnia poprzedni', async () => {
  const { j, srv, clock } = await setup();
  try {
    const c1 = await code(j);
    const c2 = await code(j);
    assert.equal((await redeem(j, c1)).status, 401);
    clock.t += CODE_TTL_MS + 1;
    assert.equal((await redeem(j, c2)).status, 401);
    const c3 = await code(j);
    clock.t += CODE_TTL_MS - 1000;
    assert.equal((await redeem(j, c3)).status, 200);
  } finally { await srv.close(); }
});

test('odwołanie tokenu: od razu 401 (Gym pokazuje „wymaga uwagi”); drugi raz 404', async () => {
  const { j, srv } = await setup();
  try {
    const tok = (await redeem(j, await code(j))).json.token;
    const id = (await j('GET', '/api/integration/tokens', { headers: OWN })).json.items[0].id;
    assert.equal((await j('DELETE', '/api/integration/tokens/' + id)).status, 401);       // bez sesji nie
    assert.equal((await j('DELETE', '/api/integration/tokens/' + id, { headers: OWN })).status, 204);
    assert.equal((await sum(j, tok)).status, 401);
    assert.equal((await j('DELETE', '/api/integration/tokens/' + id, { headers: OWN })).status, 404);
    assert.equal((await j('GET', '/api/integration/tokens', { headers: OWN })).json.items.length, 0);
  } finally { await srv.close(); }
});

test('tokeny w bazie tylko jako skrót; kod też', async () => {
  const { j, srv, db } = await setup();
  try {
    const c = await code(j);
    assert.equal(JSON.stringify(db.prepare('SELECT * FROM pair_codes').all()).includes(c), false);
    const tok = (await redeem(j, c)).json.token;
    const dump = JSON.stringify(db.prepare('SELECT * FROM integration_tokens').all());
    assert.equal(dump.includes(tok), false);
    assert.equal(dump.includes(tok.slice(3, 20)), false);
  } finally { await srv.close(); }
});

test('złe kody: 401, po 10 próbach z adresu 429 (także dobry kod), inny adres dalej może', async () => {
  const { j, srv } = await setup();
  try {
    const good = await code(j);
    for (let i = 0; i < 10; i++) assert.equal((await redeem(j, 'ZZZZZZZZ', { headers: { 'X-Test-IP': '10.0.0.9' } })).status, 401);
    const blocked = await redeem(j, good, { headers: { 'X-Test-IP': '10.0.0.9' } });
    assert.equal(blocked.status, 429);
    assert.equal((await redeem(j, good, { headers: { 'X-Test-IP': '10.0.0.10' } })).status, 200);
  } finally { await srv.close(); }
});

test('zakres inny niż summary:read albo inna aplikacja → 400; token tylko z nagłówka Bearer', async () => {
  const { j, srv } = await setup();
  try {
    const c = await code(j);
    assert.equal((await j('POST', '/api/v1/integration/pair/redeem', { body: { code: c, scopes: ['diary:read'] } })).status, 400);
    assert.equal((await j('POST', '/api/v1/integration/pair/redeem', { body: { code: c, app: 'inna' } })).status, 400);
    const tok = (await redeem(j, c)).json.token;
    assert.equal((await j('GET', '/api/v1/integration/summary?from=2026-12-01&to=2026-12-02&token=' + tok)).status, 401);
    assert.equal((await sum(j, tok, 'from=2026-12-02&to=2026-12-01')).status, 400);
    assert.equal((await sum(j, 'on_' + 'x'.repeat(40))).status, 401);
    assert.equal((await sum(j, 'hfs_' + 'x'.repeat(40))).status, 401);                    // sesja ≠ token integracji
  } finally { await srv.close(); }
});

test('token on_… nie otwiera tras właściciela (lista/odwołanie/nowy kod)', async () => {
  const { j, srv } = await setup();
  try {
    const tok = (await redeem(j, await code(j))).json.token;
    for (const [m, p] of [['GET', '/api/integration/tokens'], ['POST', '/api/integration/pair-code']]) {
      assert.equal((await j(m, p, { headers: { Authorization: 'Bearer ' + tok } })).status, 401);
    }
  } finally { await srv.close(); }
});

test('CORS: echo dowolnego originu (instancje openGym na własnych domenach), nigdy credentials; lista zawęża', async () => {
  const { j, srv } = await setup();
  try {
    for (const p of ['/api/v1/integration/summary', '/api/v1/integration/pair/redeem']) {
      const ok = await j('OPTIONS', p, { headers: { Origin: GYM, 'Access-Control-Request-Method': 'GET' } });
      assert.equal(ok.status, 204);
      assert.equal(ok.headers.get('access-control-allow-origin'), GYM);
      assert.match(ok.headers.get('access-control-allow-headers'), /Authorization/);
      assert.match(ok.headers.get('vary'), /Origin/);
      assert.equal(ok.headers.get('access-control-allow-credentials'), null);
      const other = await j('OPTIONS', p, { headers: { Origin: 'https://gym.example.org:8443', 'Access-Control-Request-Method': 'GET' } });
      assert.equal(other.headers.get('access-control-allow-origin'), 'https://gym.example.org:8443');
      const junk = await j('OPTIONS', p, { headers: { Origin: 'https://a.example/x', 'Access-Control-Request-Method': 'GET' } });
      assert.equal(junk.headers.get('access-control-allow-origin'), null);
    }
    const tok = (await redeem(j, await code(j), { headers: { Origin: GYM } })).json.token;
    assert.equal((await sum(j, tok, undefined, { Origin: GYM })).headers.get('access-control-allow-origin'), GYM);
    const other = await sum(j, tok, undefined, { Origin: 'https://gym.example.org' });
    assert.equal(other.headers.get('access-control-allow-origin'), 'https://gym.example.org');
    assert.equal(other.headers.get('access-control-allow-credentials'), null);
    // Trasy właściciela nie mają CORS.
    assert.equal((await j('GET', '/api/integration/tokens', { headers: { ...OWN, Origin: GYM } })).headers.get('access-control-allow-origin'), null);
    assert.deepEqual(allowedOrigins(''), ['*']);
    assert.deepEqual(allowedOrigins('*, https://a.example'), ['*']);
    assert.deepEqual(allowedOrigins('http://evil.example, https://gym.example.com/x, https://a.example'), ['https://a.example']);
    const { corsHeaders } = await import('../cors.js');
    assert.equal(corsHeaders('https://b.example', ['https://a.example'])['Access-Control-Allow-Origin'], undefined);
    assert.equal(corsHeaders('https://a.example', ['https://a.example'])['Access-Control-Allow-Origin'], 'https://a.example');
    assert.equal(corsHeaders('https://a.example\r\nX: y', ['*'])['Access-Control-Allow-Origin'], undefined);
  } finally { await srv.close(); }
});

test('odpowiedzi integracji mają noindex i no-store', async () => {
  const { j, srv } = await setup();
  try {
    const r = await redeem(j, 'ZZZZZZZZ');
    assert.match(r.headers.get('x-robots-tag'), /noindex/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  } finally { await srv.close(); }
});
