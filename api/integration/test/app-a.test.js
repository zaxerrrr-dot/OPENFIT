// Moduł E w prawdziwym serwerze A (api/server.js + lib/modules.js#gate): włączony i wyłączony (INTEGRATION_ENABLED).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from '../../test/helpers.js';

test('INTEGRATION_ENABLED=0: serwer startuje, trasy martwe (v1 → 401, sesyjne → 404 wylaczona, preflight bez CORS)', async () => {
  const t = await startApp({ atrapy: false });
  try {
    const { cookie } = await t.login();
    assert.equal((await t.api('/api/integration/pair-code', { method: 'POST', headers: { Cookie: cookie } })).status, 404);
    assert.equal((await t.api('/api/v1/integration/pair/redeem', { method: 'POST', body: JSON.stringify({ code: 'ABCD2345' }) })).status, 401);
    assert.equal((await t.api('/api/v1/integration/summary?from=2026-12-01&to=2026-12-01', { headers: { Authorization: 'Bearer on_' + 'a'.repeat(40) } })).status, 401);
    const pre = await t.api('/api/v1/integration/summary', { method: 'OPTIONS', headers: { Origin: 'https://gym.example.com' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), null);
  } finally { await t.stop(); }
});

test('INTEGRATION_ENABLED=1: kod (sesja) → token → sumy z dziennika; on_ nie jest sesją; odwołanie → 401', async () => {
  const t = await startApp({ atrapy: false, integrationEnabled: true });
  try {
    assert.equal((await t.api('/api/integration/pair-code', { method: 'POST' })).status, 401);
    const { cookie } = await t.login();
    const own = { Cookie: cookie };
    const day = '2026-12-02';
    const put = await t.api('/api/diary', { method: 'PUT', headers: own, body: JSON.stringify({ items: [
      { id: 'e1', _ts: 1, date: day, meal: 'obiad', name: 'TAJNE', qty: 100, unit: 'g', grams: 100,
        wartosci: { kcal: 512.3, bialko: 40, tluszcz: 10, wegle: 50 } }] }) });
    assert.equal(put.status, 200, await put.text());
    const { code } = await (await t.api('/api/integration/pair-code', { method: 'POST', headers: own })).json();
    const red = await t.api('/api/v1/integration/pair/redeem', { method: 'POST', headers: { Origin: 'https://gym.example.com' }, body: JSON.stringify({ code, app: 'opengym', scopes: ['summary:read'] }) });
    assert.equal(red.status, 200);
    assert.equal(red.headers.get('access-control-allow-origin'), 'https://gym.example.com');
    const { token } = await red.json();
    const s = await t.api(`/api/v1/integration/summary?from=${day}&to=${day}`, { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(s.status, 200);
    const body = await s.json();
    assert.equal(body.days[0].energy, 512.3);
    assert.ok(!JSON.stringify(body).includes('TAJNE'));
    // Token integracji nie otwiera tras właściciela.
    assert.equal((await t.api('/api/diary', { headers: { Authorization: 'Bearer ' + token } })).status, 401);
    assert.equal((await t.api('/api/integration/tokens', { headers: { Authorization: 'Bearer ' + token } })).status, 401);
    const list = await (await t.api('/api/integration/tokens', { headers: own })).json();
    assert.equal(list.items.length, 1);
    assert.equal((await t.api('/api/integration/tokens/' + encodeURIComponent(list.items[0].id), { method: 'DELETE', headers: own })).status, 204);
    assert.equal((await t.api(`/api/v1/integration/summary?from=${day}&to=${day}`, { headers: { Authorization: 'Bearer ' + token } })).status, 401);
  } finally { await t.stop(); }
});
