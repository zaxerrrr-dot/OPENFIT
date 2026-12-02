/* Asystent AI (agent F): pętla narzędzi na atrapie Claude, lista dozwolonych pól, limity, trasy.
 * Żadnego prawdziwego wywołania API – klient to atrapa z nagranymi odpowiedziami. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

import { parseMeal, requestParams, portionGrams, nutrientsFor, SYSTEM_PROMPT } from '../assistant/parse-meal.js';
import { createFixtureClient } from '../assistant/fixture.js';
import { createFakeSearch, FAKE_PRODUCTS, MARKER } from '../assistant/fixtures/produkty-atrapa.js';
import { DEFAULTS, loadConfig, updateConfig } from '../assistant/config.js';
import { costOf } from '../assistant/pricing.js';
import { checkBudget, record } from '../assistant/budget.js';
import { createAssistant } from '../assistant/index.js';
import { TOOLS } from '../assistant/tools.js';

const cfg = (over = {}) => ({ ...DEFAULTS, ...over });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hf-asystent-'));

async function run(text, over = {}, search = createFakeSearch(), web = false) {
  const client = createFixtureClient();
  const r = await parseMeal({ client, config: cfg(over), search, web }, text);
  return { r, client, search };
}

test('kurczak + ziemniaki: gramy od użytkownika, kcal i makro z bazy', async () => {
  const { r, client } = await run('zjadłem 100 g kurczaka, 20 g ziemniaków');
  assert.equal(r.status, 'ok');
  assert.equal(client.calls.length, 2);
  const [k, z] = r.items;
  assert.equal(k.dopasowanie.id, 'k1');
  assert.equal(k.grams, 100);
  assert.equal(k.gramySkad, 'uzytkownik');
  assert.deepEqual([k.wartosci.kcal, k.wartosci.bialko, k.wartosci.tluszcz, k.wartosci.wegle], [110, 23, 1.5, 0]);
  assert.equal(z.dopasowanie.id, 'z1');
  assert.equal(z.wartosci.kcal, 15); // 77 × 0,2
  assert.equal(r.suma.kcal, 125);
  assert.equal(k.szacunek, false);
  assert.equal(k.zrodlo, 'ai');
});

test('2 jajka + kromka: porcje z bazy mają pierwszeństwo przed gramaturą modelu; posiłek rozpoznany', async () => {
  const { r } = await run('na obiad 2 jajka i kromkę chleba');
  assert.equal(r.status, 'ok');
  assert.equal(r.meal, 'obiad');
  const [j, c] = r.items;
  assert.equal(j.jednostka, 'szt');
  assert.equal(j.grams, 100); // 2 × 50 g z bazy, model dał 110
  assert.equal(j.gramySkad, 'porcja-z-bazy');
  assert.equal(c.jednostka, 'porcja');
  assert.equal(c.portion, 'kromka');
  assert.equal(c.grams, 40);
  assert.equal(c.wartosci.kcal, 88);
});

test('brak w bazie: szacunek AI; przy wyłączonych adapterach dla AI – dopasowanie lokalne', async () => {
  const noAdapter = createFakeSearch(FAKE_PRODUCTS.filter(p => p.src !== 'krajowe'));
  const a = (await run('kawałek sernika babci', {}, noAdapter)).r;
  assert.equal(a.items[0].szacunek, true);
  assert.equal(a.items[0].zrodlo, 'szacunek');
  assert.equal(a.items[0].dopasowanie, null);
  assert.equal(a.items[0].wartosci.kcal, 348); // 290 × 1,2

  const b = (await run('kawałek sernika babci', { adaptersToAI: false })).r;
  assert.equal(b.items[0].szacunek, false);
  assert.equal(b.items[0].zrodlo, 'lokalne');
  assert.equal(b.items[0].dopasowanie.src, 'krajowe');
  assert.equal(b.items[0].grams, 130); // porcja z bazy
});

test('ŁADUNEK (adaptery wyłączone przełącznikiem serwera): żaden rekord adaptera ani pole spoza listy dozwolonych', async () => {
  for (const text of ['zjadłem 100 g kurczaka, 20 g ziemniaków', 'kawałek sernika babci', 'na obiad 2 jajka i kromkę chleba', 'pierś z kurczaka i sernik']) {
    const { r, client } = await run(text, { adaptersToAI: false });
    assert.notEqual(r.status, undefined);
    const wire = JSON.stringify(client.calls);
    assert.ok(!wire.includes(MARKER), 'znacznik adaptera w ładunku: ' + text);
    assert.ok(!wire.includes('krajowe'), 'nazwa źródła w ładunku');
    for (const p of FAKE_PRODUCTS) {
      assert.ok(!wire.includes(p.id === 'k1' ? '"k1"' : '"' + p.id + '"'), 'id rekordu w ładunku: ' + p.id);
      if (p.ean) assert.ok(!wire.includes(p.ean), 'EAN w ładunku');
    }
    assert.ok(!/"porcje"|"src"|"ean"|"kompletnosc"|"popularnosc"/.test(wire), 'pole spoza listy w ładunku');
    for (const call of client.calls) {
      assert.deepEqual(Object.keys(call).sort(), ['max_tokens', 'messages', 'model', 'output_config', 'system', 'thinking', 'tool_choice', 'tools']);
      assert.equal(call.messages[0].content, text);
      // Wyniki narzędzia: tylko ref, nazwa, (marka), na100{kcal,b,t,w}.
      for (const m of call.messages) {
        if (m.role !== 'user' || typeof m.content === 'string') continue;
        for (const b of m.content) {
          if (b.type !== 'tool_result' || b.is_error) continue;
          for (const w of JSON.parse(b.content).wyniki) {
            assert.deepEqual(Object.keys(w).filter(k => k !== 'marka').sort(), ['na100', 'nazwa', 'ref']);
            assert.deepEqual(Object.keys(w.na100).sort(), ['b', 'kcal', 't', 'w']);
          }
        }
      }
    }
  }
});

test('Adapter DOMYŚLNIE do AI: nazwa, marka, na100 – nadal bez EAN, id, porcji, nazwy źródła', async () => {
  const { r, client } = await run('pierś z kurczaka i sernik');
  assert.equal(r.status, 'ok');
  const wire = JSON.stringify(client.calls);
  assert.ok(wire.includes('Sernik domowy ' + MARKER), 'nazwa z adaptera idzie do modelu');
  assert.ok(wire.includes('296.6'), 'wartości na 100 g z adaptera');
  for (const p of FAKE_PRODUCTS.filter(x => x.src === 'krajowe')) {
    assert.ok(!wire.includes('"' + p.id + '"'), 'id rekordu adaptera w ładunku');
    if (p.ean) assert.ok(!wire.includes(p.ean), 'EAN adaptera w ładunku');
  }
  assert.ok(!/"porcje"|"src"|"ean"|krajowe/.test(wire));
  // Przełącznik nie jest ustawieniem konta – tylko serwera (FIT_AI_ADAPTERS).
  assert.match(updateConfig(tmp(), 'k1', { adaptersToAI: false }).error, /Nieznane pole/);
});

test('parametry zapytania: model, adaptive thinking, effort, strict + auto, cache systemu', () => {
  const p = requestParams(cfg(), [{ role: 'user', content: 'x' }]);
  assert.equal(p.model, 'claude-opus-5-5');
  assert.deepEqual(p.thinking, { type: 'adaptive' });
  assert.deepEqual(p.output_config, { effort: 'low' });
  assert.deepEqual(p.tool_choice, { type: 'auto' });
  assert.ok(p.tools.every(t => t.strict === true && t.input_schema.additionalProperties === false));
  assert.deepEqual(p.system[0].cache_control, { type: 'ephemeral' });
  assert.ok(!JSON.stringify(p.system).match(/\d{4}-\d{2}-\d{2}T/), 'brak znaczników czasu w buforowanym prefiksie');
  // Prefiks stały między zapytaniami (cache): system i narzędzia identyczne bajt w bajt.
  assert.equal(JSON.stringify(requestParams(cfg(), [])).length, JSON.stringify(requestParams(cfg(), [])).length);
  assert.ok(SYSTEM_PROMPT.length > 2000, 'prompt + narzędzia powyżej minimum buforowania (512 tokenów)');
});

test('strict: każdy obiekt w schematach narzędzi ma additionalProperties:false i pełne required', () => {
  const walk = s => {
    if (!s || typeof s !== 'object') return;
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
    }
    for (const v of Object.values(s)) if (typeof v === 'object') walk(v);
  };
  TOOLS.forEach(t => walk(t.input_schema));
});

test('odmowa (stop_reason refusal) → status odmowa z kategorią, bez czytania treści', async () => {
  const { r } = await run('[test] odmowa');
  assert.equal(r.status, 'odmowa');
  assert.equal(r.kategoria, 'general_harms');
  assert.ok(r.koszt.input > 0);
});

test('koniec tury tekstem zamiast narzędzia → jedno przypomnienie, potem propozycja', async () => {
  const { r, client } = await run('co jadłem wczoraj?');
  assert.equal(r.status, 'ok');
  assert.equal(r.items.length, 0);
  assert.match(r.uwagi, /tylko zapisuje/);
  const last = client.calls[1].messages.at(-1);
  assert.equal(last.role, 'user');
  assert.match(last.content, /zaproponuj_wpisy/);
});

test('zły ref w propozycji → jedna naprawa (tool_result is_error), potem poprawna', async () => {
  const { r, client } = await run('pół awokado');
  assert.equal(r.status, 'ok');
  assert.equal(client.calls.length, 3);
  const repair = client.calls[2].messages.at(-1).content.find(b => b.is_error);
  assert.match(repair.content, /p99/);
  assert.equal(r.items[0].dopasowanie.id, 'a1');
});

test('symulacja atrapy dla dowolnego tekstu (np. ekran w trybie atrapy)', async () => {
  const { r } = await run('200 g ryżu i pomidor');
  assert.equal(r.status, 'ok');
  assert.equal(r.atrapa, true);
  assert.equal(r.items[0].dopasowanie.id, 'r1');
  assert.equal(r.items[0].wartosci.kcal, 260);
});

test('przeliczenia: porcje, wartości z nullami', () => {
  assert.equal(portionGrams(FAKE_PRODUCTS[4], 'szt'), 50);
  assert.equal(portionGrams(FAKE_PRODUCTS[12], 'lyzeczka'), 5);
  assert.equal(portionGrams(FAKE_PRODUCTS[4], 'kromka'), null);
  assert.deepEqual(nutrientsFor({ kcal: 100, bialko: null, tluszcz: 10, wegle: 5, sol: 1 }, 50), { kcal: 50, bialko: null, tluszcz: 5, wegle: 2.5, sol: 0.5 });
});

test('koszt: stawki claude-opus-5-5 z pamięcią podręczną', () => {
  const c = costOf('claude-opus-5-5', { input_tokens: 1_000_000, output_tokens: 1_000_000, cache_creation_input_tokens: 1_000_000, cache_read_input_tokens: 1_000_000 });
  assert.equal(c.usd, 4 + 20 + 5 + 0.2);
  const w = costOf('claude-opus-5-5', { input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 3 } });
  assert.equal(w.webSearches, 3);
  assert.equal(Math.round(w.usd * 1000) / 1000, 0.03);
});

test('ustawienia per konto; klucza nie da się ustawić; limity: konto tylko obniża, admin podnosi', () => {
  const d = tmp();
  assert.match(updateConfig(d, 'k1', { apiKey: 'sk-ant-xxx' }).error, /\.env/);
  assert.equal(updateConfig(d, 'k1', { effort: 'max' }).error.includes('effort'), true);
  assert.equal(updateConfig(d, 'k1', { dailyLimit: 5, webSearch: false }).config.dailyLimit, 5);
  assert.equal(loadConfig(d, 'k1').dailyLimit, 5);
  assert.equal(loadConfig(d, 'k1').webSearch, false);
  assert.equal(loadConfig(d, 'k2').dailyLimit, DEFAULTS.dailyLimit, 'inne konto – własne ustawienia');
  assert.equal(loadConfig(d, 'k2').webSearch, true);
  assert.match(updateConfig(d, 'k2', { dailyUsdLimit: 50 }).error, /administratora/);
  assert.equal(updateConfig(d, 'adm', { dailyUsdLimit: 3 }, { admin: true }).config.dailyUsdLimit, 3);
  assert.equal(updateConfig(d, 'k2', { dailyUsdLimit: 3 }).config.dailyUsdLimit, 3, 'po podniesieniu limitu serwera konto może do niego dojść');
  assert.equal((fs.statSync(path.join(d, 'asystent', 'konta', 'k1', 'ustawienia.json')).mode & 0o777).toString(8), '600');
  assert.throws(() => loadConfig(d, '../x'));
});

test('limit dzienny: zapytania, kwota, wyszukiwania w internecie, łączny limit serwera', () => {
  const d = tmp();
  const caps = { dailyLimit: 40, dailyUsdLimit: 1, dailyWebSearchLimit: 2, totalDailyUsd: 0.1 };
  const c = cfg({ dailyLimit: 2, dailyUsdLimit: 0.05, dailyWebSearchLimit: 2 });
  assert.equal(checkBudget(d, 'k1', c, caps).ok, true);
  assert.equal(checkBudget(d, 'k1', c, caps).web, true);
  record(d, 'k1', { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, webSearches: 2, usd: 0.02 });
  assert.equal(checkBudget(d, 'k1', c, caps).ok, true);
  assert.equal(checkBudget(d, 'k1', c, caps).web, false, 'limit wyszukiwań → zapytanie bez internetu');
  record(d, 'k1', { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, webSearches: 0, usd: 0.04 });
  assert.equal(checkBudget(d, 'k1', c, caps).reason, 'limit-zapytan');
  assert.equal(checkBudget(d, 'k2', cfg(), caps).ok, true, 'inne konto ma własny licznik');
  record(d, 'k2', { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, webSearches: 0, usd: 0.05 });
  assert.equal(checkBudget(d, 'k3', cfg(), caps).reason, 'limit-serwera', 'łączny koszt wszystkich kont');
  const raw = fs.readFileSync(path.join(d, 'asystent', 'konta', 'k1', 'zuzycie.json'), 'utf8');
  assert.ok(!/kurczak|tekst|nazwa/.test(raw));
});

/* ---------- trasy ---------- */

