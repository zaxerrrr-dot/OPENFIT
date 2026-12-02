// Konta OpenFIT (2.0, decyzja właściciela 2.12): rejestracja, logowanie, reset hasła, passkeye, sesje –
// mechanizmy przeniesione z Habcore Gym (api/server.js, password.js, rate-limit.js), na SQLite zamiast db.json.
//
// Zasady jak w Gym:
//  - login = nazwa albo e-mail (nameKey: NFKC, trim, małe litery); hasło min. 12 znaków (passwordProblem);
//  - pierwsze konto = właściciel + administrator (FIRST_USER_ADMIN w Gym; tu zawsze);
//  - INVITE_ONLY=1 → rejestracja tylko z kodem zaproszenia od administratora (domyślnie wyłączone, jak w Gym);
//  - reset hasła: kod jednorazowy od administratora (Gym) albo – nowość, gdy jest SMTP – kod mailem;
//  - błędne hasła: blokada konta po 10 z rzędu (15 min, ×2, maks. 24 h, w bazie – przetrwa restart) + limity adresu
//    (okno 20/min, narastająca pauza po 20 porażkach – createBackoff z Gym); passkey działa mimo blokady hasła;
//  - sesje: token hfs_ (w bazie tylko SHA-256), ciasteczko HttpOnly/SameSite=Strict albo Bearer dla aplikacji.
import { userLang } from './i18n.js';
import crypto from 'node:crypto';
import {
  hashPassword, verifyPassword, passwordProblem, BusyError, warmUp, nameKey, normalizeEmail,
  makeResetCode, hashResetCode, resetCodeMatches, RESET_TTL_MS
} from './password.js';
import { createBackoff, createWindow } from './rate-limit.js';
import { HttpError, parseCookies } from './http.js';

export const COOKIE = 'hf_sess';
export const SESSION_DAYS = 90;
export const LOCK_AFTER = 10;
export const LOCK_BASE_MS = 15 * 60e3;
export const LOCK_MAX_MS = 24 * 3600e3;
export const MAIL_RESET_TTL_MS = 3600e3;     // kod z maila żyje godzinę (od administratora – 24 h, jak w Gym)
export const NAME_MAX = 40;

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');
const iso = t => new Date(t).toISOString();

const POLICY_MSG = {
  'too-short': 'Hasło musi mieć co najmniej 12 znaków.',
  'too-long': 'Hasło jest za długie.',
  'too-common': 'To hasło jest zbyt popularne albo zbyt proste.'
};
const policy = problem => new HttpError(400, problem, POLICY_MSG[problem] || 'Hasło nie spełnia zasad.');

