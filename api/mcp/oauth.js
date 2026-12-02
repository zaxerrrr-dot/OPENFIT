/* OAuth 2.1 łącznika MCP (agent M) – OpenFIT jako własny, mały serwer autoryzacji.
 *
 * Wzór: Habcore Gym api/oauth.js (sprawdzony z Claude i ChatGPT), przeniesiony na SQLite i konta FIT.
 * Sprawdzone z dokumentacją (2.12.2026): Claude – claude.com/docs/connectors/building/authentication,
 * ChatGPT – developers.openai.com/apps-sdk/build/auth, MCP – specyfikacja 2025-11-25 „Authorization”.
 *
 *   odkrywanie   401 z `WWW-Authenticate: Bearer resource_metadata=…, scope=…` (Claude zaczyna logowanie
 *                tylko od 401), dokument zasobu (RFC 9728) i metadane serwera (RFC 8414 + nazwa OpenID),
 *                także pod adresami z wstawioną podścieżką (/.well-known/…/fit).
 *   klient       CIMD (client_id = adres https dokumentu klienta; Claude i ChatGPT wolą to) – tylko z hostów
 *                z listy (domyślnie claude.ai, claude.com, chatgpt.com, openai.com; MCP_CIMD_HOSTS dopisuje),
 *                pobierany z publicznego internetu (bez adresów prywatnych), 5 KB, 5 s, pamiętany godzinę;
 *                albo DCR (RFC 7591) – klient publiczny, adresy powrotu https albo pętla zwrotna.
 *   authorize    klient, adres powrotu (dokładnie; pętla zwrotna na dowolnym porcie – Claude Code), PKCE S256,
 *                `resource` (RFC 8707) = adres MCP tego serwera; prośba czeka 10 min, przeglądarka idzie na
 *                ekran zgody FIT (polacz.html), który woła trasy sesyjne approve/deny.
 *   token        kod jednorazowy (10 min, związany z klientem, adresem powrotu i weryfikatorem PKCE);
 *                token odświeżania, gdy klient prosi o `offline_access` albo zarejestrował grant refresh_token:
 *                wtedy token dostępu żyje godzinę, każde odświeżenie rotuje oba, ponowne użycie starego tokenu
 *                odświeżania po minucie łaski kończy połączenie. `iss` w każdej odpowiedzi (RFC 9207).
 *   revoke       RFC 7009.
 * Tokeny: `hfm_…` (dostęp), `hfr_…` (odświeżanie); w bazie tylko SHA-256. Do logów nic z tego nie trafia. */
import { APP_NAME } from '../lib/app.js';
import crypto from 'node:crypto';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

export const SCOPES = ['fit:read', 'fit:write'];
export const DEFAULT_SCOPE = 'fit:read fit:write';
export const CLIENTS_MAX = 300;
export const REQUEST_TTL_MS = 10 * 60e3;
export const CODE_TTL_MS = 10 * 60e3;
export const ACCESS_TTL_MS = 3600e3;          // z tokenem odświeżania
export const REFRESH_GRACE_MS = 60e3;
export const CONNECTIONS_MAX = 10;            // na konto; przy limicie najdawniej używane robi miejsce
export const DAYS_CHOICES = [30, 90, 365];
export const DEFAULT_DAYS = 90;
const CLIENT_IDLE_MS = 90 * 86400e3;
export const DEFAULT_CIMD_HOSTS = ['claude.ai', 'claude.com', 'chatgpt.com', 'openai.com'];
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];
const GRANTS = ['authorization_code', 'refresh_token'];

const rnd = n => crypto.randomBytes(n).toString('base64url');
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
const b64sha = v => crypto.createHash('sha256').update(v).digest('base64url');
const cleanName = (v, fb) => String(v || '').replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').trim().slice(0, 60) || fb;
export const ACCESS_RE = /^hfm_[A-Za-z0-9_-]{43}$/;
const REFRESH_RE = /^hfr_[A-Za-z0-9_-]{43}$/;

