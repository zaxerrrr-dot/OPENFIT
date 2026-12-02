// Kontrakt 2.4.0: nazwa aplikacji w jednym miejscu, komunikaty API po angielsku dla Accept-Language: en, język konta
// (rekord „jezyk” kolekcji settings: 401 bez sesji, izolacja kont, walidacja), e-mail resetu i asystent w języku użytkownika.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp } from './helpers.js';
import { tr, headerLang, userLang } from '../lib/i18n.js';
import { EN } from '../lib/i18n-en.js';
import { APP_NAME, APP_ID } from '../lib/app.js';
import { resetMail } from '../lib/mail.js';
import { requestParams, SYSTEM_PROMPT, langNote } from '../assistant/parse-meal.js';

const api = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const put = (t, cookie, items, headers = {}) => t.api('/api/settings', { method: 'PUT', headers: { ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: JSON.stringify({ items }) });
const get = async (t, cookie, p) => (await t.api(p, { headers: { Cookie: cookie } })).json();
const jezyk = (value, ts = Date.now()) => ({ id: 'jezyk', _ts: ts, value });
const PL = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;

test('nazwa aplikacji: api/config/app.json = frontend/app.config.json, bez starej nazwy w kodzie API', () => {
  const front = JSON.parse(fs.readFileSync(path.join(api, '..', 'frontend', 'app.config.json'), 'utf8'));
  assert.equal(APP_NAME, 'OpenFIT');
  assert.equal(front.name, APP_NAME);
  assert.equal(front.brand + front.suffix, APP_NAME);
  assert.match(APP_ID, /^[a-z0-9-]+$/);
  assert.ok(SYSTEM_PROMPT.includes(APP_NAME) && !SYSTEM_PROMPT.includes('{app}'));
});

test('każdy komunikat dla użytkownika w kodzie API ma wersję angielską', () => {
  const files = [];
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'test' || e.name === 'e2e' || e.name === 'fixtures' || e.name === 'quality' || e.name === 'scripts') continue;
    const p = path.join(d, e.name);
    // mcp/tools.js i mcp/limits.js: wyniki narzędzi czyta model (Claude / ChatGPT), nie użytkownik – zostają po polsku
    if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js') && e.name !== 'i18n-en.js' && !/mcp\/(tools|limits)\.js$/.test(p)) files.push(p);
  } };
  for (const d of ['lib', 'assistant', 'mcp']) walk(path.join(api, d));
  files.push(path.join(api, 'server.js'));
  const found = new Set();
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    // HttpError(status, 'kod', 'Tekst…'), message: 'Tekst…', error: 'Tekst…' (ekran zgody), wpisy map MESSAGES / POLICY_MSG
    for (const m of src.matchAll(/HttpError\(\s*\d+\s*,\s*'[^']*'\s*,\s*'((?:[^'\\]|\\.)+)'/g)) found.add(m[1]);
    for (const m of src.matchAll(/\b(?:message|error):\s*'((?:[^'\\]|\\.)+)'/g)) if (PL.test(m[1]) || / /.test(m[1])) found.add(m[1]);
    for (const block of src.matchAll(/const (?:MESSAGES|POLICY_MSG) = \{([\s\S]*?)\n\};/g)) for (const m of block[1].matchAll(/:\s*'((?:[^'\\]|\\.)+)'/g)) found.add(m[1]);
  }
  assert.ok(found.size > 60, `znaleziono ${found.size} komunikatów`);
  const brak = [...found].filter(s => !/^[\x20-\x7e]+$/.test(s) || PL.test(s) ? tr('en', s) === s : false);
  assert.deepEqual(brak, []);
  // tłumaczenia nie zawierają polskich znaków ani starej nazwy
  for (const [k, v] of Object.entries(EN)) assert.ok(!PL.test(v) && !/Habcore FIT/.test(v), k);
});

test('tr / Accept-Language: wzorce z liczbami, nieznany tekst bez zmian, wybór języka z nagłówka', () => {
  assert.equal(tr('en', 'Rekord 3: zła data'), 'Record 3: bad date');
  assert.equal(tr('en', 'Rekord 0: profil: nieznane pole x'), 'Record 0: profil: unknown field x');
  assert.equal(tr('en', 'Coś zupełnie innego'), 'Coś zupełnie innego');
  assert.equal(tr('pl', 'Nie znaleziono.'), 'Nie znaleziono.');
  assert.equal(headerLang('en-US,en;q=0.9,pl;q=0.8'), 'en');
  assert.equal(headerLang('pl-PL,pl;q=0.9,en;q=0.8'), 'pl');
  assert.equal(headerLang('de-DE,de;q=0.9,en;q=0.5'), 'en');
  assert.equal(headerLang('de'), null);
  assert.equal(headerLang('*'), null);
  assert.equal(headerLang(undefined), null);
});

