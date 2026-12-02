#!/usr/bin/env node
// Test integracyjny z LOKALNYM Habcore Gym (plan 10.2) – nigdy produkcja.
//
//  1. Habcore FIT: ten moduł integracji na 127.0.0.1 z bazą w pamięci i zmyślonymi wpisami.
//  2. Habcore Gym API: lokalny obraz dockera (GYM_API_IMAGE) z pustym katalogiem danych w katalogu roboczym testu,
//     FIRST_USER_ADMIN=1 → pierwsze konto testowe to właściciel instancji; drugie to zwykłe konto.
//  3. Front Gym: zbudowany `dist` z gałęzi z łatką (GYM_DIST, build bez VITE_INTEGRATIONS_FULL = wersja Habcore),
//     serwowany tu z proxy /api → API.
//  4. Chromium (playwright-core, PW_CORE) w widoku telefonu:
//     zwykłe konto nie widzi karty → właściciel widzi „Habcore FIT”, paruje kodem, liczby są na urządzeniu,
//     linia „Zjedzone dziś” na ekranie Start, odwołanie tokenu → „Wymaga uwagi”,
//     a w plikach danych serwera Gym (przed/po) nie ma żadnej liczby, tokenu ani adresu z Habcore FIT.
//
// Uruchomienie (przykład): GYM_DIST=/ścieżka/dist WORK=/tmp/x node api/integration/e2e/gym-local.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createIntegration } from '../index.js';
import { testDb, serve, addEntry, addRow } from '../test/helpers.js';

const WORK = process.env.WORK || fs.mkdtempSync('/tmp/hf-e2e-');
const GYM_DIST = process.env.GYM_DIST;
const IMAGE = process.env.GYM_API_IMAGE || 'opengym-api:b1ef0b46e-kl30m';
const PW = createRequire(import.meta.url)(process.env.PW_CORE || 'playwright-core');
const P_API = +(process.env.P_API || 18801), P_WEB = +(process.env.P_WEB || 18802);
const WEB = `http://127.0.0.1:${P_WEB}`;
if (!GYM_DIST || !fs.existsSync(path.join(GYM_DIST, 'index.html'))) { console.error('GYM_DIST: brak zbudowanego frontu Gym'); process.exit(2); }

const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok: !!ok, extra }); console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name}${extra ? ' – ' + extra : ''}`); };

// ---------------------------------------------------------------- Habcore FIT (atrapa danych) ----
const today = new Date().toLocaleDateString('sv-SE'); // RRRR-MM-DD w strefie lokalnej, jak dziennik
const MAGIC = { kcal: 1733.7, protein: 141.3 };       // liczby, których szukamy potem w danych serwera Gym
const db = testDb();
addEntry(db, { id: 'e1', date: today, meal: 'sniadanie', name: 'PRODUKT-TESTOWY-ŚNIADANIE', wartosci: { kcal: 733.7, bialko: 61.3, tluszcz: 20, wegle: 80 } });
addEntry(db, { id: 'e2', date: today, meal: 'obiad', name: 'PRODUKT-TESTOWY-OBIAD', wartosci: { kcal: 1000, bialko: 80, tluszcz: 30, wegle: 100 } });
addRow(db, 'targets', { id: 'domyslny', _ts: 1, rodzaj: 'domyslny', kcal: 2345, bialko: 166 });
const fitMod = createIntegration({ db, origins: [WEB] });
const fit = await serve(fitMod.routes);
const ownerCall = (method, p) => fetch(fit.base + p, { method, headers: { 'X-Test-Session': 'ok' } });

// ------------------------------------------------------------------------- Habcore Gym API ----
const dataDir = path.join(WORK, 'gym-data');
fs.mkdirSync(dataDir, { recursive: true, mode: 0o777 });
fs.chmodSync(dataDir, 0o777);
const cname = 'hf-e2e-gym-api';
spawnSync('docker', ['rm', '-f', cname], { stdio: 'ignore' });
const run = spawnSync('docker', ['run', '-d', '--name', cname, '-p', `127.0.0.1:${P_API}:3000`, '-v', `${dataDir}:/data`,
  '-e', 'FIRST_USER_ADMIN=1', '-e', 'PASSWORD_LOGIN=1', '-e', `ORIGIN=${WEB}`, '-e', 'SECRET=e2e-test-secret-not-real-0123456789abcdef', '--memory', '512m', IMAGE], { encoding: 'utf8' });
if (run.status !== 0) { console.error(run.stderr); process.exit(2); }
for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${P_API}/api/config`)).ok) break; } catch { /* jeszcze nie */ } await new Promise(r => setTimeout(r, 500)); }

