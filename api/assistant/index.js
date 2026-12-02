/* Moduł asystenta AI (Claude, tylko tekst) – trasy `/api/assistant/*`.
 *
 * Podłączany przez `api/lib/modules.js` (agent A): `createModule(ctx)` → { routes } z `auth: 'session'`
 * – sesję właściciela sprawdza serwer PRZED handlerem. Handlery same wysyłają odpowiedź.
 * Klucz API: wyłącznie zmienna ANTHROPIC_API_KEY (plik .env poza repo), nigdy w repo/obrazie/logach.
 *
 * Logi: tylko kody błędów i liczby. Nigdy tekst właściciela, nazwy produktów ani klucz.
 */
import { send, readJson, HttpError } from './http.js';
import { loadConfig, loadCaps, updateConfig, apiKey, fixtureMode } from './config.js';
import { checkBudget, record } from './budget.js';
import { createClaudeClient, classifyError } from './client.js';
import { parseMeal } from './parse-meal.js';
import { MEALS } from './tools.js';
import { searchAll } from '../sources/registry.js';

// Szacunek kosztu jednego opisu posiłku (2 wywołania, prompt z pamięci podręcznej) – do ekranu
// ustawień (pierwsze zapytanie po 5 min przerwy zapisuje prompt do pamięci podręcznej). 
export const EST_USD_PER_REQUEST = 0.025;

const MESSAGES = {
  nieskonfigurowany: 'Asystent nieskonfigurowany – brak klucza API Claude na serwerze.',
  wylaczony: 'Asystent jest wyłączony w ustawieniach.',
  'limit-zapytan': 'Dzisiejszy limit zapytań do asystenta został wykorzystany.',
  'limit-kwoty': 'Dzisiejszy limit kosztu asystenta został wykorzystany.',
  'limit-serwera': 'Dzisiejszy łączny limit kosztu asystenta na serwerze został wykorzystany.',
  zajety: 'Asystent jeszcze odpowiada na poprzednie pytanie.',
  odmowa: 'Claude odmówił odpowiedzi na ten opis. Spróbuj opisać posiłek inaczej albo dodaj produkty ręcznie.',
  'pusty-tekst': 'Napisz, co zjadłeś.',
  uciete: 'Odpowiedź była za długa. Podziel opis na mniejsze części.',
  'zly-format': 'Asystent zwrócił niepoprawną propozycję. Spróbuj jeszcze raz.',
  'brak-propozycji': 'Asystent nie przygotował propozycji. Spróbuj opisać posiłek inaczej.',
  'za-dlugo': 'Asystent nie skończył w limicie kroków. Podziel opis na mniejsze części.',
  klucz: 'Klucz API Claude został odrzucony. Sprawdź ANTHROPIC_API_KEY na serwerze.',
  przeciazenie: 'Usługa Claude jest chwilowo przeciążona. Spróbuj za chwilę.',
  czas: 'Claude nie odpowiedział w czasie. Spróbuj za chwilę.',
  polaczenie: 'Brak połączenia z usługą Claude.',
  zadanie: 'Usługa Claude odrzuciła zapytanie (błąd aplikacji).',
  dostawca: 'Błąd usługi Claude.',
  wewnetrzny: 'Błąd asystenta.'
};
const fail = (status, code, extra = {}) => new HttpError(status, code, MESSAGES[code] || code, extra);

/**
 * @param {object} o
 * @param {string} o.dataDir                  katalog danych (/var/lib/openfit/…)
 * @param {Function} o.search                 async (q, {limit}) → produkty (product.schema.json), wszystkie źródła
 * @param {Function} [o.restrictedSources]  () → Set id źródeł objętych przełącznikiem FIT_AI_ADAPTERS
 * @param {object} [o.env]                    process.env
 * @param {Function} [o.clientFactory]        do testów: zamiast createClaudeClient
 */