/** Zakresy z napisu: tylko znane; fit:write zawsze z fit:read. Puste = domyślne (odczyt + zapis). */
export function scopesFrom(str) {
  const w = String(str || '').split(/\s+/).filter(Boolean);
  const known = w.filter(x => SCOPES.includes(x));
  if (!known.length) return DEFAULT_SCOPE.split(' ');
  return known.includes('fit:write') ? ['fit:read', 'fit:write'] : ['fit:read'];
}

export function authServerMetadata(issuer, { cimd = true } = {}) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/api/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    registration_endpoint: `${issuer}/api/oauth/register`,
    revocation_endpoint: `${issuer}/api/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: GRANTS,
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    // offline_access na liście → Claude dopisuje go i dostaje token odświeżania (dokumentacja konektorów).
    scopes_supported: [...SCOPES, 'offline_access'],
    ...(cimd ? { client_id_metadata_document_supported: true } : {}),
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${issuer}/`
  };
}
export function protectedResourceMetadata(issuer, mcpUrl) {
  return { resource: mcpUrl, authorization_servers: [issuer], scopes_supported: SCOPES, bearer_methods_supported: ['header'], resource_name: APP_NAME };
}

/* ------------------------------------------------------------------ adresy powrotu ---- */
export function redirectOk(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return false; }
  if (u.hash || u.username || u.password || String(raw).length > 500) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && LOOPBACK.includes(u.hostname);
}
// Pętla zwrotna pasuje na każdym porcie (RFC 8252 7.3), także localhost (Claude Code deklaruje oba); reszta dokładnie.
export function sameRedirect(registered, asked) {
  if (registered === asked) return true;
  try {
    const a = new URL(registered), b = new URL(asked);
    return a.protocol === 'http:' && b.protocol === 'http:' && LOOPBACK.includes(a.hostname)
      && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
  } catch { return false; }
}
/** Który asystent: po adresie powrotu albo adresie dokumentu CIMD (ekran „Połączono z Claude”). */
export function assistantOf(addr, name = '') {
  let host = '';
  try { host = new URL(addr).hostname.toLowerCase(); } catch { /* brak */ }
  const under = d => host === d || host.endsWith('.' + d);
  if (under('claude.ai') || under('claude.com') || under('anthropic.com')) return 'claude';
  if (under('chatgpt.com') || under('openai.com')) return 'chatgpt';
  if (LOOPBACK.includes(host) || LOOPBACK.includes('[' + host + ']')) {
    if (/claude/i.test(name)) return 'claude';
    if (/chatgpt|codex|openai/i.test(name)) return 'chatgpt';
  }
  return 'other';
}

