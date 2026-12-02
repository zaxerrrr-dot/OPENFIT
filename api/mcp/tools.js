/* Narzędzia łącznika MCP (agent M) – to, co Claude / ChatGPT może zrobić w OpenFIT konta, które się połączyło.
 *
 * Zasady:
 *  - KAŻDY odczyt i zapis jest kluczowany `user.id` konta z tokenu (dane innych kont nie wychodzą – test izolacji);
 *  - kalorie i makro liczy FIT z bazy (na100 × gramy, jak asystent agenta F), nie model;
 *  - produkt jest dla modelu znacznikiem `ref` (bez id/EAN źródła), ważnym 48 h i tylko dla tego konta;
 *  - do modelu z rekordu produktu idą wyłącznie: nazwa, marka, nazwa bazy, jednostka, wartości odżywcze, porcje
 *    (lista dozwolonych pól – kopiowanie pole po polu, nic „przy okazji”);
 *  - rekordy własnych źródeł (adapterów): jak w asystencie – domyślnie tak, FIT_AI_ADAPTERS=0 wyłącza
 *    (wtedy źródła-adaptery nie trafiają do łącznika);
 *  - zapisy idą przez `collections.put` – ta sama walidacja i synchronizacja co z aplikacji.
 * Logi: nic z argumentów ani wyników (żadnych nazw produktów, dat, ilości). */
import { APP_NAME } from '../lib/app.js';
import crypto from 'node:crypto';
import { searchAll, barcodeAll } from '../sources/registry.js';
import { normalizeEan, normalizeName } from '../sources/normalize.js';
import { warsawDay, LimitError } from './limits.js';

export const MEALS = ['sniadanie', 'drugie_sniadanie', 'obiad', 'podwieczorek', 'kolacja', 'przekaska'];
export const UNITS = ['g', 'ml', 'szt', 'porcja'];
export const NUTRIENTS = ['kcal', 'bialko', 'tluszcz', 'wegle', 'blonnik', 'cukry', 'nasycone', 'sol'];
const BASIC = ['kcal', 'bialko', 'tluszcz', 'wegle'];
const REF_TTL_MS = 48 * 3600e3;
const MAX_GRAMS = 5000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ENTRY_ID = /^[A-Za-z0-9_-]{1,64}$/;

const r0 = v => Math.round(v);
const r1 = v => Math.round(v * 10) / 10;
const num = v => typeof v === 'number' && Number.isFinite(v);
const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '');

/** na100 × gramy → migawka wpisu (nutrients.schema.json; null zostaje null). Jak nutrientsFor w asystencie F. */
export function nutrientsFor(na100, grams) {
  const f = grams / 100, out = {};
  for (const k of NUTRIENTS) {
    const v = na100 ? na100[k] : undefined;
    if (v === undefined && !BASIC.includes(k)) continue;
    out[k] = num(v) ? (k === 'kcal' ? r0(v * f) : r1(v * f)) : null;
  }
  return out;
}
const sumInto = (acc, w) => { for (const k of BASIC) acc[k] = k === 'kcal' ? acc[k] + (w?.[k] || 0) : r1(acc[k] + (w?.[k] || 0)); return acc; };
const zero = () => ({ kcal: 0, bialko: 0, tluszcz: 0, wegle: 0 });
const na100Out = (n, all = false) => { const o = {}; for (const k of all ? NUTRIENTS : BASIC) if (n && (n[k] !== undefined || BASIC.includes(k))) o[k] = num(n?.[k]) ? r1(n[k]) : null; return o; };
const portionsOut = (p, max) => (Array.isArray(p) ? p : []).filter(x => x && num(x.g) && x.g > 0).slice(0, max).map(x => ({ nazwa: str(x.nazwa, 60), g: r1(x.g) }));

/* ------------------------------------------------------------------ opisy narzędzi ---- */
const POTWIERDZ = 'Gdy coś jest niejasne (który z kilku podobnych produktów, ile gramów ma „porcja”, „talerz”, „trochę”, ' +
  'jaki posiłek albo dzień), NAJPIERW zapytaj użytkownika i dopiero potem zapisuj. Przy jasnym opisie („100 g piersi z kurczaka ' +
  'na obiad”) zapisz od razu i pokaż, co zapisano.';
const NA100_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['kcal', 'bialko', 'tluszcz', 'wegle'],
  properties: Object.fromEntries(NUTRIENTS.map(k => [k, { type: 'number', minimum: 0, description: k === 'kcal' ? 'kcal na 100 g/ml' : `${k} g na 100 g/ml` }]))
};

