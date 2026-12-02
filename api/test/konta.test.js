// OpenFIT 2.0 – wiele kont: rejestracja, izolacja danych, administrator, reset hasła,
// usunięcie konta, widoczność źródeł (owner/all).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startApp } from './helpers.js';
import { searchAll, barcodeAll } from '../sources/registry.js';

const entry = (id, name, kcal) => ({ id, _ts: Date.now(), date: '2026-12-02', meal: 'obiad', src: 'wlasne', productId: 'c-' + id, name, qty: 100, unit: 'g', grams: 100,
  na100: { kcal, bialko: 1, tluszcz: 1, wegle: 1 }, wartosci: { kcal, bialko: 1, tluszcz: 1, wegle: 1 } });
const put = (t, cookie, coll, items) => t.api(`/api/${coll}`, { method: 'PUT', headers: { Cookie: cookie }, body: JSON.stringify({ items }) });
const get = async (t, cookie, p) => (await t.api(p, { headers: { Cookie: cookie } })).json();

test('pierwsze konto przez rejestrację = właściciel + admin; kolejne – zwykłe', async () => {
  const t = await startApp({ password: null });
  try {
    assert.equal((await (await t.api('/api/auth/config')).json()).rejestracja, 'pierwsze-konto');
    const a = await t.register('Ania');
    assert.equal(a.r.status, 200);
    assert.deepEqual([a.body.user.owner, a.body.user.admin], [true, true]);
    const b = await t.register('Bartek', undefined, { email: 'Bartek@Example.com' });
    assert.deepEqual([b.body.user.owner, b.body.user.admin, b.body.user.email], [false, false, 'bartek@example.com']);
    assert.equal((await (await t.api('/api/auth/config')).json()).rejestracja, 'otwarta');
    // nazwa zajęta bez względu na wielkość liter; e-mail zajęty; słabe hasło; @ w nazwie
    assert.equal((await t.register('ANIA')).r.status, 409);
    assert.equal((await t.register('Cezary', undefined, { email: 'bartek@example.com' })).r.status, 409);
    assert.equal((await t.register('Darek', 'krotkie')).r.status, 400);
    assert.equal((await t.register('e@mail', 'dlugie-haslo-12345')).r.status, 400);
    // logowanie nazwą i e-mailem
    for (const identifier of ['bartek', 'BARTEK@example.com']) {
      const r = await t.api('/api/login', { method: 'POST', body: JSON.stringify({ identifier, password: 'haslo-konta-Bartek-2026' }) });
      assert.equal(r.status, 200, identifier);
    }
    // bez identyfikatora przy wielu kontach – nie
    assert.equal((await t.api('/api/login', { method: 'POST', body: JSON.stringify({ password: 'haslo-konta-Bartek-2026' }) })).status, 401);
  } finally { await t.stop(); }
});

