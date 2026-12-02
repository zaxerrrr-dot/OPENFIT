/* Łącznik MCP (agent M): OpenFIT jako konektor (remote MCP server) w Claude i ChatGPT.
 *
 * Każdy użytkownik FIT podłącza SWOJE konto w swojej aplikacji Claude / ChatGPT (na swoim abonamencie): asystent
 * dodaje adres https://fit.example.com/fit/mcp, logowanie OAuth kieruje na ekran zgody FIT (polacz.html), a po zgodzie
 * asystent dostaje token tego jednego konta. Opis: README.
 *
 * Trasy (API widzi ścieżki bez /fit – nginx w openfit-web zdejmuje prefiks; patrz frontend/nginx.conf):
 *   POST|GET|DELETE /mcp                          Streamable HTTP, bezstanowo (JSON, bez sesji MCP, bez strumienia GET)
 *   GET /.well-known/oauth-protected-resource[/mcp | /{prefix}/mcp]   RFC 9728
 *   GET /.well-known/oauth-authorization-server[/{prefix}]            RFC 8414 (+ /.well-known/openid-configuration…)
 *   POST /api/oauth/register | GET /api/oauth/authorize | POST /api/oauth/token | POST /api/oauth/revoke   (publiczne)
 *   GET /api/oauth/requests/{id}, POST …/approve, POST …/deny       (sesja – ekran zgody)
 *   GET /api/connectors, DELETE /api/connectors, DELETE /api/connectors/{id}   (sesja – „Połącz z Claude / ChatGPT”)
 *
 * Włączenie: MCP_ENABLED=1 i FIT_PUBLIC_URL=https://fit.example.com/fit/ w /var/lib/openfit/.env (bez tego moduł nie
 * rejestruje żadnej trasy). Testy: config.mcp = { enabled, publicUrl, fetchDoc, limits }. */
import { APP_NAME, APP_ID } from '../lib/app.js';
import { createOAuth, basicClientId, ACCESS_RE, DEFAULT_SCOPE, DEFAULT_CIMD_HOSTS } from './oauth.js';
import { createLimits, limitsFromEnv, windowCounter } from './limits.js';
import { createTools, INSTRUCTIONS } from './tools.js';

export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
export const SERVER_VERSION = '1.0.0';
const MAX_BODY = 256 * 1024;

export function mcpConfig(config = {}, env = process.env) {
  const c = config.mcp || {};
  const enabled = c.enabled ?? /^(1|true|on|yes)$/i.test(String(env.MCP_ENABLED || ''));
  const raw = String(c.publicUrl || env.MCP_PUBLIC_URL || env.FIT_PUBLIC_URL || '').trim().replace(/\/+$/, '');
  let issuer = null;
  try {
    const u = new URL(raw);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
    if ((u.protocol === 'https:' || (u.protocol === 'http:' && local)) && !u.search && !u.hash) issuer = u.origin + u.pathname.replace(/\/+$/, '');
  } catch { issuer = null; }
  const hosts = String(env.MCP_CIMD_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return {
    enabled: !!(enabled && issuer), issuer, mcpUrl: issuer ? issuer + '/mcp' : null,
    prefix: issuer ? new URL(issuer).pathname.replace(/^\/+|\/+$/g, '') : '',
    allowedOrigins: [issuer ? new URL(issuer).origin : null, ...String(env.MCP_ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, ''))].filter(Boolean),
    cimdHosts: [...DEFAULT_CIMD_HOSTS, ...hosts],
    // MCP_CIMD=0: nie ogłaszamy CIMD – Claude i ChatGPT przejdą na rejestrację DCR (gdy serwer nie może pobrać ich dokumentu).
    cimd: c.cimd ?? !/^(0|false|off|no)$/i.test(String(env.MCP_CIMD ?? '1')),
    limits: { ...limitsFromEnv(env), ...(c.limits || {}) },
    fetchDoc: c.fetchDoc
  };
}