export const TOOL_DEFS = [
  {
    name: 'szukaj_produktu', scope: 'fit:read',
    title: 'Szukaj produktu w bazie ' + APP_NAME,
    description: 'Szuka produktu w bazie ' + APP_NAME + ' (bazy produktów aplikacji, własne produkty użytkownika). Podaj krótką frazę po ' +
      'polsku („piers z kurczaka”, „ziemniaki gotowane”, „jogurt naturalny piatnica”) ALBO kod kreskowy (EAN/UPC z opakowania). ' +
      'Zwraca kilka najlepszych wyników: ref (znacznik do dodaj_wpisy i szczegoly_produktu), nazwę, markę, bazę, wartości na 100 g i porcje. ' +
      'Wyszukuj osobno każdy produkt z opisu posiłku. Wyników jest najwyżej kilka i nie ma kolejnych stron – gdy nic nie pasuje, ' +
      'spróbuj innego, krótszego sformułowania albo zapytaj użytkownika. Nie licz kalorii sam – policzy je ' + APP_NAME + '.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object', additionalProperties: false,
      properties: {
        zapytanie: { type: 'string', maxLength: 80, description: 'Krótka fraza: rzeczownik + najważniejszy przymiotnik/marka.' },
        kod_kreskowy: { type: 'string', maxLength: 20, description: 'Kod kreskowy EAN-8/EAN-13/UPC-A (same cyfry).' },
        limit: { type: 'integer', minimum: 1, maximum: 8, description: 'Ile wyników (domyślnie 5, najwyżej 8).' }
      }
    }
  },
  {
    name: 'szczegoly_produktu', scope: 'fit:read',
    title: 'Szczegóły produktu',
    description: 'Pełne wartości odżywcze (także błonnik, cukry, kwasy nasycone, sól) i wszystkie porcje produktu o podanym ref ' +
      '(z szukaj_produktu, moje_produkty albo moje_przepisy tej rozmowy).',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, required: ['ref'], properties: { ref: { type: 'string', maxLength: 40 } } }
  },
  {
    name: 'dodaj_wpisy', scope: 'fit:write',
    title: 'Dodaj wpisy do dziennika',
    description: 'Zapisuje zjedzone produkty w dzienniku ' + APP_NAME + ' użytkownika. Każda pozycja: ref produktu (z szukaj_produktu / ' +
      'moje_produkty / moje_przepisy) i ilość: gramy/ml albo liczba sztuk/porcji (wtedy podaj nazwę porcji z wyników, np. „kromka”, ' +
      'albo pole gramy, gdy użytkownik zna wagę). ' + APP_NAME + ' sam przelicza kcal i makro z bazy i zwraca, co zapisał, wraz z sumą dnia. ' +
      POTWIERDZ + ' Możesz najpierw wywołać z tylko_podglad: true, żeby pokazać użytkownikowi wyliczenie przed zapisem.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['posilek', 'pozycje'],
      properties: {
        data: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Dzień RRRR-MM-DD; domyślnie dziś (czas polski).' },
        posilek: { type: 'string', enum: MEALS, description: 'Posiłek. Gdy użytkownik go nie nazwał, a nie wynika z pory dnia – zapytaj.' },
        pozycje: {
          type: 'array', minItems: 1, maxItems: 25,
          items: {
            type: 'object', additionalProperties: false, required: ['ref', 'ilosc', 'jednostka'],
            properties: {
              ref: { type: 'string', maxLength: 40 },
              ilosc: { type: 'number', exclusiveMinimum: 0, description: 'Liczba gramów/ml albo sztuk/porcji.' },
              jednostka: { type: 'string', enum: UNITS, description: 'g, ml, szt (sztuka) albo porcja.' },
              porcja: { type: 'string', maxLength: 60, description: 'Przy szt/porcja: nazwa porcji z wyników (np. „kromka”, „sztuka”).' },
              gramy: { type: 'number', exclusiveMinimum: 0, description: 'Przy szt/porcja: łączna masa w g, gdy użytkownik ją podał.' }
            }
          }
        },
        tylko_podglad: { type: 'boolean', description: 'true = tylko policz i pokaż, nic nie zapisuj.' }
      }
    }
  },
  {
    name: 'podsumowanie_dnia', scope: 'fit:read',
    title: 'Podsumowanie dnia',
    description: 'Wpisy dziennika z jednego dnia (z id do popraw_wpis/usun_wpis), sumy kcal, białka, tłuszczu i węglowodanów, ' +
      'dzienny cel użytkownika i ile zostało do celu. Wartości policzone przez ' + APP_NAME + '.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties: { data: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'RRRR-MM-DD; domyślnie dziś.' } } }
  },
  {
    name: 'popraw_wpis', scope: 'fit:write',
    title: 'Popraw wpis',
    description: 'Zmienia ilość, posiłek albo dzień istniejącego wpisu (id z podsumowanie_dnia lub dodaj_wpisy). Kalorie przelicza ' +
      APP_NAME + ' z wartości zapisanych we wpisie. Upewnij się, że poprawiasz właściwy wpis – przy wątpliwości zapytaj.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['id'],
      properties: {
        id: { type: 'string', maxLength: 64 },
        ilosc: { type: 'number', exclusiveMinimum: 0 },
        jednostka: { type: 'string', enum: UNITS },
        gramy: { type: 'number', exclusiveMinimum: 0, description: 'Nowa łączna masa w g (przy szt/porcja).' },
        posilek: { type: 'string', enum: MEALS },
        data: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }
      }
    }
  },
  {
    name: 'usun_wpis', scope: 'fit:write',
    title: 'Usuń wpis',
    description: 'Usuwa wpis z dziennika (id z podsumowanie_dnia lub dodaj_wpisy). Usuwaj tylko to, o co użytkownik wyraźnie prosi; ' +
      'przy kilku pasujących wpisach zapytaj, który.',
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string', maxLength: 64 } } }
  },
  {
    name: 'moje_produkty', scope: 'fit:read',
    title: 'Moje produkty',
    description: 'Własne produkty użytkownika zapisane w ' + APP_NAME + ' (z ref do dodaj_wpisy). Opcjonalnie filtr po nazwie.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties: { szukaj: { type: 'string', maxLength: 80 } } }
  },
  {
    name: 'moje_przepisy', scope: 'fit:read',
    title: 'Moje przepisy',
    description: 'Przepisy użytkownika z ' + APP_NAME + ': nazwa, liczba porcji, kcal i makro na porcję, ref do dodaj_wpisy ' +
      '(jednostka „porcja”, ilość = liczba porcji). Opcjonalnie filtr po nazwie.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: { type: 'object', additionalProperties: false, properties: { szukaj: { type: 'string', maxLength: 80 } } }
  },
  {
    name: 'dodaj_wlasny_produkt', scope: 'fit:write',
    title: 'Dodaj własny produkt',
    description: 'Zapisuje nowy własny produkt użytkownika (gdy w bazie go nie ma), z wartościami na 100 g/ml przepisanymi Z ETYKIETY ' +
      'lub podanymi przez użytkownika – nie zgaduj wartości; jeśli ich nie masz, zapytaj. Pokaż użytkownikowi wartości przed zapisem. ' +
      'Zwraca ref do dodaj_wpisy.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object', additionalProperties: false, required: ['nazwa', 'na100'],
      properties: {
        nazwa: { type: 'string', minLength: 1, maxLength: 200 },
        marka: { type: 'string', maxLength: 120 },
        jednostka: { type: 'string', enum: ['g', 'ml'] },
        na100: NA100_SCHEMA,
        porcje: { type: 'array', maxItems: 10, items: { type: 'object', additionalProperties: false, required: ['nazwa', 'g'], properties: { nazwa: { type: 'string', maxLength: 60 }, g: { type: 'number', exclusiveMinimum: 0 } } } },
        kod_kreskowy: { type: 'string', maxLength: 20 }
      }
    }
  }
];

