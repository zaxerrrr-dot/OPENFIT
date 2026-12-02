import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, PASSWORD } from './helpers.js';

test('logowanie hasłem, sesja, wylogowanie', async () => {
  const t = await startApp();
  try {
    const { r, cookie } = await t.login();
    assert.equal(r.status, 200);
    assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    const me = await (await t.api('/api/me', { headers: { Cookie: cookie } })).json();
    assert.equal(me.hasPassword, true);
    assert.equal(me.sessions, 1);
    assert.equal((await t.api('/api/logout', { method: 'POST', headers: { Cookie: cookie } })).status, 204);
    assert.equal((await t.api('/api/me', { headers: { Cookie: cookie } })).status, 401);
  } finally { await t.stop(); }
});

test('klient natywny dostaje token hfs_ i używa Bearer; wyloguj wszędzie kończy wszystkie sesje', async () => {
  const t = await startApp();
  try {
    const r = await t.api('/api/login', { method: 'POST', body: JSON.stringify({ identifier: 'wlasciciel', password: PASSWORD, klient: 'natywny' }) });
    const { token } = await r.json();
    assert.match(token, /^hfs_/);
    const { cookie } = await t.login();
    assert.equal((await t.api('/api/me', { headers: { Authorization: `Bearer ${token}` } })).status, 200);
    assert.equal((await t.api('/api/logout-all', { method: 'POST', headers: { Cookie: cookie } })).status, 204);
    assert.equal((await t.api('/api/me', { headers: { Authorization: `Bearer ${token}` } })).status, 401);
    assert.equal((await t.api('/api/me', { headers: { Cookie: cookie } })).status, 401);
  } finally { await t.stop(); }
});

test('po 10 złych hasłach blokada – nawet dobre hasło dostaje 429', async () => {
  const t = await startApp();
  try {
    for (let i = 1; i <= 10; i++) {
      const { r } = await t.login('zle-haslo-numer-' + i);
      assert.equal(r.status, 401, `próba ${i}`);
    }
    const { r } = await t.login(PASSWORD);
    assert.equal(r.status, 429);
    assert.ok(Number(r.headers.get('retry-after')) > 800, 'blokada ok. 15 min');
    assert.equal((await r.json()).error, 'blokada');
  } finally { await t.stop(); }
});

test('9 złych + dobre hasło → zalogowano i licznik zeruje się', async () => {
  const t = await startApp();
  try {
    for (let i = 0; i < 9; i++) await t.login('zle-haslo-xxxxx' + i);
    assert.equal((await t.login()).r.status, 200);
    for (let i = 0; i < 9; i++) await t.login('zle-haslo-yyyyy' + i);
    assert.equal((await t.login()).r.status, 200);
  } finally { await t.stop(); }
});

test('hasło krótsze niż 12 znaków odrzucone', async () => {
  const t = await startApp();
  try {
    await assert.rejects(t.app.auth.scriptSetPassword('wlasciciel', 'krotkie123'), /too-short/);
    const { cookie } = await t.login();
    const r = await t.api('/api/password', { method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify({ current: PASSWORD, next: 'abc' }) });
    assert.equal(r.status, 400);
  } finally { await t.stop(); }
});

test('bez założonego konta nikt się nie zaloguje (także bez identyfikatora)', async () => {
  const t = await startApp({ password: null });
  try { assert.equal((await t.login('cokolwiek-dlugiego-123')).r.status, 401); assert.equal((await t.api('/api/login', { method: 'POST', body: JSON.stringify({ password: 'cokolwiek-dlugiego-123' }) })).status, 401); } finally { await t.stop(); }
});

test('nagłówki: noindex, no-store, robots.txt', async () => {
  const t = await startApp();
  try {
    const r = await t.api('/robots.txt');
    assert.equal(await r.text(), 'User-agent: *\nDisallow: /\n');
    assert.match(r.headers.get('x-robots-tag'), /noindex/);
    assert.equal(r.headers.get('cache-control'), 'no-store');
  } finally { await t.stop(); }
});