test('komunikaty błędów: pl dla Accept-Language: pl, en dla en i dla każdego innego / braku nagłówka (kod błędu ten sam)', async () => {
  const t = await startApp();
  try {
    for (const h of ['de-DE,de;q=0.9', '*', 'fr']) {
      const inny = await (await t.api('/api/register', { method: 'POST', body: JSON.stringify({ name: 'Ala', password: 'x' }), headers: { 'Accept-Language': h } })).json();
      assert.ok(!PL.test(inny.message), 'język spoza pl/en → angielski: ' + inny.message);
    }
    const body = JSON.stringify({ name: 'ala@x', password: 'bardzo-dlugie-haslo-2026' });
    const pl = await (await t.api('/api/register', { method: 'POST', body })).json();
    const en = await (await t.api('/api/register', { method: 'POST', body, headers: { 'Accept-Language': 'en' } })).json();
    assert.equal(pl.error, 'zla-nazwa'); assert.equal(en.error, 'zla-nazwa');
    assert.match(pl.message, /Nazwa nie może zawierać/);
    assert.match(en.message, /^The name can’t contain “@”/);
    const krotkie = await (await t.api('/api/register', { method: 'POST', body: JSON.stringify({ name: 'Ala', password: 'x' }), headers: { 'Accept-Language': 'en-GB,en;q=0.9' } })).json();
    assert.equal(krotkie.message, 'The password must be at least 12 characters long.');
    // 401 dalej bez treści w obu językach
    const r = await t.api('/api/diary', { headers: { 'Accept-Language': 'en' } });
    assert.equal(r.status, 401); assert.equal((await r.text()).length, 0);
    // trasa zalogowana + moduł asystenta (własne send)
    const A = (await t.login()).cookie;
    const zly = await t.api('/api/barcode/abc', { headers: { Cookie: A, 'Accept-Language': 'en' } });
    assert.equal(zly.status, 400); assert.equal((await zly.json()).message, 'That barcode is not valid.');
    const as = await t.api('/api/assistant/parse-meal', { method: 'POST', headers: { Cookie: A, 'Accept-Language': 'en' }, body: JSON.stringify({ text: '' }) });
    assert.equal(as.status, 400); assert.equal((await as.json()).message, 'The text field: 1–1000 characters.');
    const zlyRekord = await put(t, A, [{ id: 'jezyk', _ts: 1, value: 'de' }], { 'Accept-Language': 'en' });
    assert.equal((await zlyRekord.json()).message, 'Record 0: jezyk: pl or en');
  } finally { await t.stop(); }
});

test('język konta (settings „jezyk”): bez sesji 401 z pustą treścią', async () => {
  const t = await startApp();
  try {
    for (const r of [await t.api('/api/settings'), await put(t, null, [jezyk('en')])]) {
      assert.equal(r.status, 401);
      assert.equal((await r.text()).length, 0);
    }
  } finally { await t.stop(); }
});

test('język konta: IZOLACJA – każde konto ma własny język; walidacja pl|en', async () => {
  const t = await startApp();
  try {
    const A = (await t.login()).cookie;
    const reg = await t.register('Bartek');
    const B = reg.cookie;
    assert.equal((await put(t, A, [jezyk('en')])).status, 200);
    assert.deepEqual((await get(t, B, '/api/settings')).items, [], 'konto B nie widzi ustawienia A');
    assert.equal((await put(t, B, [jezyk('pl')])).status, 200);
    assert.equal((await get(t, A, '/api/settings')).items.find(x => x.id === 'jezyk').value, 'en');
    assert.equal((await get(t, B, '/api/settings')).items.find(x => x.id === 'jezyk').value, 'pl');
    const idA = (await get(t, A, '/api/me')).id, idB = (await get(t, B, '/api/me')).id;
    assert.equal(userLang(t.app.db, idA), 'en'); assert.equal(userLang(t.app.db, idB), 'pl');
    assert.equal(userLang(t.app.db, 'nie-ma-takiego'), null);
    for (const zly of ['de', 'EN', '', null, 5, { l: 'en' }]) assert.equal((await put(t, A, [jezyk(zly)])).status, 400, JSON.stringify(zly));
    // nagrobek przechodzi i czyści język konta
    assert.equal((await put(t, A, [{ id: 'jezyk', _ts: Date.now() + 5, deleted: true }])).status, 200);
    assert.equal(userLang(t.app.db, idA), null);
  } finally { await t.stop(); }
});