export function createModule(ctx) {
  const { db, registry, wyszukiwarka, collections, config, send, readJson, HttpError } = ctx;
  const now = config?.mcp?.now || ctx.now || Date.now;
  const mc = mcpConfig(config);
  if (!mc.enabled) return { routes: {} };

  const oauth = createOAuth({ db, issuer: mc.issuer, mcpUrl: mc.mcpUrl, now, cimdHosts: mc.cimdHosts, cimd: mc.cimd, ...(mc.fetchDoc ? { fetchDoc: mc.fetchDoc } : {}) });
  const limits = createLimits(db, { limits: mc.limits, now });
  const tools = createTools({ db, registry, wyszukiwarka, collections, limits, now });
  const anon = windowCounter(mc.limits.OAUTH_ANON_MIN, 60e3, now);       // rejestracja klienta, start logowania – na adres
  const tokenWin = windowCounter(120, 60e3, now);  // /token, /revoke – na adres (Claude/ChatGPT wołają z kilku adresów wspólnych dla wielu kont)
  const refused = windowCounter(mc.limits.ZLE_TOKENY_MIN, 60e3, now);

  const prmUrl = `${mc.issuer}/.well-known/oauth-protected-resource/mcp`;
  const challenge = (error) => 'Bearer realm="' + APP_NAME + '"'
    + (error ? `, error="${error}", error_description="zaloguj sie w ${APP_NAME}"` : '')
    + `, resource_metadata="${prmUrl}", scope="${DEFAULT_SCOPE}"`;
  const tooMany = (res, wait) => send(res, 429, { error: 'too_many_requests', error_description: 'Za dużo prób. Spróbuj za chwilę.' }, { 'Retry-After': String(wait) });
  const pub = { 'Access-Control-Allow-Origin': '*' };
  const doc = body => ({ auth: 'public', handler: (req, res) => send(res, 200, body(), pub) });
  const prefixed = body => ({ auth: 'public', handler: (req, res, { params }) => (params.prefix === mc.prefix && mc.prefix ? send(res, 200, body(), pub) : send(res, 404, { error: 'brak' })) });

  async function readForm(req) {
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > 8192) throw new HttpError(413, 'za-duze'); chunks.push(c); }
    const raw = Buffer.concat(chunks).toString('utf8');
    if (/json/i.test(String(req.headers['content-type'] || ''))) {
      try { const o = JSON.parse(raw || '{}'); return new URLSearchParams(Object.entries(o && typeof o === 'object' ? o : {}).map(([k, v]) => [k, String(v)])); } catch { return new URLSearchParams(); }
    }
    return new URLSearchParams(raw);
  }

  /* ------------------------------------------------------------------ MCP (JSON-RPC) ---- */
  const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  async function rpc(msg, who) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcErr(msg?.id, -32600, 'Invalid Request');
    const { id, method, params = {} } = msg;
    if (id === undefined || id === null) return null;   // powiadomienie (np. notifications/initialized)
    switch (method) {
      case 'initialize': {
        const asked = params?.protocolVersion;
        return { jsonrpc: '2.0', id, result: {
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: APP_ID, title: APP_NAME, version: SERVER_VERSION },
          instructions: INSTRUCTIONS
        } };
      }
      case 'ping': return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list': return { jsonrpc: '2.0', id, result: { tools: tools.list(who.scopes) } };
      case 'tools/call': {
        const name = typeof params?.name === 'string' ? params.name : '';
        const r = await tools.call(name, params?.arguments, who);
        if (r.unknown) return rpcErr(id, -32602, `Unknown tool: ${name.slice(0, 64)}`);
        if (r.error) return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: r.error }], isError: true } };
        return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(r.result) }], structuredContent: r.result, isError: false } };
      }
      default: return rpcErr(id, -32601, 'Method not found');
    }
  }

  async function mcpHandler(req, res, { ip }) {
    // Ochrona przed DNS rebinding (reguła specyfikacji MCP): strona z obcej domeny – odmowa. Klienci serwerowi nie wysyłają Origin.
    const origin = req.headers.origin;
    if (origin && !mc.allowedOrigins.includes(String(origin).replace(/\/+$/, ''))) return send(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'origin not allowed' } });
    const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || ''));
    const who = m && ACCESS_RE.test(m[1]) ? oauth.authenticate(m[1]) : null;
    if (!who) {
      const wait = refused.take(ip);
      if (wait) return tooMany(res, wait);
      // 401 (Claude zaczyna logowanie wyłącznie od 401) z adresem dokumentu zasobu i zakresem.
      return send(res, 401, null, { 'WWW-Authenticate': challenge(m ? 'invalid_token' : null) });
    }
    if (req.method !== 'POST') return send(res, 405, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'POST only: stateless server (no GET stream, no session to delete)' } }, { Allow: 'POST' });
    const pv = req.headers['mcp-protocol-version'];
    if (pv && !PROTOCOL_VERSIONS.includes(String(pv))) return send(res, 400, rpcErr(null, -32600, `Unsupported MCP-Protocol-Version: ${String(pv).slice(0, 20)}`));
    let body;
    try { body = await readJson(req, MAX_BODY); }
    catch (e) { return send(res, e.status === 413 ? 413 : 400, rpcErr(null, -32700, 'Parse error')); }
    const out = await rpc(body, { user: who.user, scopes: who.scopes });
    if (!out) return send(res, 202);
    send(res, 200, out);
  }
  const mcp = { auth: 'self', handler: mcpHandler };

  /* ------------------------------------------------------------------ trasy ---- */
  const routes = {
    'POST /mcp': mcp, 'GET /mcp': mcp, 'DELETE /mcp': mcp,

    'GET /.well-known/oauth-protected-resource': doc(oauth.resourceMetadata),
    'GET /.well-known/oauth-protected-resource/mcp': doc(oauth.resourceMetadata),
    'GET /.well-known/oauth-protected-resource/{prefix}/mcp': prefixed(oauth.resourceMetadata),
    'GET /.well-known/oauth-authorization-server': doc(oauth.metadata),
    'GET /.well-known/oauth-authorization-server/{prefix}': prefixed(oauth.metadata),
    'GET /.well-known/openid-configuration': doc(oauth.metadata),
    'GET /.well-known/openid-configuration/{prefix}': prefixed(oauth.metadata),

    'POST /api/oauth/register': { auth: 'public', async handler(req, res, { ip }) {
      const wait = anon.take(ip); if (wait) return tooMany(res, wait);
      let body; try { body = await readJson(req, 8192); } catch { return send(res, 400, { error: 'invalid_client_metadata', error_description: 'JSON expected' }); }
      const r = oauth.registerClient(body);
      send(res, r.status, r.body);
    } },
    'GET /api/oauth/authorize': { auth: 'public', async handler(req, res, { query, ip }) {
      const wait = anon.take(ip); if (wait) return tooMany(res, wait);
      const r = await oauth.startAuthorize(query);
      if (r.ok) return send(res, 302, null, { Location: r.consentUrl });
      if (r.redirect) return send(res, 302, null, { Location: r.redirect });
      send(res, 400, { error: 'invalid_request', message: r.error });
    } },
    'POST /api/oauth/token': { auth: 'public', async handler(req, res, { ip }) {
      const wait = tokenWin.take(ip); if (wait) return tooMany(res, wait);
      const r = oauth.token(await readForm(req), basicClientId(req.headers.authorization));
      send(res, r.status, r.body, { Pragma: 'no-cache' });
    } },
    'POST /api/oauth/revoke': { auth: 'public', async handler(req, res, { ip }) {
      const wait = tokenWin.take(ip); if (wait) return tooMany(res, wait);
      const r = oauth.revoke(await readForm(req));
      send(res, r.status, r.body);
    } },

    // Ekran zgody (sesja konta FIT).
    'GET /api/oauth/requests/{id}': { handler(req, res, { params, user }) {
      const d = oauth.describe(params.id);
      if (!d) throw new HttpError(404, 'wygasla', 'Ta prośba o połączenie wygasła albo jej nie ma. Zacznij od nowa w aplikacji asystenta.');
      return { ...d, konto: user.name };
    } },
    'POST /api/oauth/requests/{id}/approve': { async handler(req, res, { params, user }) {
      const body = await readJson(req, 1024);
      const r = oauth.approve(params.id, user, { zapis: body.zapis !== false, dni: body.dni });
      if (!r.ok) throw new HttpError(r.status, 'wygasla', r.error);
      return { redirect: r.redirect };
    } },
    'POST /api/oauth/requests/{id}/deny': { handler(req, res, { params }) {
      const r = oauth.deny(params.id);
      if (!r.ok) throw new HttpError(r.status, 'wygasla', r.error);
      return { redirect: r.redirect };
    } },

    // Ekran „Połącz z Claude / ChatGPT” (Więcej) – agent C.
    'GET /api/connectors': { handler: (req, res, { user }) => ({
      adres: mc.mcpUrl, polaczenia: oauth.list(user.id), uzycie: limits.usage(user.id)
    }) },
    'DELETE /api/connectors': { handler(req, res, { user, send: s }) { oauth.removeAll(user.id); s(res, 204); } },
    'DELETE /api/connectors/{id}': { handler(req, res, { params, user, send: s }) {
      if (!oauth.remove(user.id, params.id)) throw new HttpError(404, 'brak', 'Nie ma takiego połączenia.');
      s(res, 204);
    } }
  };
  return { routes, _oauth: oauth, _limits: limits };
}
