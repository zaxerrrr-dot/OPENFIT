import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

const entry = (o = {}) => ({ id: 'e1', _ts: 1000, date: '2026-12-02', meal: 'sniadanie', src: 'atrapa-zbudowana', productId: 'z0001',
  name: 'Jogurt naturalny 2%', qty: 1, unit: 'porcja', portion: 'kubek', grams: 180,
  na100: { kcal: 61, bialko: 4.3, tluszcz: 2, wegle: 6.2 }, wartosci: { kcal: 109.8, bialko: 7.74, tluszcz: 3.6, wegle: 11.16 }, ...o });

test('wpis dziennika zapisuje się i wraca; LWW; nagrobek; since; eksport', async () => {
  const t = await startApp();
  try {
    const { cookie } = await t.login();
    const H = { Cookie: cookie };
    const put = items => t.api('/api/diary', { method: 'PUT', headers: H, body: JSON.stringify({ items }) }).then(r => r.json());
    assert.deepEqual((await put([entry()])).applied, 1);
    let got = await (await t.api('/api/diary?from=2026-12-02&to=2026-12-02', { headers: H })).json();
    assert.equal(got.items.length, 1);
    assert.deepEqual(got.items[0], entry());
    // starszy _ts przegrywa
    const r2 = await put([entry({ _ts: 999, qty: 5 })]);
    assert.equal(r2.skipped, 1);
    // nowszy wygrywa
    await put([entry({ _ts: 2000, qty: 2, grams: 360 })]);
    got = await (await t.api('/api/diary?from=2026-12-02&to=2026-12-02', { headers: H })).json();
    assert.equal(got.items[0].qty, 2);
    // sumy w kolumnach (dla integracji E)
    assert.equal(t.app.db.prepare("SELECT kcal FROM entries WHERE id = 'e1'").get().kcal, 109.8);
    // licznik użyć
    assert.equal(t.app.db.prepare("SELECT count FROM usage WHERE product_id = 'z0001'").get().count, 1);
    // nagrobek
    await put([{ id: 'e1', _ts: 3000, deleted: true }]);
    got = await (await t.api('/api/diary?from=2026-12-02&to=2026-12-02', { headers: H })).json();
    assert.equal(got.items.length, 0);
    const since = await (await t.api('/api/diary?since=2500', { headers: H })).json();
    assert.deepEqual(since.items, [{ id: 'e1', _ts: 3000, deleted: true }]);
    // walidacja
    const bad = await t.api('/api/diary', { method: 'PUT', headers: H, body: JSON.stringify({ items: [entry({ id: 'e2', meal: 'pizza' })] }) });
    assert.equal(bad.status, 400);
    // inne kolekcje + eksport
    await t.api('/api/targets', { method: 'PUT', headers: H, body: JSON.stringify({ items: [{ id: 'domyslny', _ts: 1, rodzaj: 'domyslny', kcal: 2300, bialko: 160 }] }) });
    await t.api('/api/custom', { method: 'PUT', headers: H, body: JSON.stringify({ items: [{ id: 'c1', _ts: 1, nazwa: 'Owsianka domowa', na100: { kcal: 110, bialko: 4, tluszcz: 2.5, wegle: 18 } }] }) });
    const ex = await t.api('/api/export', { headers: H });
    assert.match(ex.headers.get('content-disposition'), /attachment/);
    const exj = await ex.json();
    assert.equal(exj.format, 'habcore-fit.export.v1');
    assert.equal(exj.diary.length, 1);
    assert.equal(exj.targets[0].kcal, 2300);
    // własny produkt jest w wyszukiwarce jako źródło „wlasne”, na górze
    const s = await (await t.api('/api/search?q=owsianka', { headers: H })).json();
    assert.equal(s.items[0].src, 'wlasne');
  } finally { await t.stop(); }
});

test('dziennik przetrwa restart (plik WAL na dysku)', async () => {
  const t = await startApp();
  try {
    const { cookie } = await t.login();
    await t.api('/api/diary', { method: 'PUT', headers: { Cookie: cookie }, body: JSON.stringify({ items: [entry({ id: 'trwaly' })] }) });
    assert.equal(t.app.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    const { createApp } = await import('../server.js');
    await t.app.close();
    t.app = await createApp(t.config, { log: () => {} });
    assert.equal(t.app.db.prepare("SELECT COUNT(*) n FROM entries WHERE id = 'trwaly'").get().n, 1);
  } finally { await t.stop(); }
});

test('since po czasie SERWERA: rekord ze starym _ts (spóźniony zegar) i tak przychodzi przyrostowo', async () => {
  const t = await startApp();
  try {
    const { cookie } = await t.login();
    const H = { Cookie: cookie };
    const first = await (await t.api('/api/diary?since=0', { headers: H })).json();
    await t.api('/api/diary', { method: 'PUT', headers: H, body: JSON.stringify({ items: [entry({ id: 'stary-zegar', _ts: 5 })] }) });
    const next = await (await t.api(`/api/diary?since=${first.ts}`, { headers: H })).json();
    assert.deepEqual(next.items.map(e => e.id), ['stary-zegar']);
    const again = await (await t.api(`/api/diary?since=${next.ts}`, { headers: H })).json();
    assert.equal(again.items.length, 0);
  } finally { await t.stop(); }
});
