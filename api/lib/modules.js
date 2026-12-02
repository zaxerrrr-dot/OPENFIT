// Moduły podłączane do serwera bez dotykania server.js (scalanie gałęzi agentów bez konfliktów).
// Każdy moduł: export function createModule(ctx) → { routes: { 'METODA /ścieżka/{param}': { auth, handler } } }
//   auth: 'session' (domyślnie – sesja dowolnego konta), 'admin' (sesja administratora, inaczej 403),
//         'public' (tylko logowanie/health/preflight), 'self' (moduł sam sprawdza uwierzytelnienie i MUSI odpowiedzieć
//         401 bez niego – integracja on_…).
//   handler(req, res, { params, query, session, user, ip, send }) → wartość (JSON 200) | undefined (już wysłał).
//   `user` = { id, name, admin, owner } konta z sesji – KAŻDY odczyt/zapis danych filtruj po user.id (2.0: wiele kont),
//   wyszukiwanie: searchAll(registry, q, { limit, user }) – bez `user` źródła z widocznością 'owner' są ukryte.
// ctx: { db, auth, registry, wyszukiwarka (B), collections, config, send, readJson, HttpError, log }
import * as integration from '../integration/index.js';
import * as assistant from '../assistant/index.js';
import * as mcp from '../mcp/index.js';   // agent M: łącznik MCP (Claude/ChatGPT); bez MCP_ENABLED=1 – zero tras

import { SISTER_NAME } from './app.js';

export const MODULES = [integration, assistant, mcp];

/**
 * Wyłącznik integracji z Habcore Gym (INTEGRATION_ENABLED, domyślnie 0).
 * Przy wyłączonej: trasy zostają (kontrakt = kod), ale /api/v1/integration/* zawsze 401 bez treści (żaden token
 * ani kod nie działa), trasy sesyjne 404 „wylaczona”, preflight 204 bez nagłówków CORS. Kod modułu E nie jest wołany.
 */
export function gate(mod, built, config) {
  if (mod !== integration || config.integrationEnabled) return built;
  const routes = {};
  for (const [k, r] of Object.entries(built.routes || {})) {
    const method = k.split(' ')[0];
    if (method === 'OPTIONS') routes[k] = { auth: 'public', handler: (req, res, { send }) => send(res, 204) };
    else if (r.auth === 'self' || k.includes(' /api/v1/')) routes[k] = { auth: 'self', handler: (req, res, { send }) => send(res, 401) };
    else routes[k] = { auth: 'session', handler: (req, res, { send }) => send(res, 404, { error: 'wylaczona', message: `Integracja z ${SISTER_NAME} jest wyłączona.` }) };
  }
  return { ...built, routes };
}
