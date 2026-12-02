// Moduł integracji z Habcore Gym (agent E). Podłączenie: api/lib/modules.js → createModule(ctx) → { routes }.
//
// Interfejs serwera A: trasa = { auth, handler(req, res, { params, query, session, ip, send }) }, klucz
// 'METODA /ścieżka/{param}'. auth: 'session' (serwer sprawdza sesję właściciela), 'self' (serwer NIE sprawdza –
// handler sam wymaga tokenu on_… / kodu i odpowiada 401 bez treści), 'public' (tylko preflight CORS).
// Wyłącznik INTEGRATION_ENABLED=0 (domyślnie): lib/modules.js#gate podmienia te trasy na martwe; createModule
// i tak musi się dać zbudować bez błędu (nie dotyka bazy przy tworzeniu).
//
// Trasy:
//   POST    /api/integration/pair-code            (sesja)        → { code, expiresAt }
//   GET     /api/integration/tokens               (sesja)        → { items }
//   DELETE  /api/integration/tokens/{id}          (sesja)        → 204 | 404
//   POST    /api/v1/integration/pair/redeem       (kod w treści) → { token, scopes } | 401 | 429
//   GET     /api/v1/integration/summary           (Bearer on_…)  → opennutrition.summary.v1 | 401 | 429
//   OPTIONS /api/v1/integration/pair/redeem|summary                → 204 (CORS tylko dla dozwolonych originów)
// Token `on_…` działa WYŁĄCZNIE tutaj (serwer A nie uznaje go za sesję – inny prefiks i tabela).
import { buildSummary, cleanRange } from './summary.js';
import { createPairCode, redeemCode, checkToken, listTokens, revokeToken, APP, SCOPE } from './tokens.js';
import { Limiter } from './rate.js';
import { corsHeaders, allowedOrigins } from './cors.js';

export const name = 'integration';

const SEC = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

function reply(res, status, body, headers = {}) {
  if (res.headersSent) return;
  const h = { ...SEC, ...headers };
  if (body === undefined || body === null || status === 204 || status === 401) { res.writeHead(status, h); res.end(); return; }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...h });
  res.end(JSON.stringify(body));
}

async function readBody(req, limit = 4096) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) return null; chunks.push(c); }
  try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

/**
 * Trasy modułu. `opts.db` – dziennik (node:sqlite), `opts.origins` – dozwolone originy (domyślnie z
 * INTEGRATION_ORIGINS; domyślnie dowolny – echo originu bez credentials, zob. cors.js), `opts.now` – zegar (testy).
 */
export function createIntegration(opts = {}) {
  const db = opts.db;
  const now = opts.now || (() => Date.now());
  const origins = opts.origins || allowedOrigins(process.env.INTEGRATION_ORIGINS);
  // Limity: złe kody – jak logowanie (10 / 15 min na adres, 30 łącznie); złe tokeny – 20 / 15 min na adres;
  // poprawne odczyty – 120 / min na token (Gym czyta co najwyżej co 30 min na ekran).
  const badCode = new Limiter({ max: 10, windowMs: 15 * 60e3, now });
  const badCodeAll = new Limiter({ max: 30, windowMs: 15 * 60e3, now });
  const badToken = new Limiter({ max: 20, windowMs: 15 * 60e3, now });
  const reads = new Limiter({ max: 120, windowMs: 60e3, now });
  const cors = req => corsHeaders(req.headers.origin, origins);
  const ipOf = (req, h) => h?.ip || req.socket?.remoteAddress || '?';

  const uidOf = h => h?.session?.user?.id ?? h?.user?.id ?? h?.session?.userId ?? null;

  const preflight = { auth: 'public', handler: (req, res) => reply(res, 204, null, cors(req)) };

  const redeem = { auth: 'self', async handler(req, res, h) {
    const hd = cors(req);
    const ip = ipOf(req, h);
    if (badCode.blocked(ip) || badCodeAll.blocked('*')) return reply(res, 429, { error: 'za-duzo-prob' }, { ...hd, 'Retry-After': '900' });
    const body = await readBody(req);
    if (!body) return reply(res, 400, { error: 'zly-json' }, hd);
    if (body.app !== undefined && body.app !== APP) return reply(res, 400, { error: 'zla-aplikacja' }, hd);
    if (body.scopes !== undefined && (!Array.isArray(body.scopes) || body.scopes.some(s => s !== SCOPE))) return reply(res, 400, { error: 'zly-zakres' }, hd);
    const out = redeemCode(db, body.code, { now: now() });
    if (!out) { badCode.hit(ip); badCodeAll.hit('*'); return reply(res, 401, null, hd); }
    return reply(res, 200, out, hd);
  } };

  const summary = { auth: 'self', handler(req, res, h) {
    const hd = cors(req);
    const ip = ipOf(req, h);
    if (badToken.blocked(ip)) return reply(res, 429, { error: 'za-duzo-prob' }, { ...hd, 'Retry-After': '900' });
    const tok = checkToken(db, req.headers.authorization, now());
    if (!tok) { badToken.hit(ip); return reply(res, 401, null, hd); }
    if (reads.blocked(tok.id)) return reply(res, 429, { error: 'za-czesto' }, { ...hd, 'Retry-After': '60' });
    reads.hit(tok.id);
    const q = h?.query || new URL(req.url, 'http://x').searchParams;
    const range = cleanRange(q.get('from'), q.get('to'));
    if (!range) return reply(res, 400, { error: 'zly-zakres-dat' }, hd);
    return reply(res, 200, buildSummary(db, tok.userId, range.from, range.to), hd);
  } };

  const routes = {
    // Konto z sesji (A 2.0: session.user.id) – kody, tokeny i sumy należą do konta.
    'POST /api/integration/pair-code': { auth: 'session', handler: (req, res, h) => reply(res, 200, createPairCode(db, uidOf(h), now())) },
    'GET /api/integration/tokens': { auth: 'session', handler: (req, res, h) => reply(res, 200, { items: listTokens(db, uidOf(h)) }) },
    'DELETE /api/integration/tokens/{id}': { auth: 'session', handler: (req, res, h) =>
      (revokeToken(db, uidOf(h), h?.params?.id) ? reply(res, 204) : reply(res, 404, { error: 'brak' })) },
    'POST /api/v1/integration/pair/redeem': redeem,
    'OPTIONS /api/v1/integration/pair/redeem': preflight,
    'GET /api/v1/integration/summary': summary,
    'OPTIONS /api/v1/integration/summary': preflight,
  };
  return { routes, origins };
}

/** Wejście serwera A (api/lib/modules.js). Bez efektów ubocznych przy tworzeniu – działa też przy INTEGRATION_ENABLED=0. */
export function createModule(ctx = {}) {
  const env = ctx.config?.integrationOrigins;
  return { routes: createIntegration({ db: ctx.db, origins: Array.isArray(env) && env.length ? env : undefined }).routes };
}
