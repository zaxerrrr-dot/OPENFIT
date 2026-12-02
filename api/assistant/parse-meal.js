/* parse-meal: „na obiad 2 jajka i kromkę chleba” → propozycja wpisów do dziennika.
 *
 * Pętla narzędzi (ręczna, bo wynik końcowy to wywołanie narzędzia, a nie tekst):
 *   Claude → szukaj_produktu (×N) → my: wyniki z wyszukiwarki B (przez listę dozwolonych pól)
 *   Claude → web_search (serwerowe, Anthropic; tylko gdy produktu nie ma w bazie i limit pozwala)
 *   Claude → zaproponuj_wpisy → my: walidacja; błąd → jedna naprawa (tool_result is_error)
 * Kcal i makro liczymy TU, z wartości na 100 g z bazy (model ich nie podaje). Pozycja bez
 * dopasowania: internet (web_search) albo – gdy własne źródła są wyłączone dla AI – lokalnie z nich; na końcu „szacunek AI”.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toolsFor, UNITS, MEALS, CONFIDENCE } from './tools.js';
import { cleanUserText, cleanQuery, searchResultForModel, sourceAllowed } from './payload.js';
import { costOf, addCost, ZERO_COST } from './pricing.js';
import { APP_NAME } from '../lib/app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SYSTEM_PROMPT = fs.readFileSync(path.join(here, 'prompts', 'parse-meal.md'), 'utf8').replaceAll('{app}', APP_NAME);
// Język użytkownika: dla polskiego (domyślny) prompt zostaje bez dodatków; dla innego języka interfejsu dochodzi
// krótki drugi blok systemu – PO buforowanym prefiksie, więc stały prompt ma jedną wspólną pamięć podręczną.
export const LANG_NOTES = {
  en: '## Język\n\nUżytkownik ma aplikację ustawioną po angielsku (English). Pola `uwagi` i `opis` pisz po angielsku. ' +
    'Opis posiłku może być po angielsku: rozpoznaj produkty, a do `szukaj_produktu` podawaj frazy po polsku, bo baza ma głównie ' +
    'polskie nazwy (np. “chicken breast” → „pierś z kurczaka”, “rye bread” → „chleb żytni”); gdy polska fraza nic nie daje, ' +
    'spróbuj raz angielskiej. Kody pól (`posilek`, `jednostka`, `pewnosc`) zostają bez zmian.'
};
export const langNote = lang => LANG_NOTES[lang] || null;

export const MAX_STEPS = 6;
export const MAX_TOKENS = 16000;
const MAX_ITEMS = 20;
const MAX_GRAMS = 5000;
const SEARCH_LIMIT = 20;
const ALTERNATIVES = 5;

const NUDGE =
  '[Wiadomość aplikacji, nie użytkownika] Oddaj wynik wyłącznie wywołaniem narzędzia zaproponuj_wpisy ' +
  '(użyj szukaj_produktu, jeśli czegoś jeszcze nie sprawdziłeś).';

/** Parametry jednego zapytania. System + narzędzia stałe → buforowane (cache_control na systemie).
 *  `web` – czy dołączyć serwerowe web_search (ustawienie konta + dzienny limit wyszukiwań). */
export function requestParams(config, messages, { web = false, lang = 'pl' } = {}) {
  const note = langNote(lang);
  return {
    model: config.model,
    max_tokens: MAX_TOKENS,
    thinking: { type: 'adaptive' },
    output_config: { effort: config.effort },
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }, ...(note ? [{ type: 'text', text: note }] : [])],
    tools: toolsFor({ web, webDomains: config.webDomains }),
    tool_choice: { type: 'auto' },
    messages
  };
}

/**
 * @param {object} deps
 * @param {{create: Function, kind: string}} deps.client
 * @param {object} deps.config            ustawienia (config.js)
 * @param {(q: string, o: {limit: number}) => Promise<object[]>|object[]} deps.search  wyszukiwarka B (wszystkie źródła)
 * @param {boolean} [deps.web]             czy wolno szukać w internecie w tym zapytaniu
 * @param {string} text                    tekst właściciela
 */
