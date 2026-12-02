/* Cennik i liczenie kosztu jednego zapytania do Claude.
 *
 * Stawki w USD za 1 mln tokenów (cennik Anthropic, stan 2026-11). Zapis do pamięci podręcznej
 * (5 min) kosztuje 1,25× stawki wejścia, odczyt – stała stawka z cennika. Model, który faktycznie
 * odpowiedział, bywa inny niż zamówiony (fallback po odmowie) – liczymy po `response.model`,
 * a nieznany model liczymy stawką domyślnego (ostrożnie: zawyża raczej niż zaniża).
 */
export const DEFAULT_MODEL = 'claude-opus-5-5';

export const PRICES = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cacheRead: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 }
};

// Serwerowe narzędzie web search: 10 USD za 1000 wyszukiwań (+ tokeny wyników jako wejście).
export const WEB_SEARCH_USD = 0.01;

export function priceOf(model) {
  return PRICES[model] || PRICES[DEFAULT_MODEL];
}

/** Zużycie z `response.usage` → liczby tokenów + koszt w USD. */
export function costOf(model, usage) {
  const u = usage || {};
  const t = {
    input: num(u.input_tokens),
    output: num(u.output_tokens),
    cacheWrite: num(u.cache_creation_input_tokens),
    cacheRead: num(u.cache_read_input_tokens),
    webSearches: num(u.server_tool_use && u.server_tool_use.web_search_requests)
  };
  const p = priceOf(model);
  const usd = (t.input * p.input + t.cacheWrite * p.input * 1.25 + t.cacheRead * p.cacheRead + t.output * p.output) / 1e6 + t.webSearches * WEB_SEARCH_USD;
  return { ...t, usd };
}

export function addCost(a, b) {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    cacheRead: a.cacheRead + b.cacheRead,
    webSearches: (a.webSearches || 0) + (b.webSearches || 0),
    usd: a.usd + b.usd
  };
}

export const ZERO_COST = Object.freeze({ input: 0, output: 0, cacheWrite: 0, cacheRead: 0, webSearches: 0, usd: 0 });

function num(v) {
  return Number.isFinite(v) && v > 0 ? v : 0;
}
