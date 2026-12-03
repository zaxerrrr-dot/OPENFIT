// openfit-api – API OpenFIT (2.0: wiele kont, rejestracja na stronie jak w Habcore Gym).
// Styl: api/server.js z Habcore Gym (czysty node:http, bez frameworka). Każda trasa poza /health, /robots.txt,
// konfiguracją logowania i trasami logowania/rejestracji/resetu wymaga sesji; bez niej 401 z pustą treścią – także
// dla nieznanych ścieżek. Dane każdego konta są rozdzielone (user_id w każdym zapytaniu).
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse
} from '@simplewebauthn/server';
import { openDiary } from './lib/db.js';
import { createAuth, publicUser } from './lib/auth.js';
import { createCollections, COLLECTIONS } from './lib/collections.js';
import { send, readJson, HttpError, ISO_DATE } from './lib/http.js';
import { reqLang, headerLang } from './lib/i18n.js';
import { APP_NAME } from './lib/app.js';
import { createMailer } from './lib/mail.js';
import { createRegistry } from './sources/registry.js';
import { utworzWyszukiwarke } from './sources/szukaj.js'; // B: ranking, deduplikacja, pamięć skanów OFF
import { normalizeEan } from './sources/normalize.js';
import { MODULES, gate } from './lib/modules.js';
import { mcpConfig } from './mcp/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CONTRACT_VERSION = fs.readFileSync(path.join(HERE, '..', 'contract', 'VERSION'), 'utf8').trim();
const on = v => /^(1|true|yes|on)$/i.test(String(v ?? ''));

export function configFromEnv(env = process.env) {
  const dataDir = env.FIT_DATA_DIR || '/data/dane';
  const origins = String(env.FIT_ORIGINS || 'http://localhost:18795').split(',').map(s => s.trim()).filter(Boolean);
  return {
    port: Number(env.PORT || 3000),
    host: env.HOST || '0.0.0.0',
    dataDir,
    diaryFile: env.FIT_DIARY || path.join(dataDir, 'dziennik.sqlite'),
    sourcesDir: env.FIT_SOURCES_DIR || '/data/zrodla',
    offApi: env.FIT_OFF_API !== '0', // B: nieznany kod → 1 zapytanie do API OFF (sam kod); w testach brak = wyłączone
    rpId: env.FIT_RP_ID || 'localhost',
    rpName: APP_NAME,
    origins,
    secureCookie: env.FIT_COOKIE_SECURE ? env.FIT_COOKIE_SECURE === '1' : origins.every(o => o.startsWith('https://')),
    trustProxy: env.FIT_TRUST_PROXY === '1',
    // Podścieżka publiczna (https://fit.example.com/fit/). API jej nie widzi (nginx web zdejmuje
    // prefiks), ale ciasteczko sesji musi mieć Path=/fit.
    basePath: normBase(env.FIT_BASE_PATH ?? env.BASE_PATH ?? ''),
    // Integracja z Habcore Gym – domyślnie WYŁĄCZONA. 1 = włączona.
    integrationEnabled: env.INTEGRATION_ENABLED === '1',
    // Rejestracja (jak w Gym): otwarta domyślnie; INVITE_ONLY=1 → tylko z kodem zaproszenia; REGISTRATION=0 → zamknięta
    // (pierwsze konto – właściciel – da się założyć zawsze).
    inviteOnly: on(env.INVITE_ONLY),
    registrationOpen: !/^(0|false|no|off)$/i.test(String(env.REGISTRATION ?? '1')),
    // Pierwsze konto (= właściciel + admin) przez stronę tylko z FIRST_USER_WEB=1 (jak FIRST_USER_ADMIN w Gym,
    // domyślnie wyłączone) – inaczej obcy przejąłby pustą instancję. Domyślnie: skrypt tools/zaloz-konto.sh.
    firstUserWeb: on(env.FIRST_USER_WEB),
    // Dokumenty (jak LEGAL=on w Gym): akceptacja regulaminu, polityki i danych o zdrowiu przy rejestracji.
    legal: on(env.LEGAL) ? { version: env.LEGAL_VERSION || '2026-12-02' } : null
  };
}

export const normBase = b => { const v = '/' + String(b || '').replace(/^\/+|\/+$/g, ''); return v === '/' ? '' : v; };

const b64u = b => Buffer.from(b).toString('base64url');