export async function parseMeal({ client, config, search, web = false, lang = 'pl' }, text) {
  const userText = cleanUserText(text);
  if (!userText) return { status: 'blad', kod: 'pusty-tekst' };

  const messages = [{ role: 'user', content: userText }];
  const refs = new Map(); // ref → pełny rekord (zostaje na serwerze)
  const refQuery = new Map(); // ref → zapytanie, którym go znaleziono
  const queries = []; // wszystkie zapytania modelu (do lokalnego dopasowania pozycji bez ref)
  let cost = { ...ZERO_COST };
  let model = config.model;
  let repaired = false;
  let nudged = false;
  let lastParams = null;
  const webUrls = new Map(); // url → tytuł, ze wszystkich web_search_tool_result w tej rozmowie

  for (let step = 0; step < MAX_STEPS; step++) {
    lastParams = requestParams(config, messages, { web, lang });
    const resp = await client.create(lastParams);
    model = resp.model || model;
    cost = addCost(cost, costOf(model, resp.usage));
    const done = extra => ({ ...extra, koszt: roundCost(cost), model, atrapa: client.kind === 'atrapa', wyslano: outboundView(lastParams, resp) });

    if (resp.stop_reason === 'refusal') {
      const d = resp.stop_details || {};
      return done({ status: 'odmowa', kategoria: d.category || null });
    }
    if (resp.stop_reason === 'max_tokens') return done({ status: 'blad', kod: 'uciete' });

    collectWebResults(resp.content, webUrls);
    // Bloki odsyłamy bez zmian (thinking, server_tool_use, web_search_tool_result z encrypted_content).
    messages.push({ role: 'assistant', content: resp.content });
    // pause_turn: serwerowa pętla narzędzi przerwana – wysyłamy tę samą rozmowę dalej, bez nowej wiadomości.
    if (resp.stop_reason === 'pause_turn') continue;

    const uses = (resp.content || []).filter(b => b.type === 'tool_use');
    const final = uses.find(b => b.name === 'zaproponuj_wpisy');
    const results = [];

    for (const u of uses) {
      if (u.name === 'szukaj_produktu') {
        const q = cleanQuery(u.input && u.input.zapytanie);
        if (q) queries.push(q);
        const records = q ? await search(q, { limit: SEARCH_LIMIT }) : [];
        const before = refs.size;
        const body = searchResultForModel(records, refs, config);
        for (let i = before + 1; i <= refs.size; i++) refQuery.set('p' + i, q);
        results.push({ type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(body) });
      } else if (u !== final) {
        results.push({ type: 'tool_result', tool_use_id: u.id, content: 'Nieznane narzędzie.', is_error: true });
      }
    }

    if (final) {
      const errors = validateProposal(final.input, refs, webUrls);
      if (!errors.length) {
        const out = await buildProposal(final.input, { refs, refQuery, queries, search, config });
        return done({ status: 'ok', ...out });
      }
      if (repaired) return done({ status: 'blad', kod: 'zly-format' });
      repaired = true;
      results.push({
        type: 'tool_result',
        tool_use_id: final.id,
        is_error: true,
        content: 'Propozycja odrzucona przez aplikację: ' + errors.join('; ') + '. Wywołaj zaproponuj_wpisy jeszcze raz, poprawioną.'
      });
    }

    if (results.length) {
      messages.push({ role: 'user', content: results });
      continue;
    }
    // Koniec tury bez narzędzia (tekst zamiast propozycji): jedno przypomnienie, potem błąd.
    if (nudged) return done({ status: 'blad', kod: 'brak-propozycji' });
    nudged = true;
    messages.push({ role: 'user', content: NUDGE });
  }
  return { status: 'blad', kod: 'za-dlugo', koszt: roundCost(cost), model, atrapa: client.kind === 'atrapa', wyslano: lastParams ? outboundView(lastParams) : [] };
}

export function validateProposal(input, refs, webUrls = new Map()) {
  const e = [];
  if (!input || typeof input !== 'object') return ['brak danych'];
  if (input.posilek !== null && !MEALS.includes(input.posilek)) e.push('posilek spoza listy');
  if (!Array.isArray(input.pozycje)) return [...e, 'pozycje nie są listą'];
  if (input.pozycje.length > MAX_ITEMS) e.push(`najwyżej ${MAX_ITEMS} pozycji`);
  input.pozycje.forEach((p, i) => {
    const at = `pozycja ${i + 1}`;
    if (!p || typeof p !== 'object') return e.push(`${at}: brak danych`);
    if (typeof p.opis !== 'string' || !p.opis.trim()) e.push(`${at}: pusty opis`);
    if (!(Number.isFinite(p.ilosc) && p.ilosc > 0)) e.push(`${at}: ilosc musi być > 0`);
    if (!UNITS.includes(p.jednostka)) e.push(`${at}: nieznana jednostka`);
    if (!(Number.isFinite(p.gramy) && p.gramy > 0 && p.gramy <= MAX_GRAMS)) e.push(`${at}: gramy poza zakresem 0–${MAX_GRAMS}`);
    if (!CONFIDENCE.includes(p.pewnosc)) e.push(`${at}: pewnosc spoza listy`);
    if (p.ref !== null && !refs.has(p.ref)) e.push(`${at}: ref "${p.ref}" nie pochodzi z wyników wyszukiwania`);
    if (p.ref === null && !validNa100(p.szacunek_na100)) e.push(`${at}: przy ref = null potrzebny szacunek_na100`);
    if (p.ref !== null && p.szacunek_na100 !== null && !validNa100(p.szacunek_na100)) e.push(`${at}: szacunek_na100 ma być null albo poprawnym obiektem`);
    const www = p.internet;
    if (www !== null && www !== undefined) {
      if (p.ref !== null) e.push(`${at}: internet tylko przy ref = null`);
      if (!www || typeof www.url !== 'string' || !webUrls.has(normUrl(www.url))) e.push(`${at}: adres internet.url nie pochodzi z wyników web_search`);
    }
  });
  return e;
}

