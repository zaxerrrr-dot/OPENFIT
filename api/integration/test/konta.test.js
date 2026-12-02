// Wiele kont (A 2.0): kody, tokeny i sumy należą do konta – token konta U2 nie widzi dziennika U1,
// U2 nie widzi ani nie odwoła tokenu U1; kod U2 nie unieważnia kodu U1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIntegration } from '../index.js';
import { testDb, serve, addEntry, U1, U2 } from './helpers.js';

test('izolacja kont: sumy, lista i odwołanie tokenów, kody parowania', async () => {
  const db = testDb();
  addEntry(db, { id: 'a', date: '2026-12-02', meal: 'obiad', name: 'X', wartosci: { kcal: 500, bialko: 40, tluszcz: 10, wegle: 50 } });
  addEntry(db, { userId: U2, id: 'a', date: '2026-12-02', meal: 'obiad', name: 'Y', wartosci: { kcal: 123, bialko: 1, tluszcz: 1, wegle: 1 } });
  const srv = await serve(createIntegration({ db, origins: ['https://gym.example.com'] }).routes);
  const j = async (method, p, { body, user = U1, headers = {} } = {}) => {
    const r = await fetch(srv.base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Test-Session': 'ok', 'X-Test-User': user, ...headers }, body: body ? JSON.stringify(body) : undefined });
    const t = await r.text();
    return { status: r.status, json: t ? JSON.parse(t) : null };
  };
  try {
    const c1 = (await j('POST', '/api/integration/pair-code')).json.code;
    const c2 = (await j('POST', '/api/integration/pair-code', { user: U2 })).json.code;
    const t1 = (await j('POST', '/api/v1/integration/pair/redeem', { body: { code: c1 } })).json.token;
    const t2 = (await j('POST', '/api/v1/integration/pair/redeem', { body: { code: c2 } })).json.token;
    assert.ok(t1 && t2, 'kod U1 działa mimo późniejszego kodu U2');
    const s = async t => (await j('GET', '/api/v1/integration/summary?from=2026-12-01&to=2026-12-02', { headers: { Authorization: 'Bearer ' + t } })).json.days[0].energy;
    assert.equal(await s(t1), 500);
    assert.equal(await s(t2), 123);
    const l1 = (await j('GET', '/api/integration/tokens')).json.items;
    const l2 = (await j('GET', '/api/integration/tokens', { user: U2 })).json.items;
    assert.equal(l1.length, 1); assert.equal(l2.length, 1); assert.notEqual(l1[0].id, l2[0].id);
    assert.equal((await j('DELETE', '/api/integration/tokens/' + l1[0].id, { user: U2 })).status, 404, 'U2 nie odwoła tokenu U1');
    assert.equal(await s(t1), 500);
  } finally { await srv.close(); }
});