export async function createApp(config, { now = Date.now, log = (...a) => console.log(...a), mailer } = {}) {
  const db = openDiary(config.diaryFile);
  if (mailer === undefined) mailer = await createMailer(process.env, { log });
  const auth = createAuth(db, {
    now, secureCookie: config.secureCookie, cookiePath: config.basePath || '/', log, mailer,
    inviteOnly: !!config.inviteOnly, registrationOpen: config.registrationOpen !== false, firstUserWeb: config.firstUserWeb !== false, legal: config.legal || null
  });
  const collections = createCollections(db, { now });
  const registry = createRegistry({ dir: config.sourcesDir, db, log });
  await registry.refresh(true);
  const wyszukiwarka = utworzWyszukiwarke({ registry, db, sourcesDir: config.sourcesDir, dataDir: config.offApi === true ? config.dataDir : null });

  const ipOf = req => (config.trustProxy && req.headers['x-real-ip']) || req.socket.remoteAddress || '?';
  const signedIn = (res, s) => send(res, 200,
    { ok: true, user: publicUser(s.user), expiresAt: s.expiresAt, ...(s.kind === 'natywny' ? { token: s.token } : {}) },
    { 'Set-Cookie': auth.cookieHeader(s.token) });
  const lacznikWlaczony = mcpConfig(config).enabled; // M-2: front pokazuje „Połącz z Claude / ChatGPT”
  const kindOf = body => (body.klient === 'natywny' ? 'natywny' : 'web');
  const me = sess => {
    const u = auth.userById(sess.user.id);
    return {
      ...publicUser(u), hasPassword: !!u.password_hash,
      passkeys: db.prepare('SELECT COUNT(*) n FROM passkeys WHERE user_id = ?').get(u.id).n,
      sessions: auth.sessionCount(u.id), contract: CONTRACT_VERSION,
      funkcje: { integracja: !!config.integrationEnabled, konta: true, lacznik: lacznikWlaczony }
    };
  };

  /* ------------------------------------------------------------------ trasy rdzenia ---- */
  const core = {
    'GET /health': { auth: 'public', handler: (req, res) => send(res, 200, 'ok', { 'Cache-Control': 'no-store' }) },
    'GET /robots.txt': { auth: 'public', handler: (req, res) => send(res, 200, 'User-agent: *\nDisallow: /\n') },

    // Co pokazać na ekranach logowania/rejestracji (bez danych kont).
    'GET /api/auth/config': { auth: 'public', handler: () => ({
      rejestracja: auth.userCount() === 0 ? (auth.config.firstUserWeb ? 'pierwsze-konto' : 'zamknieta') : !auth.config.registrationOpen ? 'zamknieta' : auth.config.inviteOnly ? 'zaproszenia' : 'otwarta',
      resetMailem: auth.config.mailReset, minDlugoscHasla: 12, passkey: true,
      dokumenty: auth.config.legal ? { wersja: auth.config.legal.version } : null
    }) },

    'POST /api/register': { auth: 'public', async handler(req, res, { ip }) {
      const body = await readJson(req, 8192);
      signedIn(res, await auth.registerPassword(ip, body));
    } },
    'POST /api/register/passkey/options': { auth: 'public', async handler(req, res, { ip }) {
      const body = await readJson(req, 8192);
      const pending = auth.registerPasskeyCheck(ip, body);
      const options = await generateRegistrationOptions({
        rpName: config.rpName, rpID: config.rpId, userName: pending.name, userDisplayName: pending.name,
        attestationType: 'none', authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' }
      });
      return { cid: auth.putChallenge({ kind: 'register', challenge: options.challenge, pending, klient: kindOf(body) }), options };
    } },
    'POST /api/register/passkey/verify': { auth: 'public', async handler(req, res, { ip }) {
      auth.gateAddress(ip, 'signup');
      const body = await readJson(req);
      const c = auth.takeChallenge(body.cid);
      if (c?.kind !== 'register') throw new HttpError(400, 'wyzwanie', 'Wyzwanie wygasło, spróbuj ponownie.');
      const v = await verifyReg(body, c);
      const user = auth.insertUser({ ...c.pending, hash: null, legalJson: c.pending.legalJson });
      savePasskey(user.id, v, body);
      signedIn(res, auth.newSession(user, c.klient));
    } },

    'POST /api/login': { auth: 'public', async handler(req, res, { ip }) {
      const body = await readJson(req, 4096);
      signedIn(res, await auth.loginPassword(ip, body));
    } },
    'POST /api/login/passkey/options': { auth: 'public', async handler(req, res, { ip }) {
      auth.gateAddress(ip);
      const options = await generateAuthenticationOptions({ rpID: config.rpId, userVerification: 'preferred', allowCredentials: [] });
      return { cid: auth.putChallenge({ kind: 'login', challenge: options.challenge }), options };
    } },
    'POST /api/login/passkey/verify': { auth: 'public', async handler(req, res, { ip }) {
      auth.gateAddress(ip);
      const body = await readJson(req);
      const c = auth.takeChallenge(body.cid);
      const cred = c?.kind === 'login' && db.prepare('SELECT * FROM passkeys WHERE id = ?').get(String(body.credential?.id || ''));
      const user = cred && auth.userById(cred.user_id);
      if (!cred || !user) { auth.strike(ip); throw new HttpError(401, 'passkey'); }
      let v;
      try {
        v = await verifyAuthenticationResponse({
          response: body.credential, expectedChallenge: c.challenge, expectedOrigin: config.origins, expectedRPID: config.rpId,
          requireUserVerification: false,
          credential: { id: cred.id, publicKey: Buffer.from(cred.public_key, 'base64url'), counter: cred.counter, transports: JSON.parse(cred.transports || '[]') }
        });
      } catch { auth.strike(ip); throw new HttpError(401, 'passkey'); }
      if (!v.verified) { auth.strike(ip); throw new HttpError(401, 'passkey'); }
      if (user.disabled) throw new HttpError(403, 'wylaczone', 'To konto zostało wyłączone.');
      db.prepare('UPDATE passkeys SET counter = ?, last_used = ? WHERE id = ?').run(v.authenticationInfo.newCounter, new Date(now()).toISOString(), cred.id);
      signedIn(res, auth.newSession(user, kindOf(body)));
    } },

    // „Nie pamiętam hasła”: kod mailem (gdy jest SMTP) → POST /api/password-reset. Bez SMTP: 503 (kod od administratora).
    'POST /api/password-reset/request': { auth: 'public', async handler(req, res, { ip }) {
      await auth.requestMailReset(ip, await readJson(req, 4096), { lang: res.fitLang });
      send(res, 202, { ok: true, message: 'Jeśli konto ma ten adres, wysłaliśmy na niego kod.' });
    } },
    'POST /api/password-reset': { auth: 'public', async handler(req, res, { ip }) {
      signedIn(res, await auth.redeemReset(ip, await readJson(req, 4096)));
    } },

    'POST /api/logout': { handler(req, res, { session }) { auth.logout(session); send(res, 204, null, { 'Set-Cookie': auth.clearCookie() }); } },
    'POST /api/logout-all': { handler(req, res, { session }) { auth.logoutAll(session.user.id); send(res, 204, null, { 'Set-Cookie': auth.clearCookie() }); } },
    'GET /api/me': { handler: (req, res, { session }) => me(session) },
    'POST /api/password': { async handler(req, res, { session, ip }) { await auth.changePassword(session, ip, await readJson(req, 4096)); send(res, 204); } },
    'POST /api/account/email': { async handler(req, res, { session, ip }) { return auth.setEmail(session, ip, await readJson(req, 4096)); } },
    'POST /api/account/delete': { async handler(req, res, { session, ip }) {
      await auth.deleteAccount(session, ip, await readJson(req, 4096));
      send(res, 204, null, { 'Set-Cookie': auth.clearCookie() });
    } },

    'GET /api/passkeys': { handler: (req, res, { session }) => ({ items: db.prepare('SELECT id, nazwa, created, last_used AS lastUsed FROM passkeys WHERE user_id = ? ORDER BY created').all(session.user.id).map(r => ({ ...r })) }) },
    'POST /api/passkeys/options': { async handler(req, res, { session }) {
      const u = session.user;
      const existing = db.prepare('SELECT id, transports FROM passkeys WHERE user_id = ?').all(u.id);
      const options = await generateRegistrationOptions({
        rpName: config.rpName, rpID: config.rpId, userName: u.name, userDisplayName: u.name,
        attestationType: 'none', authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
        excludeCredentials: existing.map(c => ({ id: c.id, transports: JSON.parse(c.transports || '[]') }))
      });
      return { cid: auth.putChallenge({ kind: 'add-passkey', challenge: options.challenge, uid: u.id }), options };
    } },
    'POST /api/passkeys/verify': { async handler(req, res, { session }) {
      const body = await readJson(req);
      const c = auth.takeChallenge(body.cid);
      if (c?.kind !== 'add-passkey' || c.uid !== session.user.id) throw new HttpError(400, 'wyzwanie', 'Wyzwanie wygasło, spróbuj ponownie.');
      savePasskey(session.user.id, await verifyReg(body, c), body);
      send(res, 204);
    } },
    'DELETE /api/passkeys/{id}': { handler(req, res, { params, session }) {
      const u = auth.userById(session.user.id);
      const n = db.prepare('SELECT COUNT(*) n FROM passkeys WHERE user_id = ?').get(u.id).n;
      if (!u.password_hash && n <= 1) throw new HttpError(409, 'ostatni-sposob', 'To jedyny sposób logowania – najpierw ustaw hasło.');
      const r = db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').run(params.id, u.id);
      if (!r.changes) throw new HttpError(404, 'brak');
      send(res, 204);
    } },

    /* ------------------------------------------- administrator (pierwsze konto) ---- */
    'GET /api/admin/users': { auth: 'admin', handler: () => ({ items: db.prepare(`SELECT u.id, u.name, u.email, u.admin, u.owner, u.disabled, u.created,
        (u.password_hash IS NOT NULL) AS hasPassword, (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkeys,
        (SELECT MAX(last_seen) FROM sessions s WHERE s.user_id = u.id) AS lastSeen FROM users u ORDER BY u.created`).all()
      .map(r => ({ id: r.id, name: r.name, email: r.email, admin: !!r.admin, owner: !!r.owner, disabled: !!r.disabled, created: r.created,
        hasPassword: !!r.hasPassword, passkeys: r.passkeys, lastSeen: r.lastSeen ? new Date(r.lastSeen).toISOString() : null })) }) },
    'POST /api/admin/users/{id}/password-reset': { auth: 'admin', handler: (req, res, { params, session }) => auth.adminIssueReset(session.user, params.id) },
    'POST /api/admin/users/{id}/disable': { auth: 'admin', async handler(req, res, { params, session }) {
      const body = await readJson(req, 1024);
      const u = auth.userById(params.id);
      if (!u) throw new HttpError(404, 'brak');
      if (u.admin || u.id === session.user.id) throw new HttpError(400, 'admin', 'Nie można wyłączyć administratora.');
      db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(body.disabled === false ? 0 : 1, u.id);
      if (body.disabled !== false) auth.logoutAll(u.id);
      return { ok: true, disabled: body.disabled !== false };
    } },
    'DELETE /api/admin/users/{id}': { auth: 'admin', handler(req, res, { params, session }) {
      const u = auth.userById(params.id);
      if (!u) throw new HttpError(404, 'brak');
      if (u.admin || u.id === session.user.id) throw new HttpError(400, 'admin', 'Administratora usuwa się z jego własnego konta.');
      auth.removeUser(u.id);
      send(res, 204);
    } },
    'GET /api/admin/invites': { auth: 'admin', handler: () => ({
      inviteOnly: auth.config.inviteOnly,
      items: db.prepare('SELECT i.code, i.note, i.created, i.used_at AS usedAt, u.name AS usedByName FROM invites i LEFT JOIN users u ON u.id = i.used_by ORDER BY i.created DESC').all().map(r => ({ ...r }))
    }) },
    'POST /api/admin/invites': { auth: 'admin', async handler(req, res, { session }) {
      const body = await readJson(req, 1024);
      const code = crypto.randomBytes(8).toString('hex').toUpperCase();   // 64 bity, jak w Gym
      db.prepare('INSERT INTO invites (code, note, created_by, created) VALUES (?, ?, ?, ?)').run(code, String(body.note || '').slice(0, 60) || null, session.user.id, new Date(now()).toISOString());
      return { code };
    } },
    'DELETE /api/admin/invites/{code}': { auth: 'admin', handler(req, res, { params }) {
      const r = db.prepare('DELETE FROM invites WHERE code = ? AND used_by IS NULL').run(String(params.code).toUpperCase());
      if (!r.changes) throw new HttpError(404, 'brak', 'Nie ma takiego (nieużytego) kodu.');
      send(res, 204);
    } },

    /* ------------------------------------------------------------- produkty ---- */
    'GET /api/search': { async handler(req, res, { query, session }) {
      const q = String(query.get('q') || '').slice(0, 100);
      if (!q.trim()) throw new HttpError(400, 'brak-q', 'Podaj zapytanie.');
      const limit = Math.min(50, Math.max(1, Number(query.get('limit')) || 20));
      // { items, poprawione? } – `poprawione` (2.3.0) = zapytanie po poprawieniu literówki, gdy pierwotne nic nie dało
      // jezyk: Accept-Language interfejsu (pl → produkty polskie pierwsze, en → bez preferencji kraju); brak → konto
      return wyszukiwarka.szukaj(q, { limit, viewer: viewer(session), jezyk: headerLang(req.headers?.['accept-language']) });
    } },
    'GET /api/barcode/{ean}': { async handler(req, res, { params, session }) {
      if (!normalizeEan(params.ean)) throw new HttpError(400, 'zly-kod', 'Niepoprawny kod kreskowy.');
      const p = await wyszukiwarka.byBarcode(params.ean, { viewer: viewer(session), jezyk: headerLang(req.headers?.['accept-language']) });
      if (!p) throw new HttpError(404, 'brak', 'Nie znaleziono.');
      return p;
    } },
    'GET /api/product/{src}/{id}': { async handler(req, res, { params, session }) {
      const p = await wyszukiwarka.get(params.src, params.id, { viewer: viewer(session) });
      if (!p) throw new HttpError(404, 'brak', 'Nie znaleziono.');
      return p;
    } },
    'GET /api/sources': { async handler(req, res, { session }) { await registry.refresh(); return { items: registry.info(viewer(session)) }; } },

    'GET /api/export': { handler(req, res, { session }) {
      const uid = session.user.id;
      const body = { format: 'habcore-fit.export.v1', exportedAt: new Date(now()).toISOString(), konto: publicUser(auth.userById(uid)),
        diary: collections.dump(uid, 'entries'), custom: collections.dump(uid, 'custom_products'), recipes: collections.dump(uid, 'recipes'),
        targets: collections.dump(uid, 'targets'), readings: collections.dump(uid, 'readings'), settings: collections.dump(uid, 'settings') };
      send(res, 200, body, { 'Content-Disposition': `attachment; filename="openfit-eksport-${body.exportedAt.slice(0, 10)}.json"` });
    } }
  };
  for (const [name, table] of Object.entries(COLLECTIONS)) {
    core[`GET /api/${name}`] = { handler(req, res, { query, session }) {
      const since = query.get('since'), from = query.get('from'), to = query.get('to');
      if (since !== null && !/^\d{1,15}$/.test(since)) throw new HttpError(400, 'zly-parametr', 'since: liczba ms.');
      if ((from && !ISO_DATE.test(from)) || (to && !ISO_DATE.test(to))) throw new HttpError(400, 'zly-parametr', 'Data: RRRR-MM-DD.');
      return collections.list(session.user.id, table, { since: since !== null ? Number(since) : undefined, from, to });
    } };
    core[`PUT /api/${name}`] = { async handler(req, res, { session }) { const body = await readJson(req); return collections.put(session.user.id, table, body.items); } };
  }

  function viewer(session) { return { id: session.user.id, owner: !!session.user.owner, admin: !!session.user.admin }; }
  async function verifyReg(body, c) {
    let v;
    try { v = await verifyRegistrationResponse({ response: body.credential, expectedChallenge: c.challenge, expectedOrigin: config.origins, expectedRPID: config.rpId, requireUserVerification: false }); }
    catch { throw new HttpError(400, 'passkey', 'Nie udało się zweryfikować passkeya.'); }
    if (!v.verified) throw new HttpError(400, 'passkey', 'Nie udało się zweryfikować passkeya.');
    return v;
  }
  function savePasskey(userId, v, body) {
    const { credential } = v.registrationInfo;
    const transports = Array.isArray(body.credential?.response?.transports) ? body.credential.response.transports.filter(t => typeof t === 'string').slice(0, 8) : [];
    if (db.prepare('SELECT 1 FROM passkeys WHERE id = ?').get(credential.id)) throw new HttpError(409, 'passkey-istnieje', 'Ten passkey jest już zapisany.');
    db.prepare('INSERT INTO passkeys (id, user_id, public_key, counter, transports, nazwa, created) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(credential.id, userId, b64u(credential.publicKey), credential.counter || 0, JSON.stringify(transports), String(body.nazwa || '').slice(0, 60) || null, new Date(now()).toISOString());
  }

  /* --------------------------------------------------------------------- moduły ---- */
  const ctx = { db, auth, registry, wyszukiwarka, collections, config, send, readJson, HttpError, log };
  const routes = { ...core };
  for (const m of MODULES) {
    const mod = gate(m, await m.createModule(ctx), config);
    for (const [k, v] of Object.entries(mod.routes || {})) {
      if (routes[k]) throw new Error(`trasa zdefiniowana dwa razy: ${k}`);
      routes[k] = v;
    }
  }
  const table = Object.entries(routes).map(([key, r]) => {
    const [method, pattern] = key.split(' ');
    const names = [];
    const re = new RegExp('^' + pattern.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
    return { method, pattern, re, names, auth: r.auth || 'session', handler: r.handler };
  });

  /* ---------------------------------------------------------------- obsługa ---- */
  async function handle(req, res) {
    const t0 = Date.now();
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { error: 'zly-adres' }); }
    let route = null, params = {}, pathMatched = false;
    for (const r of table) {
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== req.method && !(req.method === 'HEAD' && r.method === 'GET')) continue;
      route = r;
      r.names.forEach((n, i) => { try { params[n] = decodeURIComponent(m[i + 1]); } catch { params[n] = m[i + 1]; } });
      break;
    }
    const ip = ipOf(req);
    res.fitLang = reqLang(req);   // język komunikatów tej odpowiedzi (Accept-Language; bez wskazania – en)
    let session = null;
    if (!route || route.auth === 'session' || route.auth === 'admin') {
      session = auth.session(req);
      if (!session) return done(401);          // także nieznane ścieżki: najpierw sesja
      if (route?.auth === 'admin' && !session.user.admin) return done(403, { error: 'admin', message: 'Tylko dla administratora.' });
    }
    if (!route) return done(pathMatched ? 405 : 404, { error: pathMatched ? 'metoda' : 'brak' });
    try {
      const out = await route.handler(req, res, { params, query: url.searchParams, session, user: session ? { id: session.user.id, name: session.user.name, admin: !!session.user.admin, owner: !!session.user.owner } : null, ip, send });
      if (!res.headersSent) send(res, 200, out ?? { ok: true });
    } catch (e) {
      if (e instanceof HttpError) {
        const h = e.extra?.retryAfter ? { 'Retry-After': String(e.extra.retryAfter) } : {};
        send(res, e.status, { error: e.code, ...(e.msg ? { message: e.msg } : {}), ...(e.extra || {}) }, h);
      } else {
        // Do logu tylko nazwa błędu i trasa – nigdy treść żądania.
        log(`błąd ${route.method} ${route.pattern}: ${e?.name || 'Error'}`);
        send(res, 500, { error: 'blad-serwera' });
      }
    }
    logLine(route.pattern);

    function done(status, body) { send(res, status, body); logLine('-'); }
    function logLine(pattern) {
      // Log bez zapytań, parametrów i nazw: metoda + wzorzec trasy + status + czas.
      if (process.env.FIT_ACCESS_LOG === '1') log(`${req.method} ${pattern} ${res.statusCode} ${Date.now() - t0}ms`);
    }
  }

  const server = http.createServer((req, res) => { handle(req, res).catch(() => send(res, 500, { error: 'blad-serwera' })); });
  server.requestTimeout = 30000;
  server.headersTimeout = 15000;
  return { server, db, auth, registry, routes: table, close: () => new Promise(r => { const fin = () => { try { wyszukiwarka.close(); } catch { /* */ } try { if (db.isOpen) db.close(); } catch { /* już zamknięta */ } r(); }; if (server.listening) server.close(fin); else fin(); }) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = configFromEnv();
  const app = await createApp(config);
  app.server.listen(config.port, config.host, () => console.log(`openfit-api: nasłuch ${config.host}:${config.port}, kontrakt ${CONTRACT_VERSION}`));
  const stop = () => app.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
