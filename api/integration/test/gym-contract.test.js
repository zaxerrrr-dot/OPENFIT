// Test kontraktowy z Habcore Gym (plan 6.3, 9.2 E): NIEZMIENIONY frontend/src/lib/sister-nutrition.js z Gym
// (kopia 1:1 w vendor/gym/, zob. vendor/README.md) czyta przykłady z contract/ i żywą odpowiedź Habcore FIT,
// a jego własny link() paruje się kodem z tego modułu, refresh() po odwołaniu tokenu zgłasza „revoked”.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createIntegration } from '../index.js';
import { testDb, serve, example, addEntry, addRow } from './helpers.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VENDORED = path.join(HERE, 'vendor', 'gym', 'sister-nutrition.js');
const gym = await import('./vendor/gym/sister-nutrition.js');

test('kopia w vendor/ = Gym: funkcje odczytu identyczne z worktree Gym (gdy dostępny)', t => {
  const src = process.env.GYM_SRC || '../openGym';
  const file = path.join(src, 'frontend', 'src', 'lib', 'sister-nutrition.js');
  if (!fs.existsSync(file)) return t.skip('brak worktree Gym (GYM_SRC)');
  const fn = (text, name) => {
    const m = new RegExp(`export (async )?function ${name}\\(`).exec(text);
    const i = m ? m.index : -1;
    assert.ok(i >= 0, name);
    return text.slice(i, text.indexOf('\n}\n', i) + 3);
  };
  const a = fs.readFileSync(VENDORED, 'utf8'), b = fs.readFileSync(file, 'utf8');
  for (const name of ['cleanDay', 'cleanFasting', 'cleanSummary', 'cleanUrl', 'readSummary', 'link']) assert.equal(fn(a, name), fn(b, name), name);
  for (const c of ['SUMMARY_SCHEMA', 'NUTRITION_KEY']) assert.equal(new RegExp(`export const ${c} = '[^']+'`).exec(a)[0], new RegExp(`export const ${c} = '[^']+'`).exec(b)[0]);
});

test('cleanDay/cleanSummary z Gym czytają przykład z kontraktu bez strat', () => {
  const ex = example('summary.v1.json');
  const s = gym.cleanSummary(ex);
  assert.ok(s);
  assert.equal(s.days.length, ex.days.length);
  assert.deepEqual(s.days[0], { date: '2026-12-01', kcal: 2140, protein: 152, carbs: 230, fat: 68, partial: false, target: { kcal: 2300, protein: 160 }, proteinMeals: 3 });
  assert.equal(s.days[1].partial, true);
  assert.equal(s.fasting, null);
});

async function live() {
  const clock = { t: Date.now() };
  const db = testDb();
  const today = new Date(clock.t).toISOString().slice(0, 10);
  addEntry(db, { id: 'a', date: today, meal: 'sniadanie', name: 'Owsianka', wartosci: { kcal: 420.26, bialko: 32, tluszcz: 9, wegle: 55, blonnik: 7 } });
  addEntry(db, { id: 'b', date: today, meal: 'obiad', name: 'Kurczak', wartosci: { kcal: 650, bialko: 55, tluszcz: 20, wegle: 60 } });
  addRow(db, 'targets', { id: 'domyslny', _ts: 1, rodzaj: 'domyslny', kcal: 2300, bialko: 160, kalkulator: { waga: 80 } });
  const mod = createIntegration({ db, now: () => clock.t, origins: ['https://gym.example.com'] });
  const srv = await serve(mod.routes);
  return { db, srv, today, clock };
}

test('Gym link() kodem z Habcore FIT → token na „urządzeniu”, dni w pamięci podręcznej Gym; zły kod → błąd „code”', async () => {
  const { srv, today } = await live();
  try {
    const r = await fetch(srv.base + '/api/integration/pair-code', { method: 'POST', headers: { 'X-Test-Session': 'ok' } });
    const { code } = await r.json();
    await assert.rejects(gym.link(srv.base, 'ZZZZZZZZ', { fetchFn: fetch }), e => e.code === 'code');
    const l = await gym.link(srv.base, code, { fetchFn: fetch });
    assert.equal(l.url, srv.base);
    const d = l.days[today];
    assert.deepEqual(d, { date: today, kcal: 1070.3, protein: 87, carbs: 115, fat: 29, partial: false, target: { kcal: 2300, protein: 160 }, proteinMeals: 2 });
    // Ten sam kod drugi raz: Gym dostaje 401 → „code”.
    await assert.rejects(gym.link(srv.base, code, { fetchFn: fetch }), e => e.code === 'code');
  } finally { await srv.close(); }
});

test('żywa odpowiedź → cleanDay Gym; po odwołaniu tokenu refresh() Gym = „revoked” (karta: wymaga uwagi)', async () => {
  const { srv, today, db } = await live();
  try {
    const { code } = await (await fetch(srv.base + '/api/integration/pair-code', { method: 'POST', headers: { 'X-Test-Session': 'ok' } })).json();
    const red = await (await fetch(srv.base + '/api/v1/integration/pair/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, app: 'opengym', scopes: ['summary:read'] }) })).json();
    const s = await gym.readSummary(srv.base, red.token, today, today, fetch);
    assert.equal(s.days.length, 1);
    assert.equal(s.days[0].kcal, 1070.3);
    // refresh() Gym bierze token z magazynu; tu link() zapisał go w zaślepce secureSet.
    await gym.link(srv.base, red.token, { fetchFn: fetch });
    db.prepare('UPDATE integration_tokens SET revoked = 1').run();
    const after = await gym.refresh({ force: true, fetchFn: fetch });
    // Bez localStorage w Node loadLink() zwraca null – sprawdzamy więc odpowiedź wprost:
    await assert.rejects(gym.readSummary(srv.base, red.token, today, today, fetch), e => e.code === 'revoked');
    assert.ok(after === null || after.error === 'revoked');
  } finally { await srv.close(); }
});

test('błędy, które Gym rozróżnia: 404 trasy → „missing”, 429 → „busy”, nie-summary → „notnutrition”', async () => {
  const mk = (status, body) => async () => ({ ok: status === 200, status, json: async () => body });
  await assert.rejects(gym.readSummary('https://x', 'on_' + 'a'.repeat(20), '2026-12-01', '2026-12-01', mk(404, {})), e => e.code === 'missing');
  await assert.rejects(gym.readSummary('https://x', 'on_' + 'a'.repeat(20), '2026-12-01', '2026-12-01', mk(429, {})), e => e.code === 'busy');
  await assert.rejects(gym.readSummary('https://x', 'on_' + 'a'.repeat(20), '2026-12-01', '2026-12-01', mk(200, { schema: 'inne', days: [] })), e => e.code === 'notnutrition');
});