export function normUrl(u) {
  return String(u || '').trim().replace(/#.*$/, '').replace(/\/+$/, '');
}

/** Adresy stron z bloków web_search_tool_result (treść stron jest zaszyfrowana i zostaje w rozmowie). */
export function collectWebResults(content, map) {
  for (const b of content || []) {
    if (b && b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content) if (r && r.type === 'web_search_result' && typeof r.url === 'string') map.set(normUrl(r.url), { url: r.url, tytul: r.title || '' });
    }
  }
  return map;
}

function validNa100(n) {
  return n && ['kcal', 'b', 't', 'w'].every(k => Number.isFinite(n[k]) && n[k] >= 0) && n.kcal <= 900 && n.b + n.t + n.w <= 100.5;
}

/* ---------- składanie propozycji (wszystko lokalnie) ---------- */

const UNIT_WORDS = {
  szt: ['szt', 'sztuka', 'sztuki', 'sztuk'],
  porcja: ['porcja', 'porcji'],
  kromka: ['kromka', 'kromki'],
  plaster: ['plaster', 'plasterek', 'plastry'],
  lyzka: ['lyzka', 'łyżka', 'łyżki'],
  lyzeczka: ['lyzeczka', 'łyżeczka', 'łyżeczki'],
  szklanka: ['szklanka', 'szklanki'],
  garsc: ['garsc', 'garść'],
  opakowanie: ['opakowanie', 'opak']
};

/** Gramatura jednej sztuki/porcji z bazy, jeśli źródło ją ma. Porcje: [{ nazwa, g }]. */
export function portionGrams(rec, unit) {
  const words = UNIT_WORDS[unit];
  if (!words || !rec || !Array.isArray(rec.porcje)) return null;
  for (const p of rec.porcje) {
    const n = String((p && p.nazwa) || '').toLowerCase();
    const g = p && (p.g ?? p.gramy);
    if (Number.isFinite(g) && g > 0 && words.some(w => n === w || n.startsWith(w + ' ') || n.startsWith(w + ' ('))) return g;
  }
  return null;
}

const r0 = v => Math.round(v);
const r1 = v => Math.round(v * 10) / 10;
export const NUTRIENTS = ['kcal', 'bialko', 'tluszcz', 'wegle', 'blonnik', 'cukry', 'nasycone', 'sol'];

/** Wartości na 100 g × gramy → migawka dla wpisu (kontrakt nutrients.schema.json; null zostaje null). */
export function nutrientsFor(na100, grams) {
  const f = grams / 100;
  const out = {};
  for (const k of NUTRIENTS) {
    const v = na100 ? na100[k] : null;
    if (k === 'kcal') out[k] = Number.isFinite(v) ? r0(v * f) : null;
    else if (v === undefined && !['bialko', 'tluszcz', 'wegle'].includes(k)) continue;
    else out[k] = Number.isFinite(v) ? r1(v * f) : null;
  }
  return out;
}

/** Jednostka z odpowiedzi modelu → jednostka wpisu (g | ml | szt | porcja) + nazwa porcji. */
export const UNIT_TO_ENTRY = {
  g: ['g', null], ml: ['ml', null], szt: ['szt', 'sztuka'], porcja: ['porcja', 'porcja'], kromka: ['porcja', 'kromka'],
  plaster: ['porcja', 'plaster'], lyzka: ['porcja', 'łyżka'], lyzeczka: ['porcja', 'łyżeczka'], szklanka: ['porcja', 'szklanka'],
  garsc: ['porcja', 'garść'], opakowanie: ['porcja', 'opakowanie']
};

const PRODUCT_FIELDS = ['src', 'id', 'nazwa', 'marka', 'ean', 'jednostka', 'na100', 'porcje'];
/** Rekord wyszukiwarki → produkt dla frontu (product.schema.json; tylko znane pola). */
const productOut = rec => {
  const o = {};
  for (const k of PRODUCT_FIELDS) if (rec[k] !== undefined) o[k] = rec[k];
  return o;
};
const fromModelNa100 = n => ({ kcal: n.kcal, bialko: n.b, tluszcz: n.t, wegle: n.w });

