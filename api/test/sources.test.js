import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { startApp } from './helpers.js';

const sum = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

test('rejestr ładuje obie atrapy; wyszukiwanie po polsku bez ogonków; kod kreskowy; deduplikacja po EAN', async () => {
  const t = await startApp();
  try {
    const foreign = path.join(t.sourcesDir, 'atrapa-adapter', 'obca-baza.sqlite');
    const before = sum(foreign);
    const { cookie } = await t.login();
    const H = { Cookie: cookie };
    const src = await (await t.api('/api/sources', { headers: H })).json();
    const ids = src.items.map(s => s.id);
    assert.deepEqual(ids, ['wlasne', 'atrapa-adapter', 'atrapa-zbudowana']);
    assert.equal(src.items.find(s => s.id === 'atrapa-zbudowana').rekordow, 25);
    assert.equal(src.items.find(s => s.id === 'atrapa-adapter').rekordow, 12);
    for (const s of src.items) assert.ok(!/\/(data|srv|tmp)\//.test(JSON.stringify(s)), 'bez ścieżek plików w odpowiedzi');

    const q = async s => (await (await t.api('/api/search?q=' + encodeURIComponent(s), { headers: H })).json()).items;
    assert.ok((await q('zurek')).length >= 2, 'żurek bez ogonków – z obu źródeł');
    assert.ok((await q('łódź')).length >= 1 && (await q('lodz')).length >= 1, 'ł→l');
    assert.equal((await q('bulk'))[0].nazwa.startsWith('Bułka'), true, 'prefiks');
    // EAN 5900000000022 jest w obu – wygrywa wyższy priorytet (adapter 150), drugi w inneZrodla
    const ser = (await q('gouda')).filter(p => p.ean === '5900000000022');
    assert.equal(ser.length, 1);
    assert.equal(ser[0].src, 'atrapa-adapter');
    assert.deepEqual(ser[0].inneZrodla, [{ src: 'atrapa-zbudowana', id: 'z0002' }]);
    // adapter przelicza kJ → kcal
    assert.equal(ser[0].na100.kcal, 356.1);
    // kod: UPC-A 12 cyfr → EAN-13
    const b = await (await t.api('/api/barcode/012345678905', { headers: H })).json();
    assert.equal(b.nazwa, 'Szynka gotowana');
    assert.equal((await t.api('/api/barcode/5909999999997', { headers: H })).status, 404);
    assert.equal((await (await t.api('/api/product/atrapa-zbudowana/z0001', { headers: H })).json()).nazwa, 'Jogurt naturalny 2%');
    // oryginał „obcego” pliku nietknięty, indeks adaptera osobno
    assert.equal(sum(foreign), before);
    assert.ok(fs.existsSync(path.join(t.sourcesDir, 'atrapa-adapter', 'indeks.sqlite')));
  } finally { await t.stop(); }
});

test('brak pliku = brak źródła bez błędu; priorytety zmieniają się bez restartu', async () => {
  const t = await startApp();
  try {
    fs.rmSync(path.join(t.sourcesDir, 'atrapa-zbudowana', 'produkty.sqlite'));
    fs.mkdirSync(path.join(t.sourcesDir, 'zepsute'));
    fs.writeFileSync(path.join(t.sourcesDir, 'zepsute', 'manifest.json'), '{ to nie json');
    fs.writeFileSync(path.join(t.sourcesDir, 'priorytety.json'), JSON.stringify({ 'atrapa-adapter': 5, wlasne: 1000 }));
    await t.app.registry.refresh(true);
    assert.deepEqual((await t.app.registry.list()).map(s => [s.id, s.priorytet]), [['wlasne', 1000], ['atrapa-adapter', 5]]);
  } finally { await t.stop(); }
});

test('nowa wersja obcego pliku → przebudowa indeksu adaptera', async () => {
  const t = await startApp();
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const f = path.join(t.sourcesDir, 'atrapa-adapter', 'obca-baza.sqlite');
    fs.chmodSync(f, 0o600);
    const d = new DatabaseSync(f);
    d.prepare("INSERT INTO zywnosc (ident, nazwa_prod, energia_kj, bialka, tluszcze, weglowodany) VALUES (99, 'Nowość QXATRAPA99', 418.4, 1, 1, 1)").run();
    d.close();
    fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
    await t.app.registry.refresh(true);
    const s = (await t.app.registry.list()).find(x => x.id === 'atrapa-adapter');
    assert.equal(s.count(), 13);
    assert.equal(s.get('99').na100.kcal, 100);
  } finally { await t.stop(); }
});