/* ------------------------------------------------------------------ CIMD ---- */
export function isCimdId(id) {
  if (typeof id !== 'string' || id.length > 500 || !id.startsWith('https://')) return false;
  try {
    const u = new URL(id);
    return u.protocol === 'https:' && u.pathname.length > 1 && !u.hash && !u.username && !u.password && !u.port
      && !u.hostname.startsWith('[') && !net.isIP(u.hostname) && !/(^|\.)localhost$/i.test(u.hostname);
  } catch { return false; }
}
export function cimdClient(id, doc) {
  if (!doc || typeof doc !== 'object' || doc.client_id !== id) return { ok: false, error: 'dokument klienta nie podaje siebie jako client_id' };
  const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris.filter(u => typeof u === 'string') : [];
  if (!uris.length || uris.length > 10 || !uris.every(redirectOk)) return { ok: false, error: 'dokument klienta nie ma poprawnych redirect_uris' };
  // Tylko klienci publiczni. ChatGPT deklaruje `private_key_jwt`, ale z listą `token_endpoint_auth_methods_supported:
  // ["none","private_key_jwt"]` – część wspólna z naszym ["none"] wystarcza (jego dokumentacja: intersection).
  const methods = Array.isArray(doc.token_endpoint_auth_methods_supported) ? doc.token_endpoint_auth_methods_supported : [doc.token_endpoint_auth_method || 'none'];
  if (!methods.includes('none')) return { ok: false, error: 'tylko klienci publiczni (token_endpoint_auth_method none)' };
  const grants = Array.isArray(doc.grant_types) ? GRANTS.filter(g => doc.grant_types.includes(g)) : ['authorization_code'];
  let name = cleanName(doc.client_name, '');
  if (!name) { try { name = new URL(id).hostname; } catch { name = 'Klient MCP'; } }
  return { ok: true, client: { id, name, redirects: uris, grants, cimd: true } };
}
/** Adres publiczny? (blokada SSRF przy pobieraniu dokumentu klienta) */
export function publicAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224);
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return publicAddress(v.slice(7));
  return !(v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff'));
}
function publicLookup(host, opts, cb) {
  dns.lookup(host, { ...opts, all: true }, (err, list) => {
    if (err) return cb(err);
    const ok = list.filter(a => publicAddress(a.address));
    if (!ok.length || ok.length !== list.length) return cb(new Error('adres niepubliczny'));
    if (opts && opts.all) return cb(null, ok);
    cb(null, ok[0].address, ok[0].family);
  });
}
function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { Accept: 'application/json', 'User-Agent': APP_NAME }, timeout: 5000, lookup: publicLookup }, res => {
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      let size = 0; const chunks = [];
      res.on('data', d => { size += d.length; if (size > 5120) { req.destroy(new Error('ponad 5 KB')); return; } chunks.push(d); });
      res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('to nie JSON')); } });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('przekroczony czas')));
    req.on('error', reject);
  });
}

/* ------------------------------------------------------------------ serwer autoryzacji ---- */
/**
 * @param {object} o
 * @param {import('node:sqlite').DatabaseSync} o.db
 * @param {string} o.issuer     np. https://fit.example.com/fit
 * @param {string} o.mcpUrl     np. https://fit.example.com/fit/mcp
 * @param {Function} [o.fetchDoc]   testy: pobranie dokumentu CIMD
 * @param {string[]} [o.cimdHosts]
 */