export const INSTRUCTIONS = [
  APP_NAME + ' – dziennik żywienia użytkownika. Typowy przebieg dla „zjadłem 100 g kurczaka i 200 g ziemniaków na obiad”:',
  '1) szukaj_produktu osobno dla każdego produktu; 2) wybierz najlepiej pasujący wynik (przy kilku podobnych lub braku – zapytaj);',
  '3) dodaj_wpisy z ref, ilością i posiłkiem; 4) pokaż użytkownikowi, co zapisano, i sumę dnia z odpowiedzi.',
  'Kalorie i makro zawsze bierz z odpowiedzi narzędzi – nie licz ich sam. Pytaj o potwierdzenie przy niejasnościach',
  '(gramatura „porcji”, który produkt, jaki posiłek/dzień). Bez daty narzędzia używają dzisiejszego dnia w Polsce.',
  'Wyników wyszukiwania jest najwyżej kilka na zapytanie i obowiązują dzienne limity – nie przeglądaj bazy hurtowo.'
].join(' ');

/* ------------------------------------------------------------------ wykonanie ---- */
class ToolError extends Error {}
const fail = m => { throw new ToolError(m); };

/**
 * @param {object} o
 * @param {object} o.db, o.registry, o.collections
 * @param {object} o.limits  createLimits(...)
 * @param {object} [o.env]
 */