// ---------------------------------------------------------------- front Gym + proxy /api ----
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' };
const web = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    const p = http.request({ host: '127.0.0.1', port: P_API, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${P_WEB}` } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    p.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(p); return;
  }
  // Front Gym ma względne ścieżki (base './'): /settings/assets/x.js to też /assets/x.js.
  let pn = decodeURIComponent(new URL(req.url, WEB).pathname);
  const ai = pn.lastIndexOf('/assets/'); if (ai > 0) pn = pn.slice(ai);
  let f = path.join(GYM_DIST, pn);
  if (!f.startsWith(GYM_DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(GYM_DIST, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => web.listen(P_WEB, '127.0.0.1', r));

// ------------------------------------------------------------------------- konta testowe ----
const PASS = 'Test-haslo-e2e-1234!';
const reg = async name => (await fetch(`${WEB}/api/register/password`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: WEB }, body: JSON.stringify({ name, password: PASS }) })).json();
const owner = await reg('wlasciciel-test');
const member = await reg('zwykle-konto-test');
check('konta testowe: pierwsze = właściciel (admin + owner), drugie zwykłe', owner.user?.owner === true && owner.user?.admin === true && !member.user?.admin && !member.user?.owner, JSON.stringify({ o: owner.user, m: member.user }));

const snapshot = () => {
  const out = {};
  const walk = d => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); fs.statSync(p).isDirectory() ? walk(p) : (out[path.relative(dataDir, p)] = fs.readFileSync(p).toString('latin1')); } };
  walk(dataDir); return out;
};

const browser = await PW.chromium.launch();
const shots = path.join(WORK, 'zrzuty'); fs.mkdirSync(shots, { recursive: true });
const ctxFor = async () => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'pl-PL' });
  // Bez samouczka „pierwszego uruchomienia” (zasłania przyciski); to tylko stan przeglądarki testowej.
  await c.addInitScript(() => { try { localStorage.setItem('gym_tour_v1', JSON.stringify({ offered: 1, done: 1 })) } catch { /* brak */ } });
  return c;
};
const login = async (page, name) => {
  await page.goto(WEB + '/');
  const r = await page.evaluate(async ([n, p]) => (await fetch('/api/login/password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: n, password: p }) })).status, [name, PASS]);
  if (r !== 200) throw new Error('logowanie ' + name + ': ' + r);
  await page.goto(WEB + '/');
  await page.waitForTimeout(1500);
};
const integrationsText = async page => { await page.goto(WEB + '/#/settings/integrations'); await page.waitForTimeout(1500); return page.locator('body').innerText(); };

let token = null;
try {
  // ------------------------------------------------------------ zwykłe konto: brak karty ----
  {
    const c = await ctxFor(); const page = await c.newPage();
    await login(page, 'zwykle-konto-test');
    const text = await integrationsText(page);
    await page.screenshot({ path: path.join(shots, '1-zwykle-konto-integracje.png'), fullPage: true });
    check('zwykłe konto: strona Integracje się otwiera', /Hevy/.test(text) && /CSV/.test(text));
    check('zwykłe konto: NIE widzi karty Habcore FIT ani openNutrition', !/Habcore FIT|openNutrition|siostrzane/i.test(text));
    const found = await page.evaluate(() => (Object.keys(localStorage).filter(k => /sister_nutrition/.test(k))));
    check('zwykłe konto: brak połączenia w pamięci przeglądarki', found.length === 0, found.join(','));
    await c.close();
  }
  const before = snapshot();

  // ------------------------------------------------------ właściciel: karta, parowanie ----
  const c = await ctxFor(); const page = await c.newPage();
  await login(page, 'wlasciciel-test');
  const text = await integrationsText(page);
  check('właściciel: strona Integracje się otwiera', /Hevy/.test(text) && /CSV/.test(text));
  check('właściciel: widzi kartę „Habcore FIT”', /Habcore FIT/.test(text));
  check('właściciel: nigdzie nazwy openNutrition', !/openNutrition/.test(text));
  await page.screenshot({ path: path.join(shots, '2-wlasciciel-integracje.png'), fullPage: true });
  await page.getByText('Habcore FIT').first().click();
  await page.waitForTimeout(800);
  // Arkusz szczegółów → „Połącz”, potem formularz.
  const connect = page.getByRole('button', { name: /Połącz|Connect/ }).last();
  if (await connect.count()) { await connect.click(); await page.waitForTimeout(800); }
  const urlField = page.locator('#on-url');
  check('właściciel: formularz z podpowiedzią adresu fit.<domena>', await urlField.count() === 1, await urlField.count() ? await urlField.inputValue() : '');
  await page.screenshot({ path: path.join(shots, '3-wlasciciel-formularz.png'), fullPage: true });
  const { code } = await (await ownerCall('POST', '/api/integration/pair-code')).json();
  await urlField.fill(fit.base);
  await page.locator('#on-code').fill(code.slice(0, 4) + ' ' + code.slice(4));
  await page.getByRole('button', { name: /^Połącz$|^Link$/ }).last().click();
  await page.waitForTimeout(2500);
  const link = await page.evaluate(() => JSON.parse(localStorage.getItem('gym_sister_nutrition_v1') || 'null'));
  const day = link?.days?.[new Date().toLocaleDateString('sv-SE')];
  check('po połączeniu: sumy dnia na urządzeniu (pamięć przeglądarki)', day?.kcal === MAGIC.kcal && day?.protein === MAGIC.protein, JSON.stringify(day));
  check('po połączeniu: w zapisanym połączeniu nie ma tokenu', !!link && !JSON.stringify(link).includes('on_'));
  const toks = await (await ownerCall('GET', '/api/integration/tokens')).json();
  check('Habcore FIT: jeden token on_… dla opengym', toks.items.length === 1 && toks.items[0].app === 'opengym');
  token = toks.items[0];
  // Ten sam kod drugi raz nie przejdzie.
  const again = await fetch(fit.base + '/api/v1/integration/pair/redeem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
  check('kod parowania jednorazowy (drugi raz 401)', again.status === 401);

  // ------------------------------------------------------- linia na ekranie Start ----
  await page.evaluate(() => { const k = 'gym_sister_nutrition_v1'; const l = JSON.parse(localStorage.getItem(k)); l.show.today = true; localStorage.setItem(k, JSON.stringify(l)); });
  await page.goto(WEB + '/'); await page.waitForTimeout(2000);
  const eaten = page.locator('[data-testid="eaten-today"]');
  const eatenText = (await eaten.count()) ? await eaten.innerText() : '';
  check('Start: „Zjedzone dziś” po włączeniu przełącznika', /1734|1733/.test(eatenText) && /2345/.test(eatenText), eatenText);
  await page.screenshot({ path: path.join(shots, '4-wlasciciel-start.png'), fullPage: true });

  // ------------------------------------------------- odwołanie → „Wymaga uwagi” ----
  await ownerCall('DELETE', '/api/integration/tokens/' + encodeURIComponent(token.id));
  await page.evaluate(() => { const k = 'gym_sister_nutrition_v1'; const l = JSON.parse(localStorage.getItem(k)); l.at = 0; localStorage.setItem(k, JSON.stringify(l)); });
  const t2 = await integrationsText(page);
  await page.waitForTimeout(2500);
  const t3 = await page.locator('body').innerText();
  check('po odwołaniu tokenu w FIT: karta „Wymaga uwagi”', /Wymaga uwagi|Needs attention/.test(t2 + t3));
  await page.screenshot({ path: path.join(shots, '5-wlasciciel-wymaga-uwagi.png'), fullPage: true });

  // Daj synchronizacji czas na zapis profilu na serwer.
  await page.waitForTimeout(5000);
  await c.close();

  // ------------------------------------------------ izolacja: dane serwera Gym ----
  const after = snapshot();
  const needles = [String(MAGIC.kcal), String(MAGIC.protein), '1733.7', '141.3', '2345', 'Habcore FIT', 'on_', fit.base, String(new URL(fit.base).port), 'sister_nutrition', 'PRODUKT-TESTOWY'];
  const hits = [];
  for (const [f, body] of Object.entries(after)) for (const n of needles) if (body.includes(n) && !(before[f] || '').includes(n)) hits.push(`${f}: ${n}`);
  check('serwer Gym: w plikach danych (przed/po) brak liczb, tokenu, adresu i nazw z Habcore FIT', hits.length === 0, hits.join('; ') || `${Object.keys(after).length} plików sprawdzonych`);
} catch (e) {
  check('przebieg testu', false, e.stack || String(e));
} finally {
  await browser.close();
  await fit.close();
  web.close();
  spawnSync('docker', ['rm', '-f', cname], { stdio: 'ignore' });
}
fs.writeFileSync(path.join(WORK, 'wyniki.json'), JSON.stringify(results, null, 2));
console.log(`\n${results.filter(r => r.ok).length}/${results.length} OK; zrzuty i wyniki: ${WORK}`);
process.exit(results.every(r => r.ok) ? 0 : 1);