export function createOAuth({ db, issuer, mcpUrl, now = Date.now, fetchDoc = getJson, cimdHosts = DEFAULT_CIMD_HOSTS, cimd = true }) {
  const pending = new Map();   // prośby czekające na zgodę (10 min, w pamięci)
  const codes = new Map();     // kody jednorazowe (10 min, w pamięci; w mapie tylko skrót kodu)
  const cimdCache = new Map();
  const q = {
    client: db.prepare('SELECT * FROM mcp_clients WHERE id = ?'),
    clientCount: db.prepare('SELECT COUNT(*) n FROM mcp_clients'),
    clientInsert: db.prepare('INSERT INTO mcp_clients (id, name, redirects, grants, created, used) VALUES (?, ?, ?, ?, ?, NULL)'),
    clientIdle: db.prepare('DELETE FROM mcp_clients WHERE COALESCE(used, created) < ?'),
    clientOldest: db.prepare('DELETE FROM mcp_clients WHERE id = (SELECT id FROM mcp_clients ORDER BY COALESCE(used, created) LIMIT 1)'),
    clientUsed: db.prepare('UPDATE mcp_clients SET used = ? WHERE id = ?'),
    connByAccess: db.prepare('SELECT * FROM mcp_connections WHERE access_hash = ?'),
    connByRefresh: db.prepare('SELECT * FROM mcp_connections WHERE refresh_hash = ? OR prev_refresh = ?'),
    connInsert: db.prepare(`INSERT INTO mcp_connections (id, user_id, client_id, client_name, assistant, redirect_host, scopes, access_hash, access_exp,
      refresh_hash, pw_mark, created, last_used, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`),
    connDel: db.prepare('DELETE FROM mcp_connections WHERE id = ?'),
    connDelUser: db.prepare('DELETE FROM mcp_connections WHERE id = ? AND user_id = ?'),
    connDelAllUser: db.prepare('DELETE FROM mcp_connections WHERE user_id = ?'),
    connsOfUser: db.prepare('SELECT * FROM mcp_connections WHERE user_id = ? ORDER BY COALESCE(last_used, created) DESC'),
    connExpired: db.prepare('DELETE FROM mcp_connections WHERE expires < ?'),
    connTouch: db.prepare('UPDATE mcp_connections SET last_used = ? WHERE id = ?'),
    connRotate: db.prepare('UPDATE mcp_connections SET access_hash = ?, access_exp = ?, refresh_hash = ?, prev_refresh = ?, rotated = ? WHERE id = ?'),
    user: db.prepare('SELECT id, name, admin, owner, disabled, pw_set, password_hash, reset_by FROM users WHERE id = ?')
  };
  const sweep = () => {
    const t = now();
    for (const [k, v] of pending) if (t - v.at > REQUEST_TTL_MS) pending.delete(k);
    for (const [k, v] of codes) if (t - v.at > CODE_TTL_MS) codes.delete(k);
  };

  /* ---------- klienci ---------- */
  function registerClient(body) {
    const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.filter(u => typeof u === 'string') : [];
    if (!uris.length || uris.length > 5 || !uris.every(redirectOk)) return { status: 400, body: { error: 'invalid_redirect_uri', error_description: 'redirect_uris: 1–5 adresów https (albo http na localhost)' } };
    const method = body?.token_endpoint_auth_method;
    if (method && !['none', 'client_secret_post', 'client_secret_basic'].includes(method)) return { status: 400, body: { error: 'invalid_client_metadata', error_description: 'tylko klienci publiczni' } };
    const name = cleanName(body?.client_name, 'Klient MCP');
    const grants = Array.isArray(body?.grant_types) ? GRANTS.filter(g => body.grant_types.includes(g)) : ['authorization_code'];
    if (!grants.includes('authorization_code')) grants.unshift('authorization_code');
    const t = now();
    q.clientIdle.run(t - CLIENT_IDLE_MS);
    if (q.clientCount.get().n >= CLIENTS_MAX) q.clientOldest.run();
    const id = 'hfc_' + rnd(18);
    q.clientInsert.run(id, name, JSON.stringify(uris), JSON.stringify(grants), t);
    // Klient prosił o sekret? Odpowiedź serwera rozstrzyga (RFC 7591 3.2.1): jest publiczny.
    return { status: 201, body: { client_id: id, client_id_issued_at: Math.floor(t / 1000), client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: grants, response_types: ['code'] } };
  }
  const cimdAllowed = id => { try { const h = new URL(id).hostname.toLowerCase(); return cimdHosts.some(d => h === d || h.endsWith('.' + d)); } catch { return false; } };
  async function clientOf(id) {
    if (typeof id !== 'string' || !id) return null;
    if (isCimdId(id)) {
      if (!cimd || !cimdAllowed(id)) return null;
      const hit = cimdCache.get(id);
      if (hit && now() - hit.at < 3600e3) return hit.client;
      let client = null;
      try { const r = cimdClient(id, await fetchDoc(id)); client = r.ok ? r.client : null; } catch { client = null; }
      if (cimdCache.size > 100) cimdCache.delete(cimdCache.keys().next().value);
      cimdCache.set(id, { client, at: now() });
      return client;
    }
    const row = q.client.get(id);
    return row ? { id: row.id, name: row.name, redirects: JSON.parse(row.redirects), grants: JSON.parse(row.grants), cimd: false } : null;
  }

  /** `resource` (RFC 8707): adres MCP tego serwera (albo issuer); brak – w porządku. */
  const norm = s => String(s).trim().replace(/\/+$/, '').replace(/^https?:\/\/[^/]+/i, m => m.toLowerCase());
  const resourceOk = asked => !asked || [mcpUrl, issuer].some(x => norm(x) === norm(asked));

  /* ---------- authorize ---------- */
  function withQuery(base, params) {
    const u = new URL(base);
    for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
    return u.toString();
  }
  /** { ok, id } albo { ok:false, error, redirect? } – bez znanego klienta i adresu powrotu błąd pokazujemy u nas. */
  async function startAuthorize(qs) {
    sweep();
    const client = await clientOf(qs.get('client_id'));
    if (!client) return { ok: false, error: 'Nieznany klient (client_id). Dodaj łącznik ponownie w aplikacji asystenta.' };
    const redirect = qs.get('redirect_uri') || (client.redirects.length === 1 ? client.redirects[0] : '');
    if (!client.redirects.some(r => sameRedirect(r, redirect))) return { ok: false, error: 'Adres powrotu (redirect_uri) nie należy do tego klienta.' };
    const back = (error, description) => ({ ok: false, error: description, redirect: withQuery(redirect, { error, error_description: description, state: qs.get('state') || undefined, iss: issuer }) });
    if (qs.get('response_type') !== 'code') return back('unsupported_response_type', 'response_type must be code');
    const challenge = qs.get('code_challenge') || '';
    if (qs.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(challenge)) return back('invalid_request', 'PKCE with code_challenge_method S256 is required');
    if (!resourceOk(qs.get('resource'))) return back('invalid_target', 'resource is not this server\'s MCP address');
    if (pending.size > 1000) pending.delete(pending.keys().next().value);
    const words = String(qs.get('scope') || '').split(/\s+/);
    const id = rnd(18);
    pending.set(id, {
      id, clientId: client.id, clientName: client.name, redirect, challenge, state: qs.get('state') || null,
      scopes: scopesFrom(qs.get('scope')), refresh: words.includes('offline_access') || client.grants.includes('refresh_token'),
      assistant: assistantOf(client.cimd ? client.id : redirect, client.name), at: now()
    });
    return { ok: true, id, consentUrl: `${issuer}/polacz.html?r=${encodeURIComponent(id)}` };
  }

  /** Co pokazuje ekran zgody (bez sekretów), albo null. */
  function describe(id) {
    sweep();
    const r = pending.get(String(id || ''));
    if (!r) return null;
    let host = '', loopback = false;
    try { const u = new URL(r.redirect); host = u.host; loopback = LOOPBACK.includes(u.hostname); } catch { /* sprawdzone przy authorize */ }
    return {
      id: r.id, klient: r.clientName, asystent: r.assistant, adresPowrotu: host, petlaZwrotna: loopback,
      zakresy: r.scopes, zapis: r.scopes.includes('fit:write'), dni: DEFAULT_DAYS, dniWybor: DAYS_CHOICES,
      wygasa: new Date(r.at + REQUEST_TTL_MS).toISOString()
    };
  }

  /** Zgoda konta `user` (z sesji). opts: { zapis: bool, dni }. → { ok, redirect } */
  function approve(id, user, { zapis = true, dni = DEFAULT_DAYS } = {}) {
    sweep();
    const r = pending.get(String(id || ''));
    if (!r) return { ok: false, status: 400, error: 'Ta prośba o połączenie wygasła. Zacznij od nowa w aplikacji asystenta.' };
    pending.delete(r.id);
    const days = DAYS_CHOICES.includes(Number(dni)) ? Number(dni) : DEFAULT_DAYS;
    const scopes = zapis && r.scopes.includes('fit:write') ? ['fit:read', 'fit:write'] : ['fit:read'];
    const t = now();
    const u = q.user.get(user.id);
    let host = null; try { host = new URL(r.redirect).host; } catch { /* brak */ }
    // Połączenie powstaje dopiero przy wymianie kodu (token endpoint) – niewymieniony kod nie zostawia śladu.
    const code = rnd(32);
    codes.set(sha(code), { userId: user.id, pwMark: u?.pw_set ?? null, scopes, days, refresh: r.refresh, clientId: r.clientId, clientName: r.clientName,
      assistant: r.assistant, host, redirect: r.redirect, challenge: r.challenge, at: t });
    return { ok: true, redirect: withQuery(r.redirect, { code, state: r.state || undefined, iss: issuer }) };
  }
  function deny(id) {
    const r = pending.get(String(id || ''));
    if (!r) return { ok: false, status: 400, error: 'Ta prośba o połączenie wygasła.' };
    pending.delete(r.id);
    return { ok: true, redirect: withQuery(r.redirect, { error: 'access_denied', state: r.state || undefined, iss: issuer }) };
  }

  /* ---------- token ---------- */
  const bad = (desc, error = 'invalid_grant') => ({ status: 400, body: { error, error_description: desc } });
  function token(form, basicId) {
    const grant = form.get('grant_type');
    const clientId = form.get('client_id') || basicId || null;
    if (form.get('resource') && !resourceOk(form.get('resource'))) return bad('resource is not this server\'s MCP address', 'invalid_target');
    if (grant === 'authorization_code') {
      sweep();
      const key = sha(form.get('code') || '');
      const c = codes.get(key);
      codes.delete(key);   // jednorazowy, cokolwiek dalej
      if (!c || now() - c.at > CODE_TTL_MS) return bad('the code is unknown, used or expired');
      if (clientId && clientId !== c.clientId) return bad('the code was issued to another client');
      if (form.get('redirect_uri') && !sameRedirect(c.redirect, form.get('redirect_uri'))) return bad('redirect_uri does not match');
      const v = form.get('code_verifier') || '';
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(v) || b64sha(v) !== c.challenge) return bad('code_verifier does not match the challenge');
      const t = now();
      const u = q.user.get(c.userId);
      if (!u || u.disabled || (u.pw_set ?? null) !== c.pwMark) return bad('the account cannot be connected now');
      q.connExpired.run(t);
      // Najwyżej 10 połączeń na konto: przy limicie najdawniej używane robi miejsce (ponowne podłączanie nie utknie).
      for (const old of q.connsOfUser.all(c.userId).slice(CONNECTIONS_MAX - 1)) q.connDel.run(old.id);
      const access = 'hfm_' + rnd(32);
      const refresh = c.refresh ? 'hfr_' + rnd(32) : null;
      const expires = t + c.days * 86400e3;
      const accessExp = refresh ? Math.min(t + ACCESS_TTL_MS, expires) : expires;
      q.connInsert.run('mc_' + rnd(9), c.userId, c.clientId, c.clientName, c.assistant, c.host, c.scopes.join(' '), sha(access), accessExp,
        refresh ? sha(refresh) : null, c.pwMark, t, expires);
      if (!c.clientId.startsWith('https://')) q.clientUsed.run(t, c.clientId);
      return { status: 200, body: { access_token: access, token_type: 'Bearer', scope: c.scopes.join(' '), expires_in: Math.round((accessExp - t) / 1000), ...(refresh ? { refresh_token: refresh } : {}) } };
    }
    if (grant === 'refresh_token') {
      const value = form.get('refresh_token') || '';
      if (!REFRESH_RE.test(value)) return bad('the refresh token is unknown');
      const h = sha(value);
      const row = q.connByRefresh.get(h, h);
      if (!row) return bad('the refresh token is unknown, used or revoked');
      if (clientId && clientId !== row.client_id) return bad('the refresh token was issued to another client');
      const t = now();
      if (!connectionAlive(row, t)) { q.connDel.run(row.id); return bad('the connection has ended; connect the assistant again'); }
      const stale = row.refresh_hash !== h;
      if (stale && t - (row.rotated || 0) > REFRESH_GRACE_MS) {
        q.connDel.run(row.id);   // ktoś ma kopię starego tokenu – koniec połączenia dla obu
        return bad('this refresh token was already used, so the connection was ended for safety; connect the assistant again');
      }
      const access = 'hfm_' + rnd(32), next = 'hfr_' + rnd(32);
      const exp = Math.min(t + ACCESS_TTL_MS, row.expires);
      q.connRotate.run(sha(access), exp, sha(next), stale ? row.prev_refresh : row.refresh_hash, t, row.id);
      if (!row.client_id.startsWith('https://')) q.clientUsed.run(t, row.client_id);
      return { status: 200, body: { access_token: access, token_type: 'Bearer', scope: row.scopes, expires_in: Math.round((exp - t) / 1000), refresh_token: next } };
    }
    return bad('only authorization_code and refresh_token', 'unsupported_grant_type');
  }

  /** RFC 7009: zawsze 200 (nie zdradza, czy token istniał). */
  function revoke(form) {
    const v = form.get('token') || '';
    const h = sha(v);
    const row = ACCESS_RE.test(v) ? q.connByAccess.get(h) : REFRESH_RE.test(v) ? q.connByRefresh.get(h, h) : null;
    if (row) q.connDel.run(row.id);
    return { status: 200, body: {} };
  }

  /** Czy połączenie jeszcze żyje: konto istnieje i nie jest wyłączone, hasło niezmienione od zgody, nie po terminie. */
  function connectionAlive(row, t = now()) {
    if (row.expires <= t) return false;
    const u = q.user.get(row.user_id);
    if (!u || u.disabled) return false;
    if ((u.pw_set ?? null) !== (row.pw_mark ?? null)) return false;                      // zmiana/ reset hasła
    if (!u.password_hash && String(u.reset_by || '').startsWith('admin:')) return false; // administrator wydał kod resetu
    return true;
  }

  /** Token dostępu z nagłówka → { conn, user, scopes } albo null. */
  function authenticate(value) {
    if (!ACCESS_RE.test(String(value || ''))) return null;
    const row = q.connByAccess.get(sha(value));
    const t = now();
    if (!row || row.access_exp <= t) return null;
    if (!connectionAlive(row, t)) { q.connDel.run(row.id); return null; }
    if (!row.last_used || t - row.last_used > 60e3) q.connTouch.run(t, row.id);
    const u = q.user.get(row.user_id);
    return { conn: row, user: { id: u.id, name: u.name, admin: !!u.admin, owner: !!u.owner }, scopes: row.scopes.split(' ') };
  }

  /* ---------- ekran „Połączone asystenty” ---------- */
  function list(userId) {
    const t = now();
    return q.connsOfUser.all(userId).filter(r => connectionAlive(r, t)).map(r => ({
      id: r.id, asystent: r.assistant, klient: r.client_name, adresPowrotu: r.redirect_host, zapis: r.scopes.includes('fit:write'),
      utworzono: new Date(r.created).toISOString(), ostatnio: r.last_used ? new Date(r.last_used).toISOString() : null, wygasa: new Date(r.expires).toISOString()
    }));
  }
  const remove = (userId, id) => q.connDelUser.run(String(id), userId).changes > 0;
  const removeAll = userId => q.connDelAllUser.run(userId).changes;

  return {
    metadata: () => authServerMetadata(issuer, { cimd }), resourceMetadata: () => protectedResourceMetadata(issuer, mcpUrl),
    registerClient, clientOf, startAuthorize, describe, approve, deny, token, revoke, authenticate, list, remove, removeAll,
    _pending: pending, _codes: codes
  };
}

/** client_id z `Authorization: Basic` (klient publiczny, który i tak tak się przedstawia). */
export function basicClientId(header) {
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(String(header || '').trim());
  if (!m) return null;
  try { const s = Buffer.from(m[1], 'base64').toString('utf8'); const i = s.indexOf(':'); return decodeURIComponent(i < 0 ? s : s.slice(0, i)) || null; } catch { return null; }
}