export function createAssistant({ dataDir, search, restrictedSources, env = process.env, clientFactory = createClaudeClient }) {
  const busy = new Set(); // konta, dla których trwa zapytanie (jedno naraz na konto)
  const lastOutbound = new Map(); // konto → ostatni ładunek (tylko w pamięci)

  function state(konto) {
    const caps = loadCaps(dataDir);
    const config = loadConfig(dataDir, konto);
    const atrapa = fixtureMode(env);
    const hasKey = Boolean(apiKey(env));
    const budget = checkBudget(dataDir, konto, config, caps);
    const status = !config.enabled ? 'wylaczony' : !hasKey && !atrapa ? 'nieskonfigurowany' : !budget.ok ? 'limit' : 'gotowy';
    return { config, caps, atrapa, hasKey, usage: budget.usage, budget, status };
  }

  function configView(konto) {
    const s = state(konto);
    const u = s.usage;
    return {
      enabled: s.config.enabled,
      provider: 'anthropic',
      model: s.config.model,
      hasKey: s.hasKey,
      dailyLimit: s.config.dailyLimit,
      usedToday: u.requests,
      status: s.status,
      atrapa: s.atrapa,
      effort: s.config.effort,
      dailyUsdLimit: s.config.dailyUsdLimit,
      // Pola z prośby F 2.12 (internet, limity serwera) – do dopisania w assistant-config.schema.json:
      webSearch: s.config.webSearch,
      adaptersToAI: adaptersToAI(env), // tylko do odczytu – przełącznik serwera (FIT_AI_ADAPTERS)
      webDomains: s.config.webDomains,
      dailyWebSearchLimit: s.config.dailyWebSearchLimit,
      caps: s.caps,
      usage: {
        day: u.day,
        requests: u.requests,
        refused: u.refused,
        input: u.input,
        output: u.output,
        cacheWrite: u.cacheWrite,
        cacheRead: u.cacheRead,
        webSearches: u.webSearches,
        usd: Math.round(u.usd * 1e4) / 1e4
      },
      estUsdPerRequest: EST_USD_PER_REQUEST
    };
  }

  async function handleParseMeal(req, res, konto, admin, info = {}) {
    const body = await readJson(req, 16 * 1024);
    const text = body.text;
    if (typeof text !== 'string' || !text.trim() || text.length > 1000) throw new HttpError(400, 'tekst', 'Pole text: 1–1000 znaków.');
    if (body.meal !== undefined && !MEALS.includes(body.meal)) throw new HttpError(400, 'meal', 'Nieznany posiłek.');

    const s = state(konto);
    if (s.status === 'wylaczony') throw fail(503, 'wylaczony');
    if (s.status === 'nieskonfigurowany') throw fail(503, 'nieskonfigurowany');
    if (!s.budget.ok) throw fail(429, s.budget.reason);
    if (busy.has(konto)) throw fail(429, 'zajety', { retryAfter: 5 });

    busy.add(konto);
    try {
      const client = await clientFactory({ apiKey: apiKey(env), fixture: s.atrapa });
      if (!client) throw fail(503, 'nieskonfigurowany');
      let result;
      try {
        const config = { ...s.config, adaptersToAI: adaptersToAI(env), ...(restrictedSources ? { restrictedSources: restrictedSources() } : {}) };
        // Widz konta dla wyszukiwarki (widoczność źródeł `owner`) – BEZ id: własne produkty konta nie idą do AI.
        const u = info.user || {};
        const widz = { id: null, owner: !!u.owner, admin: !!u.admin };
        const searchKonta = (q, o = {}) => search(q, { ...o, viewer: widz });
        // język odpowiedzi asystenta = język interfejsu użytkownika (Accept-Language → res.fitLang, lib/i18n.js)
        result = await parseMeal({ client, config, search: searchKonta, web: s.budget.web, lang: res.fitLang || 'en' }, text);
      } catch (err) {
        const code = err instanceof HttpError ? err.code : classifyError(err);
        console.warn('[asystent] błąd dostawcy:', code, err && err.status ? err.status : '');
        if (code === 'klucz' || code === 'przeciazenie' || code === 'polaczenie' || code === 'czas') throw fail(503, code, { retryAfter: 30 });
        throw fail(502, code);
      }
      if (result.koszt) record(dataDir, konto, result.koszt, { refused: result.status === 'odmowa' });
      lastOutbound.set(konto, { czas: new Date().toISOString(), elementy: result.wyslano || [] });
      if (result.status === 'odmowa') throw fail(422, 'odmowa', { kategoria: result.kategoria });
      if (result.status !== 'ok') throw fail(result.kod === 'pusty-tekst' ? 400 : 502, result.kod);
      send(res, 200, {
        items: result.items,
        meal: body.meal || result.meal || null,
        uwagi: result.uwagi,
        suma: result.suma,
        koszt: result.koszt,
        model: result.model,
        atrapa: result.atrapa,
        internet: s.budget.web
      });
    } finally {
      busy.delete(konto);
    }
  }

  // handler(req, res, { session }) – konto z sesji (A: session.userId; do czasu kont – 'wlasciciel').
  const wrap = fn => async (req, res, info = {}) => {
    try {
      const konto = accountOf(info.session);
      if (!konto) throw new HttpError(401, 'brak-konta', '');
      await fn(req, res, konto, isAdmin(info.session), info);
    } catch (err) {
      if (!(err instanceof HttpError)) {
        console.warn('[asystent] błąd wewnętrzny:', err && err.name);
        return send(res, 500, { error: 'wewnetrzny', message: MESSAGES.wewnetrzny });
      }
      if (err.status === 401) {
        res.writeHead(401);
        return res.end();
      }
      const headers = err.extra && err.extra.retryAfter ? { 'Retry-After': String(err.extra.retryAfter) } : {};
      send(res, err.status, { error: err.code, message: err.msg, ...(err.extra || {}) }, headers);
    }
  };

  return {
    routes: {
      'GET /api/assistant/config': wrap(async (req, res, konto) => send(res, 200, configView(konto))),
      'PUT /api/assistant/config': wrap(async (req, res, konto, admin) => {
        const r = updateConfig(dataDir, konto, await readJson(req, 4 * 1024), { admin });
        if (r.error) throw new HttpError(400, 'ustawienia', r.error);
        send(res, 200, configView(konto));
      }),
      'POST /api/assistant/parse-meal': wrap(handleParseMeal),
      // Ekran „co wychodzi”: ostatnie zapytanie konta dokładnie tak, jak poszło do Claude (bez stałego
      // promptu). Tylko w pamięci procesu – restart czyści.
      'GET /api/assistant/outbound': wrap(async (req, res, konto) => send(res, 200, lastOutbound.get(konto) || { czas: null, elementy: [] }))
    },
    configView
  };
}