test('IZOLACJA: każde konto widzi tylko swój dziennik, własne produkty, przepisy, cele, odczyty, ustawienia, eksport', async () => {
  const t = await startApp();
  try {
    const A = (await t.login()).cookie;
    const B = (await t.register('Bartek')).cookie;
    // to samo id rekordu na dwóch kontach – dwa różne rekordy
    await put(t, A, 'diary', [entry('wspolne-id', 'Obiad A', 500)]);
    await put(t, B, 'diary', [entry('wspolne-id', 'Obiad B', 900)]);
    await put(t, A, 'custom', [{ id: 'p1', _ts: 1, nazwa: 'Sekretna owsianka Ani', ean: '5901111111119', na100: { kcal: 100, bialko: 1, tluszcz: 1, wegle: 1 } }]);
    await put(t, A, 'recipes', [{ id: 'r1', _ts: 1, nazwa: 'Przepis Ani', porcje: 2, skladniki: [] }]);
    await put(t, A, 'targets', [{ id: 'domyslny', _ts: 1, kcal: 2000 }]);
    await put(t, A, 'readings', [{ id: 'w1', _ts: 1, date: '2026-12-02', rodzaj: 'waga', wartosc: 61 }]);
    await put(t, A, 'settings', [{ id: 'asystent', _ts: 1, value: { dailyLimit: 5 } }]);

    const dA = await get(t, A, '/api/diary?from=2026-12-02&to=2026-12-02');
    const dB = await get(t, B, '/api/diary?from=2026-12-02&to=2026-12-02');
    assert.deepEqual(dA.items.map(e => e.name), ['Obiad A']);
    assert.deepEqual(dB.items.map(e => e.name), ['Obiad B']);
    for (const c of ['custom', 'recipes', 'targets', 'readings', 'settings']) {
      assert.equal((await get(t, B, `/api/${c}`)).items.length, 0, `B widzi ${c} A`);
      assert.equal((await get(t, B, `/api/${c}?since=0`)).items.length, 0, `B widzi ${c} A (since)`);
      assert.equal((await get(t, A, `/api/${c}`)).items.length, 1);
    }
    // nadpisanie cudzego rekordu niemożliwe: B pisze rekord o id A → powstaje rekord B
    await put(t, B, 'custom', [{ id: 'p1', _ts: 99, nazwa: 'Podrzutka B', na100: { kcal: 1, bialko: 1, tluszcz: 1, wegle: 1 } }]);
    assert.equal((await get(t, A, '/api/custom')).items[0].nazwa, 'Sekretna owsianka Ani');
    // wyszukiwarka, skaner, karta produktu – własne produkty tylko właściciela konta
    assert.equal((await get(t, A, '/api/search?q=sekretna')).items[0]?.src, 'wlasne');
    assert.equal((await get(t, B, '/api/search?q=sekretna')).items.length, 0);
    assert.equal((await t.api('/api/barcode/5901111111119', { headers: { Cookie: B } })).status, 404);
    assert.equal((await t.api('/api/barcode/5901111111119', { headers: { Cookie: A } })).status, 200);
    assert.equal((await get(t, B, '/api/product/wlasne/p1')).nazwa, 'Podrzutka B', 'karta produktu: własny rekord B, nie A');
    assert.equal((await get(t, A, '/api/product/wlasne/p1')).nazwa, 'Sekretna owsianka Ani');
    // eksport
    const eB = await get(t, B, '/api/export');
    assert.equal(eB.konto.name, 'Bartek');
    assert.deepEqual([eB.diary.length, eB.custom.length, eB.recipes.length, eB.targets.length, eB.readings.length, eB.settings.length], [1, 1, 0, 0, 0, 0]);
    assert.ok(!JSON.stringify(eB).includes('Ani'));
    // sesja: wyloguj wszędzie B nie rusza A
    await t.api('/api/logout-all', { method: 'POST', headers: { Cookie: B } });
    assert.equal((await t.api('/api/me', { headers: { Cookie: A } })).status, 200);
    assert.equal((await t.api('/api/me', { headers: { Cookie: B } })).status, 401);
  } finally { await t.stop(); }
});

test('widoczność źródeł: owner – tylko właściciel (wyszukiwarka, skaner, karta, źródła, wywołanie bez konta jak w asystencie); all – wszyscy', async () => {
  const t = await startApp();
  try {
    const mf = path.join(t.sourcesDir, 'atrapa-adapter', 'manifest.json');
    const man = JSON.parse(fs.readFileSync(mf, 'utf8'));
    fs.writeFileSync(mf, JSON.stringify({ ...man, widocznosc: 'owner' }));
    await t.app.registry.refresh(true);
    const A = (await t.login()).cookie;
    const B = (await t.register('Bartek')).cookie;
    const has = items => items.some(p => p.src === 'atrapa-adapter');
    assert.ok(has((await get(t, A, '/api/search?q=jogurt')).items), 'właściciel widzi');
    assert.ok(!has((await get(t, B, '/api/search?q=jogurt')).items), 'inne konto nie widzi w wyszukiwarce');
    assert.equal((await get(t, A, '/api/barcode/5900000000152')).src, 'atrapa-adapter');
    assert.equal((await t.api('/api/barcode/5900000000152', { headers: { Cookie: B } })).status, 404, 'skaner');
    assert.equal((await t.api('/api/product/atrapa-adapter/1', { headers: { Cookie: B } })).status, 404, 'karta produktu');
    assert.ok(!(await get(t, B, '/api/sources')).items.some(s => s.id === 'atrapa-adapter'), 'lista źródeł');
    assert.equal((await get(t, A, '/api/sources')).items.find(s => s.id === 'atrapa-adapter').widocznosc, 'owner');
    // asystent (F) woła searchAll/barcodeAll – bez `user` i z kontem zwykłym nie widzi źródła 'owner'
    assert.ok(!has(await searchAll(t.app.registry, 'jogurt')));
    assert.ok(!has(await searchAll(t.app.registry, 'jogurt', { user: { id: 'x', owner: false } })));
    assert.equal(await barcodeAll(t.app.registry, '5900000000152', { user: { id: 'x', owner: false } }), null);
    assert.ok(has(await searchAll(t.app.registry, 'jogurt', { user: { id: 'x', owner: true } })));
    // all (domyślnie) – wszyscy
    fs.writeFileSync(mf, JSON.stringify({ ...man, widocznosc: 'all' }));
    await t.app.registry.refresh(true);
    assert.ok(has((await get(t, B, '/api/search?q=jogurt')).items));
  } finally { await t.stop(); }
});