test('e-mail resetu: w języku konta, a bez ustawienia – w języku żądania; treść bez starej nazwy', async () => {
  const sent = [];
  const t = await startApp({ mailer: { async sendReset(m) { sent.push(m); } } });
  try {
    const ala = await t.register('Ala', undefined, { email: 'ala@example.com' });
    const ola = await t.register('Ola', undefined, { email: 'ola@example.com' });
    assert.equal(ala.r.status, 200); assert.equal(ola.r.status, 200);
    const ask = (identifier, lang) => t.api('/api/password-reset/request', { method: 'POST', body: JSON.stringify({ identifier }), headers: lang ? { 'Accept-Language': lang } : {} });
    let r = await ask('Ala'); assert.equal(r.status, 202);
    assert.match((await r.json()).message, /wysłaliśmy/);
    assert.equal(sent.at(-1).lang, 'pl');
    r = await ask('Ala', 'en'); assert.equal((await r.json()).message, 'If the account has this address, we’ve sent a code to it.');
    assert.equal(sent.at(-1).lang, 'en', 'konto bez ustawienia → język żądania');
    assert.equal((await put(t, ola.cookie, [jezyk('en')])).status, 200);
    await ask('Ola', 'pl');
    assert.equal(sent.at(-1).to, 'ola@example.com'); assert.equal(sent.at(-1).lang, 'en', 'język konta wygrywa z żądaniem');
  } finally { await t.stop(); }
  const d = { name: 'Ola', code: 'ABCD-EFGH', minutes: 60, url: 'https://example.com/fit/' };
  const pl = resetMail('pl', d), en = resetMail('en', d), inny = resetMail('xx', d);
  assert.match(pl.subject, /^OpenFIT – kod/); assert.match(en.subject, /^OpenFIT – your password reset code$/);
  assert.ok(en.text.includes('Code: ABCD-EFGH') && en.text.includes('Valid for 60 min') && en.text.includes(d.url) && !PL.test(en.text));
  assert.ok(pl.text.includes('Kod: ABCD-EFGH'));
  assert.equal(inny.subject, en.subject, 'nieznany język → angielski');
  for (const m of [pl, en]) assert.ok(!/Habcore FIT/.test(m.subject + m.text));
});

test('asystent: po polsku prompt bez dodatków; po angielsku drugi blok systemu za buforowanym prefiksem', () => {
  const cfg = { model: 'claude-opus-5-5', effort: 'low', webDomains: 'wszystkie' };
  const pl = requestParams(cfg, [], {}), en = requestParams(cfg, [], { lang: 'en' });
  assert.equal(pl.system.length, 1);
  assert.equal(en.system.length, 2);
  assert.equal(en.system[0].text, pl.system[0].text, 'wspólny, buforowany prefiks');
  assert.deepEqual(en.system[0].cache_control, { type: 'ephemeral' });
  assert.equal(en.system[1].cache_control, undefined);
  assert.match(en.system[1].text, /po angielsku/);
  assert.equal(langNote('pl'), null); assert.equal(langNote('xx'), null);
});

test('asystent (atrapa Claude): Accept-Language: en dochodzi do zapytania, pl nie zmienia ładunku', async () => {
  const prev = process.env.HABCORE_FIT_AI_ATRAPA;
  process.env.HABCORE_FIT_AI_ATRAPA = '1';
  const t = await startApp();
  try {
    const H = { Cookie: (await t.login()).cookie };
    const fx = await import('../assistant/fixture.js');
    const ask = lang => t.api('/api/assistant/parse-meal', { method: 'POST', headers: { ...H, ...(lang ? { 'Accept-Language': lang } : {}) }, body: JSON.stringify({ text: '100 g kurczak pierś' }) });
    assert.equal((await ask('en')).status, 200);
    assert.equal(fx.lastFixtureClient.calls[0].system.length, 2);
    assert.match(fx.lastFixtureClient.calls[0].system[1].text, /English/);
    assert.equal((await ask()).status, 200);
    assert.equal(fx.lastFixtureClient.calls[0].system.length, 1);
  } finally {
    await t.stop();
    if (prev === undefined) delete process.env.HABCORE_FIT_AI_ATRAPA; else process.env.HABCORE_FIT_AI_ATRAPA = prev;
  }
});
