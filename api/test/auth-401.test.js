// Plan 9.2 A / 10.6: KAŻDA trasa z api/openapi.yaml bez sesji → 401 z pustą treścią (poza x-public).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { startApp } from './helpers.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const spec = YAML.parse(fs.readFileSync(path.join(HERE, '..', 'openapi.yaml'), 'utf8'));
const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'options'];
const ops = [];
for (const [p, item] of Object.entries(spec.paths)) for (const m of METHODS) if (item[m]) ops.push({ path: p, method: m.toUpperCase(), op: item[m] });
const sample = p => p.replace(/\{(\w+)\}/g, (_, n) => (n === 'ean' ? '5900000000015' : n === 'src' ? 'atrapa-zbudowana' : n === 'code' ? 'ABCDEF0123456789' : 'z0001'));

let t;
before(async () => { t = await startApp(); });
after(async () => { await t.stop(); });

test('openapi ma trasy', () => assert.ok(ops.length >= 30, `tras: ${ops.length}`));

for (const { path: p, method, op } of ops) {
  if (op['x-public']) continue;
  test(`401 bez sesji: ${method} ${p}`, async () => {
    const body = ['POST', 'PUT'].includes(method) ? JSON.stringify(p.endsWith('/redeem') ? { code: 'ABCD2345', app: 'opengym', scopes: ['summary:read'] } : { items: [] }) : undefined;
    for (const headers of [{}, { Authorization: 'Bearer on_aaaaaaaaaaaaaaaaaaaaaaaa' }, { Authorization: 'Bearer hfs_' + 'x'.repeat(43) }, { Cookie: 'hf_sess=hfs_' + 'y'.repeat(43) }]) {
      const r = await t.api(sample(p) + (p === '/api/search' ? '?q=ser' : p.endsWith('/summary') ? '?from=2026-12-01&to=2026-12-02' : ''), { method, body, headers });
      assert.equal(r.status, 401, `${method} ${p} ${JSON.stringify(headers)} → ${r.status}`);
      assert.equal((await r.text()).length, 0, 'treść 401 musi być pusta');
      assert.match(r.headers.get('x-robots-tag') || '', /noindex/);
    }
  });
}

test('nieznana ścieżka bez sesji → 401 (nie 404)', async () => {
  for (const p of ['/api/register', '/api/users', '/api/nie-ma', '/cokolwiek']) assert.equal((await t.api(p)).status, 401, p);
});

test('trasy administratora: zwykłe konto → 403, admin → nie 403', async () => {
  const admin = (await t.login()).cookie;
  const { cookie: zwykle } = await t.register('zwykly-401');
  for (const { path: p, method, op } of ops) {
    if (!op['x-admin']) continue;
    const r = await t.api(sample(p), { method, headers: { Cookie: zwykle }, body: method === 'POST' ? '{}' : undefined });
    assert.equal(r.status, 403, `${method} ${p} zwykłe konto → ${r.status}`);
  }
  assert.equal((await t.api('/api/admin/users', { headers: { Cookie: admin } })).status, 200);
});

test('drugie konto nie może zostać właścicielem (jeden właściciel – indeks)', () => {
  assert.throws(() => t.app.db.prepare("INSERT INTO users (id, name, name_key, owner, created, updated) VALUES ('x2', 'x2', 'x2', 1, 'x', 'x')").run(), /UNIQUE/);
});

test('kontrakt = kod: każda trasa z openapi istnieje w serwerze i odwrotnie', () => {
  const code = new Set(t.app.routes.map(r => `${r.method} ${r.pattern}`));
  const specSet = new Set(ops.map(o => `${o.method} ${o.path}`));
  for (const k of specSet) assert.ok(code.has(k), `w openapi, brak w kodzie: ${k}`);
  for (const k of code) if (k !== 'GET /robots.txt') assert.ok(specSet.has(k), `w kodzie, brak w openapi: ${k}`);
});

test('publiczne są tylko health, logowanie/rejestracja/reset, preflight integracji i OAuth łącznika', () => {
  const pub = t.app.routes.filter(r => r.auth === 'public').map(r => `${r.method} ${r.pattern}`).sort();
  assert.deepEqual(pub, ['GET /health', 'GET /robots.txt', 'GET /api/auth/config', 'OPTIONS /api/v1/integration/pair/redeem', 'OPTIONS /api/v1/integration/summary',
    'POST /api/login', 'POST /api/login/passkey/options', 'POST /api/login/passkey/verify',
    'POST /api/register', 'POST /api/register/passkey/options', 'POST /api/register/passkey/verify',
    'POST /api/password-reset/request', 'POST /api/password-reset',
    // łącznik MCP (M, 2.2.0): odkrywanie OAuth i punkty OAuth – publiczne z definicji (RFC 8414/9728/7591/6749/7009)
    'GET /.well-known/oauth-protected-resource', 'GET /.well-known/oauth-protected-resource/mcp', 'GET /.well-known/oauth-protected-resource/{prefix}/mcp',
    'GET /.well-known/oauth-authorization-server', 'GET /.well-known/oauth-authorization-server/{prefix}',
    'GET /.well-known/openid-configuration', 'GET /.well-known/openid-configuration/{prefix}',
    'POST /api/oauth/register', 'GET /api/oauth/authorize', 'POST /api/oauth/token', 'POST /api/oauth/revoke'].sort());
  // każda publiczna trasa jest w openapi oznaczona x-public (i odwrotnie)
  const specPub = ops.filter(o => o.op['x-public']).map(o => `${o.method} ${o.path}`).sort();
  assert.deepEqual(specPub, pub.filter(k => k !== 'GET /robots.txt'));
});

test('GET /health zwraca tylko „ok”', async () => {
  const r = await t.api('/health');
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'ok');
});