test('INVITE_ONLY: rejestracja tylko z kodem od administratora; kod jednorazowy', async () => {
  const t = await startApp({ inviteOnly: true });
  try {
    assert.equal((await (await t.api('/api/auth/config')).json()).rejestracja, 'zaproszenia');
    assert.equal((await t.register('Bez-kodu')).r.status, 403);
    const A = (await t.login()).cookie;
    const { code } = await (await t.api('/api/admin/invites', { method: 'POST', headers: { Cookie: A }, body: '{"note":"dla Bartka"}' })).json();
    assert.match(code, /^[0-9A-F]{16}$/);
    assert.equal((await t.register('Bartek', undefined, { code: code.toLowerCase() })).r.status, 200);
    assert.equal((await t.register('Cezary', undefined, { code })).r.status, 403, 'drugi raz ten sam kod');
    const inv = await get(t, A, '/api/admin/invites');
    assert.equal(inv.items[0].usedByName, 'Bartek');
  } finally { await t.stop(); }
});

test('FIRST_USER_WEB=0 (domyślnie w env): pusta instancja nie przyjmuje rejestracji z sieci', async () => {
  const t = await startApp({ password: null, firstUserWeb: false });
  try {
    assert.equal((await (await t.api('/api/auth/config')).json()).rejestracja, 'zamknieta');
    assert.equal((await t.register('Obcy')).r.status, 403);
    await t.app.auth.scriptSetPassword('wlasciciel', 'haslo-wlasciciela-2026-x');
    assert.equal((await t.register('Bartek')).r.status, 200);
    assert.equal((await t.register('Bartek2')).body.user.owner, false);
  } finally { await t.stop(); }
});

test('REGISTRATION=0: rejestracja zamknięta (pierwsze konto zawsze możliwe)', async () => {
  const t = await startApp({ registrationOpen: false, password: null });
  try {
    assert.equal((await t.register('Pierwszy')).r.status, 200);
    assert.equal((await t.register('Drugi')).r.status, 403);
  } finally { await t.stop(); }
});

test('reset hasła kodem od administratora (jak w Gym): stare hasło i sesje znikają, kod jednorazowy', async () => {
  const t = await startApp();
  try {
    const A = (await t.login()).cookie;
    const { cookie: B, body } = await t.register('Bartek');
    const res = await (await t.api(`/api/admin/users/${body.user.id}/password-reset`, { method: 'POST', headers: { Cookie: A } })).json();
    assert.match(res.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal((await t.api('/api/me', { headers: { Cookie: B } })).status, 401, 'sesje konta zakończone');
    assert.equal((await t.login('haslo-konta-Bartek-2026', 'Bartek')).r.status, 401, 'stare hasło nie działa');
    const redeem = code => t.api('/api/password-reset', { method: 'POST', body: JSON.stringify({ identifier: 'bartek', code, next: 'nowe-haslo-bartka-2026' }) });
    assert.equal((await redeem('AAAA-BBBB-CCCC')).status, 400);
    assert.equal((await redeem(res.code.toLowerCase())).status, 200);
    assert.equal((await redeem(res.code)).status, 400, 'jednorazowy');
    assert.equal((await t.login('nowe-haslo-bartka-2026', 'Bartek')).r.status, 200);
    // administratora nie resetuje się kodem; zwykłe konto nie ma dostępu
    const me = await get(t, A, '/api/me');
    assert.equal((await t.api(`/api/admin/users/${me.id}/password-reset`, { method: 'POST', headers: { Cookie: A } })).status, 400);
  } finally { await t.stop(); }
});

test('„Nie pamiętam hasła” mailem (SMTP): kod przychodzi, odpowiedź nie zdradza kont; bez SMTP → 503', async () => {
  const sent = [];
  const mailer = { async sendReset(m) { sent.push(m); } };
  const t = await startApp({ mailer });
  try {
    assert.equal((await (await t.api('/api/auth/config')).json()).resetMailem, true);
    await t.register('Bartek', undefined, { email: 'bartek@example.com' });
    const ask = identifier => t.api('/api/password-reset/request', { method: 'POST', body: JSON.stringify({ identifier }) });
    assert.equal((await ask('nie-ma-takiego')).status, 202);
    assert.equal(sent.length, 0);
    assert.equal((await ask('bartek@example.com')).status, 202);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'bartek@example.com');
    assert.ok(!JSON.stringify(sent[0]).includes('haslo'), 'w mailu nie ma hasła');
    // prośba mailowa NIE odbiera starego hasła (mógł poprosić ktoś obcy)
    assert.equal((await t.login('haslo-konta-Bartek-2026', 'Bartek')).r.status, 200);
    const r = await t.api('/api/password-reset', { method: 'POST', body: JSON.stringify({ identifier: 'Bartek', code: sent[0].code, next: 'haslo-z-maila-2026-x' }) });
    assert.equal(r.status, 200);
    assert.equal((await t.login('haslo-z-maila-2026-x', 'Bartek')).r.status, 200);
  } finally { await t.stop(); }
  const t2 = await startApp();
  try { assert.equal((await t2.api('/api/password-reset/request', { method: 'POST', body: '{"identifier":"x"}' })).status, 503); } finally { await t2.stop(); }
});