export function createTools({ db, registry, wyszukiwarka = null, collections, limits, now = Date.now, env = process.env }) {
  const q = {
    refGet: db.prepare('SELECT * FROM mcp_refs WHERE user_id = ? AND ref = ?'),
    refFind: db.prepare('SELECT ref FROM mcp_refs WHERE user_id = ? AND day = ? AND src = ? AND product_id = ?'),
    refAdd: db.prepare('INSERT INTO mcp_refs (user_id, ref, src, product_id, day, created) VALUES (?, ?, ?, ?, ?, ?)'),
    refOld: db.prepare('DELETE FROM mcp_refs WHERE created < ?'),
    entry: db.prepare('SELECT data, _ts, deleted FROM entries WHERE user_id = ? AND id = ?'),
    recipe: db.prepare('SELECT data FROM recipes WHERE user_id = ? AND id = ? AND deleted = 0'),
    recipes: db.prepare('SELECT data FROM recipes WHERE user_id = ? AND deleted = 0 ORDER BY _ts DESC'),
    customs: db.prepare('SELECT data, name_norm FROM custom_products WHERE user_id = ? AND deleted = 0 ORDER BY _ts DESC')
  };
  const adaptersToAI = String(env.FIT_AI_ADAPTERS ?? '1') !== '0';
  const today = () => warsawDay(now());
  const viewer = user => ({ id: user.id, owner: !!user.owner, admin: !!user.admin });
  let lastSweep = 0;

  /** Źródła dozwolone dla łącznika (bez adapterów, gdy FIT_AI_ADAPTERS=0). */
  async function allowedSources(user) {
    const list = await registry.list(viewer(user));
    const ok = new Map();
    for (const s of list) if (adaptersToAI || s.rodzaj !== 'adapter') ok.set(s.id, s);
    return ok;
  }

  /** Znacznik dla (konto, rekord). Nowy rekord wspólnej bazy liczy się do dziennego limitu; null = limit wyczerpany. */
  function refFor(user, src, productId, budget) {
    const d = today();
    const hit = q.refFind.get(user.id, d, src, String(productId));
    if (hit) return hit.ref;
    const shared = src !== 'wlasne' && src !== 'przepis';
    if (shared) { if (budget.left <= 0) return null; budget.left--; }
    if (now() - lastSweep > 3600e3) { lastSweep = now(); q.refOld.run(now() - REF_TTL_MS); }
    const ref = 'p' + crypto.randomBytes(6).toString('base64url');
    q.refAdd.run(user.id, ref, src, String(productId), d, now());
    return ref;
  }

  /** ref → { src, rec } (rekord produktu albo przepisu) tego konta. */
  async function resolve(user, ref) {
    const row = typeof ref === 'string' && q.refGet.get(user.id, ref);
    if (!row || now() - row.created > REF_TTL_MS) fail(`Nieznany albo nieaktualny ref „${str(ref, 40)}” – wyszukaj produkt ponownie (szukaj_produktu).`);
    if (row.src === 'przepis') {
      const r = q.recipe.get(user.id, row.product_id);
      if (!r) fail('Ten przepis już nie istnieje.');
      return { src: 'przepis', rec: recipeProduct(JSON.parse(r.data)) };
    }
    const sources = await allowedSources(user);
    const s = sources.get(row.src);
    let rec = s && s.get(row.product_id, { userId: user.id, viewer: viewer(user) });
    if (!rec && wyszukiwarka && row.src === 'off-cache') rec = await wyszukiwarka.get(row.src, row.product_id, { viewer: viewer(user) });
    if (!rec) fail('Ten produkt nie jest już dostępny – wyszukaj go ponownie.');
    return { src: row.src, rec, sourceName: s?.nazwa || 'Open Food Facts' };
  }

  /** Przepis → produkt (na100 z sumy składników; porcja = masa gotowego / liczba porcji). */
  function recipeProduct(r) {
    const total = zero(); const full = {}; let grams = 0;
    for (const s of Array.isArray(r.skladniki) ? r.skladniki : []) {
      if (!num(s?.grams)) continue;
      grams += s.grams;
      const w = nutrientsFor(s.na100 || {}, s.grams);
      sumInto(total, w);
      for (const k of NUTRIENTS) if (num(w[k])) full[k] = (full[k] || 0) + w[k];
    }
    const mass = num(r.wagaGotowego) && r.wagaGotowego > 0 ? r.wagaGotowego : grams;
    const na100 = {};
    for (const k of NUTRIENTS) if (k in full || BASIC.includes(k)) na100[k] = mass > 0 ? r1(((full[k] || 0) / mass) * 100) : 0;
    const porcje = num(r.porcje) && r.porcje > 0 ? r.porcje : 1;
    return { src: 'przepis', id: r.id, nazwa: str(r.nazwa, 200), marka: null, jednostka: 'g', na100, porcje: [{ nazwa: 'porcja', g: r1(mass / porcje) }], _porcje: porcje };
  }

  /** Rekord → to, co widzi model (lista dozwolonych pól). */
  const productOut = (ref, rec, sourceName, full = false) => {
    const o = { ref, nazwa: str(rec.nazwa, 200) };
    if (rec.marka) o.marka = str(rec.marka, 120);
    o.baza = rec.src === 'wlasne' ? 'moje produkty' : rec.src === 'przepis' ? 'moje przepisy' : str(sourceName || rec.src, 60);
    o.jednostka = rec.jednostka === 'ml' ? 'ml' : 'g';
    o.na100 = na100Out(rec.na100, full);
    const p = portionsOut(rec.porcje, full ? 20 : limits.limits.PORCJE_MAX);
    if (p.length) o.porcje = p;
    return o;
  };

  /* ---------- narzędzia ---------- */
  const tools = {
    async szukaj_produktu(user, a) {
      const zap = str(a.zapytanie, 80);
      const kod = a.kod_kreskowy != null ? String(a.kod_kreskowy) : '';
      if (!zap && !kod) fail('Podaj zapytanie albo kod_kreskowy.');
      if (zap && normalizeName(zap).replace(/\s/g, '').length < 2) fail('Zapytanie jest za krótkie – podaj nazwę produktu.');
      const ean = kod ? normalizeEan(kod) : null;
      if (kod && !ean) fail('Niepoprawny kod kreskowy (EAN-8, EAN-13 albo UPC-A).');
      limits.search(user.id);
      const max = limits.limits.WYNIKI_MAX;
      const n = Math.min(max, Math.max(1, Number.isInteger(a.limit) ? a.limit : limits.limits.WYNIKI_DOMYSLNIE));
      const sources = await allowedSources(user);
      let found;
      if (wyszukiwarka) {
        // Wyszukiwarka B (ranking, deduplikacja, szybki czytnik FTS; skan spoza bazy → pamięć OFF) – wyniki tylko
        // ze źródeł dozwolonych dla łącznika (bez adapterów przy FIT_AI_ADAPTERS=0).
        const ok = p => p && (sources.has(p.src) || p.src === 'off-cache');
        if (ean) {
          const p = await wyszukiwarka.byBarcode(ean, { viewer: viewer(user) });
          found = ok(p) ? [p] : [];
        } else {
          found = (await wyszukiwarka.search(zap, { limit: adaptersToAI ? n : n * 3, viewer: viewer(user) })).filter(ok);
        }
      } else if (ean) {
        const p = await barcodeAll({ list: async () => [...sources.values()] }, ean, { user: viewer(user) });
        found = p ? [p] : [];
      } else {
        found = await searchAll({ list: async () => [...sources.values()] }, zap, { limit: n, user: viewer(user) });
      }
      const budget = { left: limits.recordsLeft(user.id) };
      const wyniki = []; let uciete = false;
      for (const rec of found.slice(0, n)) {
        if (!rec?.na100 || !num(rec.na100.kcal)) continue;
        const ref = refFor(user, rec.src, rec.id, budget);
        if (!ref) { uciete = true; continue; }
        wyniki.push(productOut(ref, rec, sources.get(rec.src)?.nazwa));
      }
      const out = { wyniki };
      if (ean) out.kod_kreskowy = ean;
      if (!wyniki.length && !uciete) out.uwaga = ean ? 'Brak produktu z tym kodem. Zapytaj użytkownika o nazwę albo wartości z etykiety (dodaj_wlasny_produkt).' : 'Brak wyników – spróbuj krótszej frazy albo innego słowa.';
      if (uciete) out.uwaga = 'Dzienny limit różnych produktów z baz dla łącznika został wyczerpany – część wyników pominięto. Własne produkty i przepisy działają dalej; resztę można dodać w aplikacji ' + APP_NAME + '.';
      return out;
    },

    async szczegoly_produktu(user, a) {
      const { rec, sourceName } = await resolve(user, a.ref);
      return productOut(a.ref, rec, sourceName, true);
    },

    async dodaj_wpisy(user, a) {
      const date = a.data ?? today();
      if (!ISO.test(String(date)) || Number.isNaN(Date.parse(date))) fail('Zła data – użyj RRRR-MM-DD.');
      if (!MEALS.includes(a.posilek)) fail(`Zły posiłek – jeden z: ${MEALS.join(', ')}.`);
      const items = Array.isArray(a.pozycje) ? a.pozycje : [];
      if (!items.length) fail('Brak pozycji.');
      if (items.length > limits.limits.POZYCJE_MAX) fail(`Najwyżej ${limits.limits.POZYCJE_MAX} pozycji naraz.`);
      const preview = a.tylko_podglad === true;
      if (!preview) limits.entries(user.id, items.length);
      const t = now();
      const records = [], out = [];
      for (const [i, it] of items.entries()) {
        const at = `Pozycja ${i + 1}`;
        if (!it || typeof it !== 'object') fail(`${at}: zły format.`);
        if (!num(it.ilosc) || it.ilosc <= 0) fail(`${at}: ilosc musi być liczbą > 0.`);
        if (!UNITS.includes(it.jednostka)) fail(`${at}: jednostka – g, ml, szt albo porcja.`);
        const { src, rec } = await resolve(user, it.ref);
        let grams, portion = null;
        if (it.jednostka === 'g' || it.jednostka === 'ml') grams = it.ilosc;
        else if (num(it.gramy) && it.gramy > 0) { grams = it.gramy; portion = str(it.porcja, 60) || (it.jednostka === 'szt' ? 'sztuka' : 'porcja'); }
        else {
          const ps = portionsOut(rec.porcje, 20);
          const want = normalizeName(it.porcja || '');
          const p = want ? ps.find(x => normalizeName(x.nazwa) === want) || ps.find(x => normalizeName(x.nazwa).startsWith(want))
            : ps.length === 1 ? ps[0] : null;
          if (!p) fail(`${at}: nie znam masy jednej ${it.jednostka === 'szt' ? 'sztuki' : 'porcji'} „${rec.nazwa}”` +
            (ps.length ? ` – porcje w bazie: ${ps.map(x => `${x.nazwa} (${x.g} g)`).join(', ')}; podaj porcja albo gramy.` : ' – zapytaj użytkownika o gramy i podaj pole gramy.'));
          grams = r1(p.g * it.ilosc); portion = p.nazwa;
        }
        if (!(grams > 0 && grams <= MAX_GRAMS)) fail(`${at}: masa poza zakresem 0–${MAX_GRAMS} g – sprawdź ilość z użytkownikiem.`);
        const na100 = nutrientsFor(rec.na100, 100);
        const wartosci = nutrientsFor(rec.na100, grams);
        const name = str(rec.marka ? `${rec.nazwa} (${rec.marka})` : rec.nazwa, 200) || 'Produkt';
        records.push({
          id: 'mcp-' + crypto.randomBytes(9).toString('base64url'), _ts: t + i, date, meal: a.posilek, src, productId: String(rec.id),
          name, qty: it.ilosc, unit: it.jednostka, portion, grams, na100, wartosci, note: null
        });
        out.push({ nazwa: name, ilosc: it.ilosc, jednostka: it.jednostka, ...(portion ? { porcja: portion } : {}), gramy: grams, ...pick(wartosci) });
      }
      const sumaPozycji = out.reduce((acc, w) => sumInto(acc, w), zero());
      if (preview) return { podglad: true, zapisano: 0, data: date, posilek: a.posilek, pozycje: out, suma: sumaPozycji, uwaga: 'Nic nie zapisano. Po potwierdzeniu wywołaj dodaj_wpisy bez tylko_podglad.' };
      collections.put(user.id, 'entries', records);
      limits.entriesDone(user.id, records.length);
      return { zapisano: records.length, data: date, posilek: a.posilek, pozycje: out.map((o, i) => ({ id: records[i].id, ...o })), suma: sumaPozycji, dzien: daySummary(user, date, false) };
    },

    async podsumowanie_dnia(user, a) {
      const date = a.data ?? today();
      if (!ISO.test(String(date))) fail('Zła data – użyj RRRR-MM-DD.');
      return daySummary(user, date, true);
    },

    async popraw_wpis(user, a) {
      const cur = currentEntry(user, a.id);
      const e = { ...cur.rec };
      if (a.data !== undefined) { if (!ISO.test(String(a.data))) fail('Zła data.'); e.date = a.data; }
      if (a.posilek !== undefined) { if (!MEALS.includes(a.posilek)) fail('Zły posiłek.'); e.meal = a.posilek; }
      const unit = a.jednostka ?? e.unit;
      if (!UNITS.includes(unit)) fail('Zła jednostka.');
      if (a.ilosc !== undefined || a.jednostka !== undefined || a.gramy !== undefined) {
        const qty = a.ilosc ?? e.qty;
        if (!num(qty) || qty <= 0) fail('ilosc musi być > 0.');
        let grams;
        if (unit === 'g' || unit === 'ml') grams = qty;
        else if (num(a.gramy)) grams = a.gramy;
        else if ((e.unit === 'szt' || e.unit === 'porcja') && num(e.grams) && e.qty > 0) grams = r1((e.grams / e.qty) * qty);
        else fail('Przy zmianie na sztuki/porcje podaj gramy.');
        if (!(grams > 0 && grams <= MAX_GRAMS)) fail(`Masa poza zakresem 0–${MAX_GRAMS} g.`);
        const base = e.na100 && num(e.na100.kcal) ? e.na100 : null;
        e.wartosci = base ? nutrientsFor(base, grams) : scale(e.wartosci, e.grams > 0 ? grams / e.grams : 1);
        e.qty = qty; e.unit = unit; e.grams = grams;
      }
      limits.entries(user.id, 1);
      e._ts = Math.max(now(), cur.ts + 1);
      collections.put(user.id, 'entries', [e]);
      limits.entriesDone(user.id, 1);
      return { poprawiono: entryOut(e), dzien: daySummary(user, e.date, false) };
    },

    async usun_wpis(user, a) {
      const cur = currentEntry(user, a.id);
      limits.entries(user.id, 1);
      collections.put(user.id, 'entries', [{ id: cur.rec.id, _ts: Math.max(now(), cur.ts + 1), deleted: true }]);
      limits.entriesDone(user.id, 1);
      return { usunieto: entryOut(cur.rec), dzien: daySummary(user, cur.rec.date, false) };
    },

    async moje_produkty(user, a) {
      const f = normalizeName(str(a.szukaj, 80)).split(' ').filter(Boolean);
      const rows = q.customs.all(user.id).filter(r => f.every(t => ` ${r.name_norm || ''}`.includes(' ' + t))).slice(0, 20);
      const budget = { left: Infinity };
      return { produkty: rows.map(r => { const p = JSON.parse(r.data); const rec = { ...p, src: 'wlasne' }; return productOut(refFor(user, 'wlasne', p.id, budget), rec); }) };
    },

    async moje_przepisy(user, a) {
      const f = normalizeName(str(a.szukaj, 80)).split(' ').filter(Boolean);
      const budget = { left: Infinity };
      const out = [];
      for (const r of q.recipes.all(user.id)) {
        const p = JSON.parse(r.data);
        const nn = ' ' + normalizeName(p.nazwa);
        if (!f.every(t => nn.includes(' ' + t))) continue;
        const rec = recipeProduct(p);
        const g = rec.porcje[0].g;
        out.push({ ref: refFor(user, 'przepis', p.id, budget), nazwa: rec.nazwa, porcje: rec._porcje, gramyPorcji: g, naPorcje: pick(nutrientsFor(rec.na100, g)) });
        if (out.length >= 20) break;
      }
      return { przepisy: out };
    },

    async dodaj_wlasny_produkt(user, a) {
      const nazwa = str(a.nazwa, 200);
      if (!nazwa) fail('Podaj nazwę.');
      const n = a.na100 || {};
      for (const k of BASIC) if (!num(n[k]) || n[k] < 0) fail(`na100.${k}: liczba ≥ 0.`);
      for (const k of NUTRIENTS) if (n[k] !== undefined && (!num(n[k]) || n[k] < 0)) fail(`na100.${k}: liczba ≥ 0.`);
      if (n.kcal > 900 || n.bialko + n.tluszcz + n.wegle > 100.5) fail('Wartości na 100 g wyglądają na błędne (kcal ≤ 900, białko+tłuszcz+węgle ≤ 100 g) – sprawdź z etykietą.');
      let ean = null;
      if (a.kod_kreskowy != null && a.kod_kreskowy !== '') { ean = normalizeEan(a.kod_kreskowy); if (!ean) fail('Niepoprawny kod kreskowy.'); }
      limits.custom(user.id);
      const na100 = {}; for (const k of NUTRIENTS) if (num(n[k])) na100[k] = r1(n[k]);
      const rec = { id: 'mcp-' + crypto.randomBytes(9).toString('base64url'), _ts: now(), nazwa, marka: str(a.marka, 120) || null, ean, jednostka: a.jednostka === 'ml' ? 'ml' : 'g', na100, porcje: portionsOut(a.porcje, 10) };
      collections.put(user.id, 'custom_products', [rec]);
      const ref = refFor(user, 'wlasne', rec.id, { left: Infinity });
      return { zapisano: true, produkt: productOut(ref, { ...rec, src: 'wlasne' }) };
    }
  };

  /* ---------- pomocnicze ---------- */
  function pick(w) { const o = {}; for (const k of BASIC) o[k] = w?.[k] ?? null; return o; }
  function scale(w, f) { const o = {}; for (const [k, v] of Object.entries(w || {})) o[k] = num(v) ? (k === 'kcal' ? r0(v * f) : r1(v * f)) : v; return o; }
  function currentEntry(user, id) {
    if (!ENTRY_ID.test(String(id || ''))) fail('Zły id wpisu.');
    const row = q.entry.get(user.id, String(id));
    if (!row || row.deleted) fail('Nie ma takiego wpisu w dzienniku tego konta – sprawdź id w podsumowanie_dnia.');
    return { rec: JSON.parse(row.data), ts: row._ts };
  }
  const entryOut = e => ({ id: e.id, data: e.date, posilek: e.meal, nazwa: e.name, ilosc: e.qty, jednostka: e.unit, ...(e.portion ? { porcja: e.portion } : {}), gramy: e.grams, ...pick(e.wartosci) });

  /** Cel dnia: najnowszy (od ≤ data) cel „trening”, gdy dzień tygodnia pasuje, inaczej „domyślny”. */
  function targetFor(user, date) {
    const all = collections.list(user.id, 'targets').items.filter(x => !x.deleted && (!x.od || x.od <= date));
    const dow = new Date(date + 'T12:00:00Z').getUTCDay();
    const newest = arr => arr.sort((a, b) => String(b.od || '').localeCompare(String(a.od || '')) || b._ts - a._ts)[0] || null;
    const tr = newest(all.filter(x => x.rodzaj === 'trening' && Array.isArray(x.dniTygodnia) && x.dniTygodnia.includes(dow)));
    const t = tr || newest(all.filter(x => x.rodzaj !== 'trening'));
    if (!t) return null;
    const o = { rodzaj: t.rodzaj || 'domyslny' };
    for (const k of BASIC) o[k] = num(t[k]) ? t[k] : null;
    return o;
  }
  function daySummary(user, date, withEntries) {
    const items = collections.list(user.id, 'entries', { from: date, to: date }).items;
    const suma = zero();
    const posilki = {};
    for (const e of items) {
      sumInto(suma, e.wartosci);
      if (withEntries) (posilki[e.meal] ||= []).push(entryOut(e));
    }
    const cel = targetFor(user, date);
    const out = { data: date, suma, cel };
    if (cel) { out.pozostalo = {}; for (const k of BASIC) out.pozostalo[k] = num(cel[k]) ? (k === 'kcal' ? cel[k] - suma[k] : r1(cel[k] - suma[k])) : null; }
    if (withEntries) { out.wpisow = items.length; out.posilki = posilki; }
    return out;
  }

  return {
    /** Narzędzia dla zakresów tokenu (bez uprawnienia – nawet ich nie widać). */
    list(scopes) {
      return TOOL_DEFS.filter(t => scopes.includes(t.scope)).map(t => ({
        name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, ...t.annotations },
        // ChatGPT (Apps SDK): schemat uwierzytelnienia per narzędzie.
        _meta: { securitySchemes: [{ type: 'oauth2', scopes: [t.scope] }] }
      }));
    },
    /** → { result } albo { error } (komunikat dla modelu, po polsku). */
    async call(name, args, { user, scopes }) {
      const def = TOOL_DEFS.find(t => t.name === name);
      if (!def || !tools[name]) return { unknown: true };
      if (!scopes.includes(def.scope)) return { error: 'To połączenie ma tylko odczyt – zapis do dziennika wyłączono na ekranie zgody. Użytkownik może podłączyć asystenta ponownie z zapisem.' };
      try {
        limits.call(user.id);
        return { result: await tools[name](user, args && typeof args === 'object' && !Array.isArray(args) ? args : {}) };
      } catch (e) {
        if (e instanceof ToolError || e instanceof LimitError) return { error: e.message };
        if (e?.status === 400 && e?.msg) return { error: e.msg };   // walidacja kolekcji (HttpError)
        throw e;
      }
    }
  };
}