export function createAuth(db, opts = {}) {
  const {
    now = Date.now, secureCookie = false, cookiePath = '/',
    inviteOnly = false, registrationOpen = true, firstUserWeb = true, legal = null, mailer = null, log = () => {}
  } = opts;
  const q = {
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    userByLogin: db.prepare('SELECT * FROM users WHERE name_key = ? OR email = ? LIMIT 1'),
    userCount: db.prepare('SELECT COUNT(*) n FROM users'),
    owner: db.prepare('SELECT * FROM users WHERE owner = 1'),
    setFails: db.prepare('UPDATE users SET fails = ?, locked_until = ? WHERE id = ?'),
    sessGet: db.prepare('SELECT * FROM sessions WHERE hash = ?'),
    sessAdd: db.prepare('INSERT INTO sessions (hash, user_id, kind, created, last_seen, expires) VALUES (?, ?, ?, ?, ?, ?)'),
    sessTouch: db.prepare('UPDATE sessions SET last_seen = ?, expires = ? WHERE hash = ?'),
    sessDel: db.prepare('DELETE FROM sessions WHERE hash = ?'),
    sessDelUser: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
    sessDelOthers: db.prepare('DELETE FROM sessions WHERE user_id = ? AND hash != ?'),
    sessExpire: db.prepare('DELETE FROM sessions WHERE expires < ?'),
    sessCount: db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id = ? AND expires >= ?'),
    setPw: db.prepare('UPDATE users SET password_hash = ?, pw_set = ?, updated = ?, fails = 0, locked_until = 0, reset_hash = NULL, reset_exp = NULL, reset_by = NULL WHERE id = ?')
  };
  // Limity adresu (Gym: AUTH_BURST, ADDR_FAILS).
  const BURST = createWindow({ max: 60, windowMs: 60e3, now });   // jak AUTH_BURST w Gym
  // Masowe zakładanie kont: najwyżej 10 prób rejestracji na adres na godzinę (Gym ma tylko AUTH_BURST).
  const SIGNUPS = createWindow({ max: 10, windowMs: 3600e3, now });
  const ADDR_FAILS = createBackoff({ free: 20, baseMs: 30e3, maxMs: 15 * 60e3, forgetMs: 3600e3, now });
  const challenges = new Map();
  const sweeper = setInterval(() => { BURST.sweep(); ADDR_FAILS.sweep(); SIGNUPS.sweep(); }, 60e3); sweeper.unref?.();
  warmUp();

  /* ------------------------------------------------------------ limity ---- */
  function gateAddress(ip, kind = 'auth') {
    const w = BURST.take(ip) || ADDR_FAILS.retryAfter(`${kind}|${ip}`);
    if (w) throw new HttpError(429, 'limit', 'Za dużo prób. Spróbuj za chwilę.', { retryAfter: w });
  }
  const strike = (ip, kind = 'auth') => ADDR_FAILS.fail(`${kind}|${ip}`);
  const lockLeft = u => (u && u.locked_until > now() ? Math.ceil((u.locked_until - now()) / 1000) : 0);
  function accountFailure(u) {
    const fails = u.fails + 1;
    const until = fails >= LOCK_AFTER ? now() + Math.min(LOCK_MAX_MS, LOCK_BASE_MS * 2 ** (fails - LOCK_AFTER)) : u.locked_until;
    q.setFails.run(fails, until, u.id);
  }

  /* ------------------------------------------------------------ sesje ---- */
  function newSession(user, kind = 'web') {
    const token = 'hfs_' + rand(32);
    const t = now();
    q.sessExpire.run(t);
    q.sessAdd.run(sha(token), user.id, kind, t, t, t + SESSION_DAYS * 86400e3);
    return { token, expiresAt: t + SESSION_DAYS * 86400e3, kind, user };
  }
  const cookieHeader = (token, maxAgeS = SESSION_DAYS * 86400) =>
    `${COOKIE}=${token}; Path=${cookiePath}; HttpOnly; SameSite=Strict; Max-Age=${maxAgeS}${secureCookie ? '; Secure' : ''}`;
  const clearCookie = () => `${COOKIE}=; Path=${cookiePath}; HttpOnly; SameSite=Strict; Max-Age=0${secureCookie ? '; Secure' : ''}`;

  function tokenOf(req) {
    const m = /^Bearer (hfs_[A-Za-z0-9_-]{32,})$/.exec(String(req.headers.authorization || ''));
    if (m) return m[1];
    const c = parseCookies(req.headers.cookie)[COOKIE];
    return c && /^hfs_[A-Za-z0-9_-]{32,}$/.test(c) ? c : null;
  }

  /** Sesja żądania albo null: { hash, kind, user }. Konto zablokowane przez administratora = brak sesji. */
  function session(req) {
    const tok = tokenOf(req);
    if (!tok) return null;
    const h = sha(tok);
    const s = q.sessGet.get(h);
    const t = now();
    if (!s || s.expires < t) { if (s) q.sessDel.run(h); return null; }
    const user = q.userById.get(s.user_id);
    if (!user || user.disabled) return null;
    if (t - s.last_seen > 3600e3) q.sessTouch.run(t, t + SESSION_DAYS * 86400e3, h);
    // userId/admin/owner na wierzchu – wygoda dla modułów (F: liczniki AI per konto).
    return { hash: h, kind: s.kind, user, userId: user.id, admin: !!user.admin, owner: !!user.owner };
  }

  /* ------------------------------------------------------ logowanie hasłem ---- */
  async function loginPassword(ip, body) {
    gateAddress(ip);
    const ident = nameKey(String(body.identifier ?? body.name ?? body.email ?? '').slice(0, 300));
    const pw = typeof body.password === 'string' ? body.password : '';
    if (!pw || pw.length > 256) throw new HttpError(401, 'zle-dane');
    const user = ident ? q.userByLogin.get(ident, ident) : (q.userCount.get().n === 1 ? q.owner.get() : null);
    const locked = lockLeft(user);
    if (locked) throw new HttpError(429, 'blokada', 'Logowanie hasłem zablokowane po zbyt wielu błędach.', { retryAfter: locked });
    // Porażka liczona od razu (równoległe próby), cofana przy sukcesie – jak passwordAttempt w Gym.
    if (user) accountFailure(user);
    let ok = false;
    try { ok = await verifyPassword(pw, user?.password_hash); }
    catch (e) { if (e instanceof BusyError) throw new HttpError(429, 'zajete', 'Serwer zajęty, spróbuj za chwilę.', { retryAfter: 2 }); throw e; }
    if (!ok || !user) { strike(ip); throw new HttpError(401, 'zle-dane'); }
    if (user.disabled) throw new HttpError(403, 'wylaczone', 'To konto zostało wyłączone.');
    q.setFails.run(0, 0, user.id);
    return newSession(q.userById.get(user.id), body.klient === 'natywny' ? 'natywny' : 'web');
  }

  /* --------------------------------------------------------- rejestracja ---- */
  function checkName(raw) {
    const name = String(raw ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, NAME_MAX);
    if (!name) throw new HttpError(400, 'brak-nazwy', 'Podaj nazwę konta.');
    if (name.includes('@')) throw new HttpError(400, 'zla-nazwa', 'Nazwa nie może zawierać „@” (e-mail podaj w osobnym polu).');
    return name;
  }
  const nameTaken = (key, exceptId = '') => !!db.prepare('SELECT 1 FROM users WHERE (name_key = ? OR email = ?) AND id != ?').get(key, key, exceptId);
  const emailTaken = (email, exceptId = '') => !!db.prepare('SELECT 1 FROM users WHERE (email = ? OR name_key = ?) AND id != ?').get(email, email, exceptId);
  function checkEmail(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const e = normalizeEmail(String(raw));
    if (!e) throw new HttpError(400, 'zly-email', 'Niepoprawny adres e-mail.');
    return e;
  }
  function checkLegal(body) {
    if (!legal) return null;
    const l = body.legal;
    if (!l || l.v !== legal.version || l.terms !== true || l.health !== true) {
      throw new HttpError(400, 'dokumenty', 'Zaakceptuj regulamin, politykę prywatności i przetwarzanie danych o zdrowiu.', { legal: { v: legal.version } });
    }
    return JSON.stringify({ v: legal.version, at: iso(now()), terms: true, health: true });
  }
  /** Czy wolno założyć konto (przed kosztownym haszem): tryb rejestracji + kod zaproszenia. */
  function checkSignupAllowed(ip, body) {
    gateAddress(ip, 'signup');
    const ws = SIGNUPS.take(ip);
    if (ws) throw new HttpError(429, 'limit', 'Za dużo rejestracji z tego adresu. Spróbuj później.', { retryAfter: ws });
    const first = q.userCount.get().n === 0;
    // Pierwsze konto zostaje właścicielem i administratorem. Jak FIRST_USER_ADMIN w Gym (domyślnie wyłączone): bez
    // FIRST_USER_WEB=1 nikt z sieci nie przejmie pustej instancji – właściciel zakłada konto skryptem.
    if (first && !firstUserWeb) throw new HttpError(403, 'brak-wlasciciela', 'Rejestracja ruszy po założeniu konta właściciela.');
    if (first) return { first: true, invite: null };
    if (!registrationOpen) throw new HttpError(403, 'zamknieta', 'Rejestracja jest wyłączona.');
    if (!inviteOnly) return { first: false, invite: null };
    const code = String(body.code ?? '').trim().toUpperCase();
    const inv = code && db.prepare('SELECT * FROM invites WHERE code = ? AND used_by IS NULL').get(code);
    if (!inv) { strike(ip, 'signup'); throw new HttpError(403, 'zaproszenie', 'Potrzebny jest ważny kod zaproszenia.'); }
    return { first: false, invite: code };
  }
  /** Tworzy konto w jednej transakcji (bez await w środku – dwie rejestracje nie przegonią się). */
  function insertUser({ name, email, hash, legalJson, invite }) {
    const key = nameKey(name);
    db.exec('BEGIN IMMEDIATE');
    try {
      if (nameTaken(key)) throw new HttpError(409, 'nazwa-zajeta', 'Ta nazwa jest już zajęta.');
      if (email && emailTaken(email)) throw new HttpError(409, 'email-zajety', 'Ten e-mail jest już używany.');
      const first = q.userCount.get().n === 0;
      if (invite) {
        const r = db.prepare('UPDATE invites SET used_by = ?, used_at = ? WHERE code = ? AND used_by IS NULL');
        const id0 = rand(12);
        if (!r.run(id0, iso(now()), invite).changes) throw new HttpError(403, 'zaproszenie', 'Kod zaproszenia nie jest już ważny.');
        return finish(id0);
      }
      return finish(rand(12));
      function finish(id) {
        const t = iso(now());
        db.prepare(`INSERT INTO users (id, name, name_key, email, password_hash, pw_set, admin, owner, legal, created, updated)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, name, key, email, hash, hash ? t : null, first ? 1 : 0, first ? 1 : 0, legalJson, t, t);
        db.exec('COMMIT');
        return q.userById.get(id);
      }
    } catch (e) { try { db.exec('ROLLBACK'); } catch { /* już */ } throw e; }
  }

  async function registerPassword(ip, body) {
    const name = checkName(body.name);
    const email = checkEmail(body.email);
    const legalJson = checkLegal(body);
    const { invite } = checkSignupAllowed(ip, body);
    const problem = passwordProblem(body.password, name);
    if (problem) throw policy(problem);
    if (nameTaken(nameKey(name))) throw new HttpError(409, 'nazwa-zajeta', 'Ta nazwa jest już zajęta.');
    const hash = await hashPassword(body.password);
    const user = insertUser({ name, email, hash, legalJson, invite });
    log(`konto: rejestracja${user.owner ? ' (pierwsze konto – właściciel)' : ''}`);
    return newSession(user, body.klient === 'natywny' ? 'natywny' : 'web');
  }

  /** Rejestracja passkeyem – część 1 (sprawdzenia), część 2 robi serwer po weryfikacji WebAuthn. */
  function registerPasskeyCheck(ip, body) {
    const name = checkName(body.name);
    const email = checkEmail(body.email);
    const legalJson = checkLegal(body);
    const { invite } = checkSignupAllowed(ip, body);
    if (nameTaken(nameKey(name))) throw new HttpError(409, 'nazwa-zajeta', 'Ta nazwa jest już zajęta.');
    if (email && emailTaken(email)) throw new HttpError(409, 'email-zajety', 'Ten e-mail jest już używany.');
    return { name, email, legalJson, invite };
  }

  /* --------------------------------------------------- zmiany na koncie ---- */
  async function proveOwner(ip, user, password) {
    // Dowód: obecne hasło (jak proveOwner w Gym). Konto bez hasła (tylko passkey): sesja nie starsza niż 15 min.
    if (!user.password_hash) return 'sesja';
    gateAddress(ip);
    const locked = lockLeft(user);
    if (locked) throw new HttpError(429, 'blokada', 'Logowanie hasłem zablokowane po zbyt wielu błędach.', { retryAfter: locked });
    if (!(await verifyPassword(String(password || ''), user.password_hash))) {
      accountFailure(user); strike(ip);
      throw new HttpError(400, 'zle-haslo', 'Obecne hasło jest błędne.');
    }
    q.setFails.run(0, 0, user.id);
    return 'haslo';
  }

  async function changePassword(sess, ip, body) {
    const user = q.userById.get(sess.user.id);
    const problem = passwordProblem(body.next, user.name);
    if (problem) throw policy(problem);
    await proveOwner(ip, user, body.current);
    const hash = await hashPassword(body.next);
    const t = iso(now());
    q.setPw.run(hash, t, t, user.id);
    q.sessDelOthers.run(user.id, sess.hash);
  }

  async function setEmail(sess, ip, body) {
    const user = q.userById.get(sess.user.id);
    const email = checkEmail(body.email);
    await proveOwner(ip, user, body.password);
    if (email && emailTaken(email, user.id)) { strike(ip, 'email'); throw new HttpError(409, 'email-zajety', 'Ten e-mail jest już używany.'); }
    db.prepare('UPDATE users SET email = ?, updated = ? WHERE id = ?').run(email, iso(now()), user.id);
    return { email };
  }

  async function deleteAccount(sess, ip, body) {
    const user = q.userById.get(sess.user.id);
    if (typeof body.name !== 'string' || body.name.trim() !== user.name) throw new HttpError(400, 'potwierdz-nazwe', 'Wpisz nazwę konta, aby potwierdzić.');
    const others = db.prepare('SELECT COUNT(*) n FROM users WHERE id != ?').get(user.id).n;
    const otherAdmins = db.prepare('SELECT COUNT(*) n FROM users WHERE id != ? AND admin = 1 AND disabled = 0').get(user.id).n;
    if (user.owner && others) throw new HttpError(409, 'wlasciciel', 'Konto właściciela nie może zostać usunięte, dopóki istnieją inne konta.');
    if (user.admin && others && !otherAdmins) throw new HttpError(409, 'ostatni-admin', 'Ostatni administrator nie może odejść, dopóki istnieją inne konta.');
    if (!user.password_hash && now() - sessionCreated(sess) > 15 * 60e3) throw new HttpError(403, 'zaloguj-ponownie', 'Zaloguj się ponownie (passkeyem), aby usunąć konto.');
    await proveOwner(ip, user, body.password);
    removeUser(user.id);
  }
  const sessionCreated = s => q.sessGet.get(s.hash)?.created ?? 0;

  /** Usuwa konto i WSZYSTKIE jego dane (ON DELETE CASCADE: dziennik, kolekcje, sesje, passkeye, tokeny). */
  function removeUser(id) {
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }

  /* --------------------------------------------------------- reset hasła ---- */
  /** Administrator wydaje jednorazowy kod (24 h). Jak w Gym: stare hasło i sesje konta kończą się od razu. */
  function adminIssueReset(admin, targetId) {
    const u = q.userById.get(targetId);
    if (!u) throw new HttpError(404, 'brak', 'Nie ma takiego konta.');
    if (u.admin) throw new HttpError(400, 'admin', 'Administrator ustawia własne hasło w ustawieniach.');
    const code = makeResetCode();
    const exp = now() + RESET_TTL_MS;
    db.prepare('UPDATE users SET password_hash = NULL, reset_hash = ?, reset_exp = ?, reset_by = ?, fails = 0, locked_until = 0, updated = ? WHERE id = ?')
      .run(hashResetCode(code), exp, `admin:${admin.id}`, iso(now()), u.id);
    q.sessDelUser.run(u.id);
    return { code, expiresAt: exp, name: u.name };
  }

  /** „Nie pamiętam hasła”: kod mailem, gdy jest SMTP i konto ma e-mail. Zawsze ta sama odpowiedź (nie zdradza kont). */
  async function requestMailReset(ip, body, { lang = null } = {}) {
    gateAddress(ip, 'reset');
    if (!mailer) throw new HttpError(503, 'brak-poczty', 'Reset mailem jest niedostępny. Poproś administratora o kod resetu.');
    strike(ip, 'reset');    // każda prośba liczy się do pauzy adresu (ochrona przed zasypaniem skrzynek)
    const ident = nameKey(String(body.identifier ?? '').slice(0, 300));
    const user = ident && q.userByLogin.get(ident, ident);
    if (!user || !user.email || user.disabled) return;
    // Kod z maila nie odbiera hasła (ktoś obcy mógł poprosić); zastępuje tylko poprzedni kod z maila.
    if (user.reset_by && user.reset_by.startsWith('admin:') && user.reset_exp > now()) return;
    const code = makeResetCode();
    db.prepare('UPDATE users SET reset_hash = ?, reset_exp = ?, reset_by = ? WHERE id = ?').run(hashResetCode(code), now() + MAIL_RESET_TTL_MS, 'mail', user.id);
    // e-mail w języku konta (ustawienie „jezyk”), a gdy konto go nie ma – w języku żądania
    try { await mailer.sendReset({ to: user.email, name: user.name, code, minutes: MAIL_RESET_TTL_MS / 60e3, lang: userLang(db, user.id) || lang || 'en' }); }
    catch (e) { log(`poczta: błąd wysyłki (${e?.code || e?.name || 'Error'})`); }
  }

  /** Ustawienie nowego hasła kodem (od administratora albo z maila). Loguje i kończy pozostałe sesje. */
  async function redeemReset(ip, body) {
    gateAddress(ip, 'reset');
    const ident = nameKey(String(body.identifier ?? body.name ?? body.email ?? '').slice(0, 300));
    const code = String(body.code ?? '').slice(0, 64);
    if (!ident || !code) throw new HttpError(400, 'brak-danych', 'Podaj nazwę (lub e-mail) i kod.');
    const find = () => { const u = q.userByLogin.get(ident, ident); return u && resetCodeMatches(code, { h: u.reset_hash, exp: u.reset_exp }) ? u : null; };
    const user = find();
    if (!user) { strike(ip, 'reset'); throw new HttpError(400, 'zly-kod', 'Kod jest błędny albo wygasł.'); }
    if (user.disabled) throw new HttpError(403, 'wylaczone', 'To konto zostało wyłączone.');
    const problem = passwordProblem(body.next, user.name);
    if (problem) throw policy(problem);
    const hash = await hashPassword(body.next);
    if (find()?.id !== user.id) throw new HttpError(400, 'zly-kod', 'Kod jest błędny albo wygasł.');
    const t = iso(now());
    q.setPw.run(hash, t, t, user.id);
    q.sessDelUser.run(user.id);
    return newSession(q.userById.get(user.id), body.klient === 'natywny' ? 'natywny' : 'web');
  }

  /* ----------------------------------------------- konto awaryjne (skrypt) ---- */
  /** Skrypt tools/zaloz-konto.sh: pierwsze konto (właściciel) albo nowe hasło istniejącego. */
  async function scriptSetPassword(name, pw) {
    const problem = passwordProblem(pw, name || '');
    if (problem) throw new HttpError(400, problem, POLICY_MSG[problem]);
    const hash = await hashPassword(pw);
    const key = nameKey(name);
    const u = q.userByLogin.get(key, key);
    if (u) { const t = iso(now()); q.setPw.run(hash, t, t, u.id); q.sessDelUser.run(u.id); return { user: q.userById.get(u.id), created: false }; }
    if (q.userCount.get().n) throw new HttpError(409, 'istnieje', 'Konto właściciela już istnieje – skrypt nie zakłada kolejnych kont (rejestracja na stronie).');
    return { user: insertUser({ name: checkName(name), email: null, hash, legalJson: null, invite: null }), created: true };
  }

  /* ------------------------------------------------------- wyzwania WebAuthn ---- */
  function putChallenge(c) {
    const t = now();
    for (const [k, v] of challenges) if (v.exp < t) challenges.delete(k);
    if (challenges.size > 500) challenges.delete(challenges.keys().next().value);
    const cid = rand(16);
    challenges.set(cid, { ...c, exp: t + 5 * 60e3 });
    return cid;
  }
  function takeChallenge(cid) {
    const k = String(cid || '');
    const c = challenges.get(k);
    challenges.delete(k);
    return c && c.exp >= now() ? c : null;
  }

  return {
    session, newSession, cookieHeader, clearCookie, gateAddress, strike, lockLeft,
    loginPassword, registerPassword, registerPasskeyCheck, insertUser,
    changePassword, setEmail, deleteAccount, removeUser,
    adminIssueReset, requestMailReset, redeemReset, scriptSetPassword,
    putChallenge, takeChallenge,
    logout: s => q.sessDel.run(s.hash),
    logoutAll: userId => q.sessDelUser.run(userId),
    sessionCount: userId => q.sessCount.get(userId, now()).n,
    userById: id => q.userById.get(id),
    owner: () => q.owner.get(),
    userCount: () => q.userCount.get().n,
    config: { inviteOnly, registrationOpen, firstUserWeb, legal, mailReset: !!mailer }
  };
}

/** Konto w odpowiedziach API (bez sekretów). */
export const publicUser = u => ({ id: u.id, name: u.name, email: u.email || null, admin: !!u.admin, owner: !!u.owner });