test('usunięcie własnego konta: potwierdzenie nazwą + hasło, dane znikają; właściciel nie odejdzie, gdy są inne konta', async () => {
  const t = await startApp();
  try {
    const A = (await t.login()).cookie;
    const { cookie: B, body } = await t.register('Bartek');
    await put(t, B, 'diary', [entry('e1', 'Obiad B', 900)]);
    const del = (c, b) => t.api('/api/account/delete', { method: 'POST', headers: { Cookie: c }, body: JSON.stringify(b) });
    assert.equal((await del(B, { name: 'bartek', password: 'haslo-konta-Bartek-2026' })).status, 400, 'nazwa dokładnie');
    assert.equal((await del(B, { name: 'Bartek', password: 'zle-haslo-xxxxxx' })).status, 400);
    assert.equal((await del(B, { name: 'Bartek', password: 'haslo-konta-Bartek-2026' })).status, 204);
    assert.equal(t.app.db.prepare('SELECT COUNT(*) n FROM entries WHERE user_id = ?').get(body.user.id).n, 0, 'dziennik usunięty');
    assert.equal(t.app.db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id = ?').get(body.user.id).n, 0);
    assert.equal((await t.login('haslo-konta-Bartek-2026', 'Bartek')).r.status, 401);
    await t.register('Cezary');
    assert.equal((await del(A, { name: 'wlasciciel', password: 'testowe-haslo-wlasciciela-42' })).status, 409);
  } finally { await t.stop(); }
});

test('administrator: lista kont, wyłączenie (sesje kończą się, logowanie 403), usunięcie konta', async () => {
  const t = await startApp();
  try {
    const A = (await t.login()).cookie;
    const { cookie: B, body } = await t.register('Bartek');
    const list = await get(t, A, '/api/admin/users');
    assert.deepEqual(list.items.map(u => [u.name, u.owner]), [['wlasciciel', true], ['Bartek', false]]);
    assert.ok(!JSON.stringify(list).includes('password_hash'));
    await t.api(`/api/admin/users/${body.user.id}/disable`, { method: 'POST', headers: { Cookie: A }, body: '{"disabled":true}' });
    assert.equal((await t.api('/api/me', { headers: { Cookie: B } })).status, 401);
    assert.equal((await t.login('haslo-konta-Bartek-2026', 'Bartek')).r.status, 403);
    assert.equal((await t.api(`/api/admin/users/${body.user.id}`, { method: 'DELETE', headers: { Cookie: A } })).status, 204);
    assert.equal((await get(t, A, '/api/admin/users')).items.length, 1);
  } finally { await t.stop(); }
});

test('blokada po 10 złych hasłach dotyczy tylko tego konta', async () => {
  const t = await startApp();
  try {
    await t.register('Bartek');
    for (let i = 0; i < 10; i++) await t.login('zle-haslo-numer-' + i, 'Bartek');
    assert.equal((await t.login('haslo-konta-Bartek-2026', 'Bartek')).r.status, 429);
    assert.equal((await t.login()).r.status, 200, 'właściciel loguje się normalnie');
  } finally { await t.stop(); }
});

test('LEGAL: rejestracja wymaga akceptacji dokumentów w bieżącej wersji', async () => {
  const t = await startApp({ legal: { version: '2026-12-02' } });
  try {
    assert.deepEqual((await (await t.api('/api/auth/config')).json()).dokumenty, { wersja: '2026-12-02' });
    assert.equal((await t.register('Bartek')).r.status, 400);
    assert.equal((await t.register('Bartek', undefined, { legal: { v: '2026-12-02', terms: true, health: true } })).r.status, 200);
  } finally { await t.stop(); }
});

test('limit rejestracji z jednego adresu: 10 na godzinę', async () => {
  const t = await startApp();
  try {
    let last;
    for (let i = 0; i < 11; i++) last = await t.register('masowe' + i);
    assert.equal(last.r.status, 429);
  } finally { await t.stop(); }
});