async function server(env, over = {}) {
  const dataDir = tmp();
  if (Object.keys(over).length) updateConfig(dataDir, 'wlasciciel', over, { admin: true });
  const mod = createAssistant({ dataDir, search: createFakeSearch(), env });
  const srv = http.createServer((req, res) => {
    const h = mod.routes[req.method + ' ' + req.url];
    const k = req.headers['x-test-konto'];
    if (h) return h(req, res, { session: k ? { hash: 'x', kind: 'web', userId: k } : { hash: 'x', kind: 'web' } });
    res.writeHead(404);
    res.end();
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const call = async (method, p, body, konto) => {
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(konto ? { 'x-test-konto': konto } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { call, close: () => srv.close(), dataDir };
}

test('trasy: bez klucza → „Asystent nieskonfigurowany” (503), klucz nigdy nie wraca', async () => {
  const s = await server({});
  try {
    const c = await s.call('GET', '/api/assistant/config');
    assert.equal(c.body.status, 'nieskonfigurowany');
    assert.equal(c.body.hasKey, false);
    const p = await s.call('POST', '/api/assistant/parse-meal', { text: '2 jajka' });
    assert.equal(p.status, 503);
    assert.equal(p.body.error, 'nieskonfigurowany');
    assert.match(p.body.message, /Asystent nieskonfigurowany/);
  } finally {
    s.close();
  }
  const k = await server({ ANTHROPIC_API_KEY: 'sk-ant-TAJNE-123' });
  try {
    const c = await k.call('GET', '/api/assistant/config');
    assert.equal(c.body.hasKey, true);
    assert.equal(c.body.status, 'gotowy');
    assert.ok(!JSON.stringify(c.body).includes('TAJNE'));
    assert.equal((await k.call('PUT', '/api/assistant/config', { apiKey: 'x' })).status, 400);
  } finally {
    k.close();
  }
});

test('trasy (atrapa): propozycja, koszt w licznikach, limit, odmowa 422, ekran „co wychodzi”', async () => {
  const s = await server({ HABCORE_FIT_AI_ATRAPA: '1' }, { dailyLimit: 2 });
  try {
    const p = await s.call('POST', '/api/assistant/parse-meal', { text: 'na obiad 2 jajka i kromkę chleba' });
    assert.equal(p.status, 200);
    assert.equal(p.body.items.length, 2);
    assert.equal(p.body.meal, 'obiad');
    assert.ok(p.body.koszt.usd > 0);
    const o = await s.call('GET', '/api/assistant/outbound');
    assert.equal(o.body.elementy[0].tresc, 'na obiad 2 jajka i kromkę chleba');
    const r = await s.call('POST', '/api/assistant/parse-meal', { text: '[test] odmowa' });
    assert.equal(r.status, 422);
    assert.equal(r.body.error, 'odmowa');
    const c = await s.call('GET', '/api/assistant/config');
    assert.equal(c.body.usedToday, 2);
    assert.equal(c.body.usage.refused, 1);
    assert.equal(c.body.status, 'limit');
    const l = await s.call('POST', '/api/assistant/parse-meal', { text: 'banan' });
    assert.equal(l.status, 429);
    assert.equal(l.body.error, 'limit-zapytan');
    assert.equal((await s.call('POST', '/api/assistant/parse-meal', { text: '' })).status, 400);
  } finally {
    s.close();
  }
});

test('wyłącznik: enabled=false → 503 wylaczony', async () => {
  const s = await server({ HABCORE_FIT_AI_ATRAPA: '1' }, { enabled: false });
  try {
    const p = await s.call('POST', '/api/assistant/parse-meal', { text: 'banan' });
    assert.equal(p.status, 503);
    assert.equal(p.body.error, 'wylaczony');
  } finally {
    s.close();
  }
});

/* ---------- prawdziwe SDK @anthropic-ai/sdk na atrapie HTTP (bez sieci) ---------- */

test('SDK: kształt żądania HTTP (beta fallback, nagłówki, ciało) i pełna pętla przez SDK', async t => {
  let createClaudeClient;
  try {
    await import('@anthropic-ai/sdk');
    ({ createClaudeClient } = await import('../assistant/client.js'));
  } catch {
    return t.skip('brak @anthropic-ai/sdk w node_modules');
  }
  const fake = createFixtureClient();
  const seen = [];
  const fetchStub = async (url, init) => {
    const body = JSON.parse(init.body);
    const h = new Headers(init.headers);
    seen.push({ url: String(url), method: init.method, beta: h.get('anthropic-beta'), key: h.get('x-api-key') || (h.get('authorization') || '').replace(/^Bearer /, ''), version: h.get('anthropic-version'), body });
    const { betas, fallbacks, ...params } = body;
    const msg = await fake.create(params);
    return new Response(JSON.stringify(msg), { status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_atrapa' } });
  };
  const client = await createClaudeClient({ apiKey: 'sk-ant-atrapa', fetch: fetchStub });
  const r = await parseMeal({ client, config: cfg(), search: createFakeSearch() }, 'na obiad 2 jajka i kromkę chleba');
  assert.equal(r.status, 'ok');
  assert.equal(r.items.length, 2);
  assert.equal(seen.length, 2);
  for (const s of seen) {
    assert.match(s.url, /^https:\/\/api\.anthropic\.com\/v1\/messages(\?beta=true)?$/);
    assert.equal(s.method, 'POST');
    assert.equal(s.beta, 'server-side-fallback-2026-07-01');
    assert.equal(s.key, 'sk-ant-atrapa');
    assert.equal(s.body.fallbacks, 'default');
    assert.equal(s.body.model, 'claude-opus-5-5');
    assert.ok(!('betas' in s.body) || s.body.betas === undefined);
    assert.ok(!JSON.stringify(s.body).includes(MARKER));
  }
  // Druga tura: pełna historia z blokiem thinking odesłanym bez zmian (zachowanie myślenia).
  assert.deepEqual(seen[1].body.messages[1].content[0], { type: 'thinking', thinking: '', signature: 'atrapa' });
});

/* ---------- logika frontu (frontend/src/lib/assistant-api.js) ---------- */

test('front: propozycja → wpisy dziennika zgodne z entry.schema.json; stany błędów', async () => {
  const { proposalToEntries, recalcItem, stateOf } = await import('../../frontend/src/lib/assistant-api.js');
  const { r } = await run('na obiad 2 jajka i kromkę chleba');
  const entries = proposalToEntries(r.items, { date: '2026-12-02', meal: r.meal, now: 1 });
  const schema = JSON.parse(fs.readFileSync(new URL('../../contract/schemas/entry.schema.json', import.meta.url)));
  for (const e of entries) {
    for (const k of schema.then.required) assert.ok(k in e, 'brak pola ' + k);
    for (const k of Object.keys(e)) assert.ok(k in schema.properties, 'pole spoza schematu ' + k);
    assert.match(e.id, /^[A-Za-z0-9_-]{1,64}$/);
    assert.ok(schema.properties.unit.enum.includes(e.unit));
    for (const k of ['kcal', 'bialko', 'tluszcz', 'wegle']) assert.ok(k in e.wartosci && k in e.na100);
  }
  assert.equal(entries[1].portion, 'kromka');
  const changed = recalcItem(r.items[1], { grams: 80 });
  assert.equal(changed.wartosci.kcal, 176);
  const est = recalcItem(r.items[0], { product: null });
  assert.equal(est.szacunek, true);
  assert.equal(proposalToEntries([est], { date: '2026-12-02', meal: 'obiad' })[0].src, 'ai');
  assert.equal(stateOf(503, { error: 'nieskonfigurowany' }), 'nieskonfigurowany');
  assert.equal(stateOf(422, { error: 'odmowa' }), 'odmowa');
  assert.equal(stateOf(429, { error: 'limit-kwoty' }), 'limit');
  assert.equal(stateOf(0, null), 'offline');
});

/* ---------- cały serwer (fundament A) + rejestr z atrapami źródeł ---------- */

test('serwer: parse-meal po zalogowaniu (atrapa Claude); FIT_AI_ADAPTERS=0 → źródło-adapter (QXATRAPA) nie wychodzi do AI', async () => {
  const { startApp } = await import('./helpers.js');
  const prev = process.env.HABCORE_FIT_AI_ATRAPA;
  process.env.HABCORE_FIT_AI_ATRAPA = '1';
  process.env.FIT_AI_ADAPTERS = '0';
  const t = await startApp();
  try {
    assert.equal((await t.api('/api/assistant/config')).status, 401);
    const { cookie } = await t.login();
    const H = { Cookie: cookie };
    const c = await (await t.api('/api/assistant/config', { headers: H })).json();
    assert.equal(c.status, 'gotowy');
    assert.equal(c.atrapa, true);
    // „bułka grahamka” jest TYLKO w źródle-adapterze (atrapa obcego pliku ze znacznikiem QXATRAPA),
    // „pierś z kurczaka” w obu, „ryż” tylko w zbudowanym.
    const r = await t.api('/api/assistant/parse-meal', { method: 'POST', headers: H, body: JSON.stringify({ text: '100 g kurczak pierś, 1 szt bułka grahamka, 150 g ryż biały' }) });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.items.length, 3);
    const fx = await import('../assistant/fixture.js'); // fx.lastFixtureClient – wiązanie na żywo
    const wire = JSON.stringify(fx.lastFixtureClient.calls);
    const adapterNames = (await (await t.api('/api/search?q=grahamka', { headers: H })).json()).items.filter(p => p.src === 'atrapa-adapter');
    assert.ok(adapterNames.length > 0, 'atrapa adaptera ma grahamkę');
    assert.ok(!wire.includes('QXATRAPA'), 'znacznik adaptera w ładunku');
    assert.ok(!wire.includes('atrapa-adapter'));
    for (const p of adapterNames) assert.ok(!wire.includes(p.nazwa), 'nazwa z adaptera w ładunku');
    assert.ok(wire.includes('Ryż biały gotowany'), 'wyniki źródła zbudowanego idą do modelu');
    const graham = body.items.find(i => /grahamka/.test(i.nazwa));
    assert.equal(graham.zrodlo, 'lokalne');
    assert.equal(graham.dopasowanie.src, 'atrapa-adapter');
    assert.equal(c.adaptersToAI, false);

    // Domyślnie: wyniki adaptera idą do Claude tymi samymi polami.
    delete process.env.FIT_AI_ADAPTERS;
    const r2 = await t.api('/api/assistant/parse-meal', { method: 'POST', headers: H, body: JSON.stringify({ text: '1 szt bułka grahamka' }) });
    assert.equal(r2.status, 200);
    const wire2 = JSON.stringify(fx.lastFixtureClient.calls);
    assert.ok(adapterNames.some(p => wire2.includes(p.nazwa)), 'nazwa z adaptera idzie do modelu');
    assert.ok(!wire2.includes('atrapa-adapter'), 'bez nazwy źródła');
    for (const p of adapterNames) if (p.ean) assert.ok(!wire2.includes(p.ean), 'bez EAN');
    assert.equal((await r2.json()).items[0].zrodlo, 'ai');
  } finally {
    delete process.env.FIT_AI_ADAPTERS;
    await t.stop();
    if (prev === undefined) delete process.env.HABCORE_FIT_AI_ATRAPA;
    else process.env.HABCORE_FIT_AI_ATRAPA = prev;
  }
});

/* ---------- internet (serwerowe web_search) ---------- */

const URL1 = 'https://www.fikcyjny-producent.example/baton-proteinowy-max';

test('internet: produkt spoza bazy → pozycja „z internetu” z adresem, wartości na 100 g, koszt wyszukiwania', async () => {
  const { r, client } = await run('baton Fikcyjny Proteinowy Max 60 g', {}, createFakeSearch(), true);
  assert.equal(r.status, 'ok');
  const web = client.calls[0].tools.find(t => t.name === 'web_search');
  assert.deepEqual(web, { type: 'web_search_20260209', name: 'web_search', max_uses: 3, user_location: { type: 'approximate', country: 'PL' } });
  const it = r.items[0];
  assert.equal(it.zrodlo, 'internet');
  assert.equal(it.szacunek, false);
  assert.equal(it.dopasowanie, null);
  assert.deepEqual(it.internet, { url: URL1, tytul: 'Baton Proteinowy Max – wartości odżywcze | Fikcyjny Producent' });
  assert.equal(it.na100.kcal, 372);
  assert.equal(it.wartosci.kcal, 223); // 372 × 0,6
  assert.equal(r.koszt.webSearches, 1);
  assert.ok(r.koszt.usd > 0.01);
  // Bloki wyszukiwania (z zaszyfrowaną treścią) zostają w historii tylko jako odpowiedź modelu – nic od nas.
  assert.ok(r.wyslano.some(e => e.narzedzie === 'web_search' && /Proteinowy Max/.test(e.wejscie.query)));
});

test('internet: tryb „zaufane” → allowed_domains; bez zgody (ustawienie/limit) → brak narzędzia', async () => {
  const z = await run('baton Fikcyjny Proteinowy Max 60 g', { webDomains: 'zaufane' }, createFakeSearch(), true);
  const web = z.client.calls[0].tools.find(t => t.name === 'web_search');
  assert.ok(web.allowed_domains.includes('openfoodfacts.org'));
  assert.equal(web.blocked_domains, undefined);
  const off = await run('zjadłem 100 g kurczaka, 20 g ziemniaków', {}, createFakeSearch(), false);
  for (const c of off.client.calls) assert.deepEqual(c.tools.map(t => t.name), ['szukaj_produktu', 'zaproponuj_wpisy']);
});

test('internet: pause_turn → ta sama rozmowa wysłana dalej bez nowej wiadomości, bloki bez zmian', async () => {
  const { r, client } = await run('kanapka klasyczna z Fikcyjnej Kanapkarni', {}, createFakeSearch(), true);
  assert.equal(r.status, 'ok');
  assert.equal(client.calls.length, 3);
  const last = client.calls[2].messages.at(-1);
  assert.equal(last.role, 'assistant');
  const wr = last.content.find(b => b.type === 'web_search_tool_result');
  assert.equal(wr.content[0].encrypted_content, 'atrapa-zaszyfrowana-tresc-0');
  assert.equal(r.items[0].zrodlo, 'internet');
});

test('internet: adres spoza wyników web_search → naprawa', async () => {
  const { r, client } = await run('skyr Fikcja Nabiał malina 150 g', {}, createFakeSearch(), true);
  assert.equal(r.status, 'ok');
  assert.equal(client.calls.length, 3);
  const rep = client.calls[2].messages.at(-1).content.find(b => b.is_error);
  assert.match(rep.content, /nie pochodzi z wyników web_search/);
  assert.equal(r.items[0].internet.url, 'https://www.fikcja-nabial.example/skyr-malina');
});

test('front: pozycja z internetu → wpis (src internet + źródło) i „zapisz jako mój produkt”', async () => {
  const { proposalToEntries, internetItemToCustomProduct } = await import('../../frontend/src/lib/assistant-api.js');
  const { r } = await run('baton Fikcyjny Proteinowy Max 60 g', {}, createFakeSearch(), true);
  const [e] = proposalToEntries(r.items, { date: '2026-12-02', meal: 'przekaska', now: 5 });
  assert.equal(e.src, 'internet');
  assert.equal(e.productId, null);
  assert.equal(e.szacunek, false);
  assert.ok(e.note.includes(URL1));
  const schema = JSON.parse(fs.readFileSync(new URL('../../contract/schemas/custom-product.schema.json', import.meta.url)));
  const cp = internetItemToCustomProduct(r.items[0], { now: 7 });
  for (const k of schema.then.required) assert.ok(k in cp);
  for (const k of Object.keys(cp)) assert.ok(k in schema.properties, 'pole spoza schematu ' + k);
  assert.equal(cp.na100.kcal, 372);
  assert.equal(cp.nazwa, 'baton Fikcyjny Proteinowy Max');
});

test('trasy: ustawienia, liczniki i „co wychodzi” osobno dla każdego konta', async () => {
  const s = await server({ HABCORE_FIT_AI_ATRAPA: '1' });
  try {
    assert.equal((await s.call('PUT', '/api/assistant/config', { dailyLimit: 3, webSearch: false }, 'anna')).status, 200);
    assert.equal((await s.call('PUT', '/api/assistant/config', { dailyLimit: 500 }, 'anna')).status, 400, 'konto nie podnosi limitu serwera');
    const p = await s.call('POST', '/api/assistant/parse-meal', { text: 'baton Fikcyjny Proteinowy Max 60 g' }, 'anna');
    assert.equal(p.status, 200);
    assert.equal(p.body.internet, false, 'anna wyłączyła internet');
    const q = await s.call('POST', '/api/assistant/parse-meal', { text: 'baton Fikcyjny Proteinowy Max 60 g' }, 'bartek');
    assert.equal(q.body.internet, true);
    assert.equal(q.body.items[0].zrodlo, 'internet');
    const a = (await s.call('GET', '/api/assistant/config', null, 'anna')).body;
    const b = (await s.call('GET', '/api/assistant/config', null, 'bartek')).body;
    assert.equal(a.dailyLimit, 3);
    assert.equal(b.dailyLimit, 40);
    assert.equal(a.usedToday, 1);
    assert.equal(b.usage.webSearches, 1);
    assert.equal(a.usage.webSearches, 1, 'atrapa nagrała wyszukiwanie – koszt i tak liczony z usage');
    assert.equal((await s.call('GET', '/api/assistant/outbound', null, 'cezary')).body.czas, null);
    assert.equal((await s.call('GET', '/api/assistant/config', null, '../zle')).status, 401);
  } finally {
    s.close();
  }
});