/** Administrator może podnosić limity serwera. Fundament jednokontowy (sesja bez userId) = właściciel = admin. */
export function isAdmin(session) {
  if (!session) return false;
  if (session.admin === true || session.role === 'admin') return true;
  return session.userId === undefined && session.accountId === undefined;
}

/** Przełącznik serwera: wyniki z własnych źródeł (adapterów) do Claude. Domyślnie TAK; FIT_AI_ADAPTERS=0 wyłącza. */
export function adaptersToAI(env = process.env) {
  return env.FIT_AI_ADAPTERS !== '0';
}

const KONTO = /^[A-Za-z0-9_-]{1,64}$/;
/** Id konta z sesji. Aplikacja wielokontowa (A): `session.userId`. Fundament jednokontowy: 'wlasciciel'. */
export function accountOf(session) {
  if (!session) return 'wlasciciel'; // wywołanie bez informacji o sesji (testy modułu; serwer zawsze ją podaje)
  const id = session.userId ?? session.accountId ?? 'wlasciciel';
  const s = String(id);
  return KONTO.test(s) ? s : null;
}

// Trasy czekające na dopisanie do api/openapi.yaml przez A. Test
// „kontrakt = kod” nie pozwala wystawić trasy spoza kontraktu – po dopisaniu usunąć z listy.
export const PENDING_CONTRACT = [];

export function createModule(ctx) {
  const { routes } = createAssistant({
    dataDir: ctx.config.dataDir,
    // Wyszukiwarka B (ranking, deduplikacja), gdy serwer ją podaje; inaczej podstawowa A. `viewer` = widz konta.
    search: (q, { limit = 20, viewer = null } = {}) => (ctx.wyszukiwarka
      ? ctx.wyszukiwarka.search(q, { limit, viewer })
      : searchAll(ctx.registry, q, { limit, user: viewer })),
    restrictedSources: () => new Set([...ctx.registry.info().filter(s => s.rodzaj === 'adapter').map(s => s.id)])
  });
  return {
    routes: Object.fromEntries(
      Object.entries(routes)
        .filter(([k]) => !PENDING_CONTRACT.includes(k))
        .map(([k, handler]) => [k, { auth: 'session', handler }])
    )
  };
}
