// Kontrakt 2.3.0: profil (ankieta – dane o zdrowiu) jako rekord „profil” kolekcji settings konta; odczyt „woda”.
// Bez sesji 401, każde konto widzi tylko swój profil, serwer sprawdza kształt i zakresy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

const put = (t, cookie, coll, items) => t.api(`/api/${coll}`, { method: 'PUT', headers: cookie ? { Cookie: cookie } : {}, body: JSON.stringify({ items }) });
const get = async (t, cookie, p) => (await t.api(p, { headers: { Cookie: cookie } })).json();
const profil = (value, ts = Date.now()) => ({ id: 'profil', _ts: ts, value });
const ANIA = { plec: 'k', rokUrodzenia: 1990, wzrost: 168, waga: 72.5, praca: 'siedzaca', treningi: 3, cel: 'schudnac', tempo: 0.5, wagaDocelowa: 65, wagaObliczen: 72.5, zaktualizowano: '2026-12-02T10:00:00.000Z' };

test('profil: bez sesji 401 z pustą treścią (odczyt i zapis)', async () => {
  const t = await startApp();
  try {
    for (const r of [await t.api('/api/settings'), await put(t, null, 'settings', [profil(ANIA)])]) {
      assert.equal(r.status, 401);
      assert.equal((await r.text()).length, 0);
    }
  } finally { await t.stop(); }
});

test('profil: IZOLACJA – każde konto ma własny profil, eksport też tylko swój', async () => {
  const t = await startApp();
  try {
    const A = (await t.login()).cookie;
    const B = (await t.register('Bartek')).cookie;
    assert.equal((await put(t, A, 'settings', [profil(ANIA)])).status, 200);
    // konto B nie widzi profilu A ani w kolekcji, ani w eksporcie
    assert.deepEqual((await get(t, B, '/api/settings')).items, []);
    assert.ok(!JSON.stringify(await get(t, B, '/api/export')).includes('rokUrodzenia'));
    // to samo id na drugim koncie = osobny rekord
    assert.equal((await put(t, B, 'settings', [profil({ plec: 'm', rokUrodzenia: 1985, wzrost: 182, waga: 90 })])).status, 200);
    const a = (await get(t, A, '/api/settings')).items.find(x => x.id === 'profil');
    const b = (await get(t, B, '/api/settings')).items.find(x => x.id === 'profil');
    assert.deepEqual(a.value, ANIA);
    assert.equal(b.value.plec, 'm');
    assert.equal(b.value.waga, 90);
    assert.ok(JSON.stringify(await get(t, A, '/api/export')).includes('"rokUrodzenia":1990'));
    // profil nie wycieka do /api/me
    assert.ok(!JSON.stringify(await get(t, A, '/api/me')).includes('rokUrodzenia'));
  } finally { await t.stop(); }
});

test('profil: serwer sprawdza kształt i zakresy; pola opcjonalne i null dozwolone', async () => {
  const t = await startApp();
  try {
    const A = (await t.login()).cookie;
    assert.equal((await put(t, A, 'settings', [profil({})])).status, 200, 'pusty profil (ankieta pominięta)');
    assert.equal((await put(t, A, 'settings', [profil({ plec: 'k', wzrost: null, wagaDocelowa: null })])).status, 200);
    for (const zly of [{ plec: 'x' }, { rokUrodzenia: 1800 }, { rokUrodzenia: 1990.5 }, { wzrost: 20 }, { waga: 900 }, { praca: 'lezaca' }, { treningi: -1 },
      { cel: 'masa' }, { tempo: 5 }, { nieznane: 1 }, 'tekst', [1, 2]]) {
      const r = await put(t, A, 'settings', [profil(zly)]);
      assert.equal(r.status, 400, JSON.stringify(zly));
    }
    // inne ustawienia nadal przyjmują dowolny JSON, a nagrobek profilu przechodzi bez wartości
    assert.equal((await put(t, A, 'settings', [{ id: 'ulubione', _ts: 5, value: [{ dowolne: true }] }])).status, 200);
    assert.equal((await put(t, A, 'settings', [{ id: 'profil', _ts: Date.now() + 5, deleted: true }])).status, 200);
  } finally { await t.stop(); }
});

test('odczyt „woda” (ml, suma dnia) – przyjmowany i rozdzielony między kontami', async () => {
  const t = await startApp();
  try {
    const A = (await t.login()).cookie;
    const B = (await t.register('Bartek')).cookie;
    const r = await put(t, A, 'readings', [{ id: 'r-2026-12-02-woda', _ts: 1, date: '2026-12-02', rodzaj: 'woda', wartosc: 750, at: null, zrodlo: 'reczny' }]);
    assert.equal(r.status, 200);
    assert.equal((await get(t, A, '/api/readings')).items[0].wartosc, 750);
    assert.deepEqual((await get(t, B, '/api/readings')).items, []);
    assert.equal((await put(t, A, 'readings', [{ id: 'x', _ts: 1, date: '2026-12-02', rodzaj: 'sok', wartosc: 1 }])).status, 400);
  } finally { await t.stop(); }
});
