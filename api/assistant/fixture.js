/* Atrapa Claude – bez sieci, bez klucza.
 *
 * 1. Scenariusze nagrane (`fixtures/parse-meal.json`): dla znanego tekstu zwraca po kolei zapisane
 *    odpowiedzi w kształcie Messages API (tool_use → zaproponuj_wpisy, odmowa, tekst bez narzędzia…).
 *    `{{ref:fraza}}` w nagraniu zamienia się na ref pierwszego wyniku wyszukiwania tej frazy, który
 *    model dostał w tool_result – nagranie działa na dowolnej atrapie wyszukiwarki.
 * 2. Symulacja dla każdego innego tekstu: dzieli opis na części („,”, „ i ”, „oraz”), szuka każdej
 *    części i wybiera pierwszy wynik. Dzięki temu ekran działa w trybie atrapy na dowolnym wpisie.
 *
 * Każde zapytanie jest zapisywane w `calls` (głęboka kopia) – testy sprawdzają na nich, co
 * naprawdę wyszłoby do dostawcy.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let scenarios = null;

export function loadScenarios() {
  if (!scenarios) {
    scenarios = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'parse-meal.json'), 'utf8')).scenarios;
  }
  return scenarios;
}

const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

// Ostatnio utworzona atrapa – testy całego serwera sprawdzają na niej, co wyszłoby do dostawcy.
export let lastFixtureClient = null;

export function createFixtureClient({ scenarioList } = {}) {
  const calls = [];
  let step = 0;
  let scenario;
  lastFixtureClient = {
    kind: 'atrapa',
    calls,
    async create(params) {
      calls.push(JSON.parse(JSON.stringify(params)));
      const text = firstUserText(params.messages);
      if (scenario === undefined) {
        scenario = (scenarioList || loadScenarios()).find(s => norm(s.text) === norm(text)) || null;
      }
      const toolResults = collectToolResults(params.messages);
      let msg;
      if (scenario) {
        const raw = scenario.responses[Math.min(step, scenario.responses.length - 1)];
        msg = fillRefs(raw, toolResults);
      } else {
        msg = simulate(text, step, toolResults);
      }
      step += 1;
      return { id: 'msg_atrapa_' + step, type: 'message', role: 'assistant', model: params.model, stop_details: null, ...msg };
    }
  };
  return lastFixtureClient;
}

function firstUserText(messages) {
  const m = (messages || []).find(x => x.role === 'user');
  if (!m) return '';
  if (typeof m.content === 'string') return m.content;
  return (m.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
}

/** zapytanie → wyniki, ze wszystkich tool_result w historii. */
function collectToolResults(messages) {
  const byId = new Map();
  for (const m of messages || []) {
    if (m.role !== 'assistant' || !Array.isArray(m.content)) continue;
    for (const b of m.content) if (b.type === 'tool_use' && b.name === 'szukaj_produktu') byId.set(b.id, b.input.zapytanie);
  }
  const out = new Map();
  for (const m of messages || []) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const b of m.content) {
      if (b.type !== 'tool_result' || !byId.has(b.tool_use_id)) continue;
      try {
        const c = typeof b.content === 'string' ? b.content : b.content.map(x => x.text).join('');
        out.set(byId.get(b.tool_use_id), JSON.parse(c).wyniki || []);
      } catch {
        out.set(byId.get(b.tool_use_id), []);
      }
    }
  }
  return out;
}

function fillRefs(raw, toolResults) {
  const s = JSON.stringify(raw).replace(/"\{\{ref:([^}]*)\}\}"/g, (_, q) => {
    const hits = toolResults.get(q) || [];
    return hits[0] ? JSON.stringify(hits[0].ref) : 'null';
  });
  return JSON.parse(s);
}

const USAGE_1 = { input_tokens: 60, output_tokens: 220, cache_creation_input_tokens: 0, cache_read_input_tokens: 2200 };
const USAGE_2 = { input_tokens: 850, output_tokens: 330, cache_creation_input_tokens: 0, cache_read_input_tokens: 2200 };

const NUM = /^(\d+(?:[.,]\d+)?)\s*(g|gram\w*|ml|szt\w*|kromk\w*|plastr\w*|plaster|łyżecz\w*|łyżk\w*|łyżek|szklank\w*|garś\w*)?\s+(.*)$/i;

function parsePart(part) {
  const m = NUM.exec(part.trim());
  if (!m) return { opis: part.trim(), ilosc: 1, jednostka: 'porcja', gramy: 100, fraza: part.trim() };
  const n = Number(m[1].replace(',', '.'));
  const u = (m[2] || '').toLowerCase();
  const unit = u.startsWith('g') && !u.startsWith('gar') ? 'g' : u === 'ml' ? 'ml' : u.startsWith('kromk') ? 'kromka'
    : u.startsWith('plast') ? 'plaster' : u.startsWith('łyżecz') ? 'lyzeczka' : u.startsWith('łyż') ? 'lyzka'
    : u.startsWith('szklan') ? 'szklanka' : u.startsWith('gar') ? 'garsc' : 'szt';
  const each = { g: 1, ml: 1, kromka: 35, plaster: 15, lyzeczka: 5, lyzka: 10, szklanka: 250, garsc: 30, szt: 60 }[unit];
  return { opis: part.trim(), ilosc: n, jednostka: unit, gramy: n * each, fraza: m[3].trim() };
}

function simulate(text, step, toolResults) {
  const body = text.replace(/^(zjad\w*|wypi\w*|na (śniadanie|obiad|kolację|kolacje|podwieczorek)|dziś|dzisiaj)\s*/gi, '');
  const parts = body.split(/,|\s+i\s+|\s+oraz\s+/i).map(s => s.trim()).filter(Boolean).slice(0, 8).map(parsePart);
  if (step === 0) {
    return {
      stop_reason: 'tool_use',
      usage: USAGE_1,
      content: [
        { type: 'thinking', thinking: '', signature: 'atrapa' },
        ...parts.map((p, i) => ({ type: 'tool_use', id: 'toolu_atrapa_' + i, name: 'szukaj_produktu', input: { zapytanie: p.fraza.slice(0, 80) } }))
      ]
    };
  }
  return {
    stop_reason: 'tool_use',
    usage: USAGE_2,
    content: [
      {
        type: 'tool_use',
        id: 'toolu_atrapa_final',
        name: 'zaproponuj_wpisy',
        input: {
          posilek: null,
          pozycje: parts.map(p => {
            const hit = (toolResults.get(p.fraza.slice(0, 80)) || [])[0];
            return {
              opis: p.opis, ilosc: p.ilosc, jednostka: p.jednostka, gramy: p.gramy,
              ref: hit ? hit.ref : null,
              szacunek_na100: hit ? null : { kcal: 150, b: 5, t: 5, w: 20 },
              pewnosc: hit ? 'srednia' : 'niska'
            };
          }),
          uwagi: 'Tryb atrapy – odpowiedź symulowana, bez Claude.'
        }
      }
    ]
  };
}