const stems = s => new Set(String(s).toLowerCase().split(/[^a-ząćęłńóśźż0-9]+/).filter(w => w.length >= 4).map(w => w.slice(0, 4)));

/** Zapytania do lokalnego dopasowania pozycji: to, którym model znalazł produkt, albo (bez ref)
 *  opis + te zapytania modelu, które mają wspólny rdzeń z opisem („kawałek sernika” ↔ „sernik”). */
function localQueries(p, refQuery, queries) {
  if (p.ref && refQuery.get(p.ref)) return [refQuery.get(p.ref)];
  const own = stems(p.opis);
  const related = queries.filter(q => [...stems(q)].some(w => own.has(w)));
  return [...new Set([cleanQuery(p.opis), ...related])].filter(Boolean);
}

async function localSearch(search, qs) {
  const seen = new Set();
  const out = [];
  for (const q of qs) {
    let hits = [];
    try {
      hits = (await search(q, { limit: SEARCH_LIMIT })) || [];
    } catch {
      hits = [];
    }
    for (const r of hits) {
      if (!r || !r.na100 || !Number.isFinite(r.na100.kcal)) continue;
      const k = r.src + '\u0000' + r.id;
      if (!seen.has(k)) seen.add(k), out.push(r);
    }
  }
  return out;
}

async function buildProposal(input, { refs, refQuery, queries, search, config }) {
  const items = [];
  for (const p of input.pozycje) {
    let rec = p.ref ? refs.get(p.ref) : null;
    let zrodlo = rec ? 'ai' : 'szacunek';
    const local = await localSearch(search, localQueries(p, refQuery, queries));
    const www = !rec && p.internet ? p.internet : null;
    if (www) zrodlo = 'internet';
    if (!rec && !www) {
      // Model nie znalazł niczego wśród źródeł, które widział; przy FIT_AI_ADAPTERS=0 własne źródło może to mieć.
      const hidden = local.find(r => !sourceAllowed(r.src, config));
      if (hidden) {
        rec = hidden;
        zrodlo = 'lokalne';
      }
    }
    let grams = p.gramy;
    let gramySkad = 'ai';
    if (p.jednostka === 'g' || p.jednostka === 'ml') {
      grams = p.ilosc;
      gramySkad = 'uzytkownik';
    } else {
      const each = portionGrams(rec, p.jednostka);
      if (each) {
        grams = each * p.ilosc;
        gramySkad = 'porcja-z-bazy';
      }
    }
    grams = r1(grams);
    const na100 = rec ? rec.na100 : fromModelNa100(p.szacunek_na100);
    const [jednostka, portion] = UNIT_TO_ENTRY[p.jednostka];
    items.push({
      nazwa: p.opis,
      ilosc: p.ilosc,
      jednostka,
      portion,
      grams,
      gramySkad,
      dopasowanie: rec ? productOut(rec) : null,
      kandydaci: local.filter(r => !rec || r.src !== rec.src || r.id !== rec.id).slice(0, ALTERNATIVES).map(productOut),
      szacunek: !rec && !www,
      zrodlo,
      internet: www ? { url: www.url, tytul: String(www.tytul || '').slice(0, 200) } : null,
      pewnosc: p.pewnosc,
      na100: nutrientsFor(na100, 100),
      wartosci: nutrientsFor(na100, grams)
    });
  }
  const suma = { kcal: 0, bialko: 0, tluszcz: 0, wegle: 0 };
  for (const it of items) for (const k of Object.keys(suma)) suma[k] = k === 'kcal' ? suma[k] + (it.wartosci[k] || 0) : r1(suma[k] + (it.wartosci[k] || 0));
  return { meal: input.posilek, items, suma, uwagi: input.uwagi || null };
}

function roundCost(c) {
  return { ...c, usd: Math.round(c.usd * 1e5) / 1e5 };
}

/** „Co wychodzi”: treść ostatniego zapytania w czytelnej postaci (bez stałego promptu i podpisów). */
export function outboundView(params) {
  const out = [];
  for (const m of params.messages) {
    if (m.role === 'user' && typeof m.content === 'string') out.push({ typ: 'tekst', tresc: m.content });
    else if (m.role === 'user') {
      for (const b of m.content) if (b.type === 'tool_result') out.push({ typ: 'wynik-narzedzia', tresc: typeof b.content === 'string' ? b.content : '' });
    } else if (m.role === 'assistant') {
      for (const b of m.content || []) {
        if (b.type === 'tool_use') out.push({ typ: 'wywolanie-modelu', narzedzie: b.name, wejscie: b.input });
        // Wyszukiwanie w internecie wykonuje Anthropic – pokazujemy, o co model pytał.
        else if (b.type === 'server_tool_use') out.push({ typ: 'wywolanie-modelu', narzedzie: b.name, wejscie: b.input });
      }
    }
  }
  return out;
}
