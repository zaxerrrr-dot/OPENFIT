// Parowanie z Habcore Gym i tokeny `on_…` (plan 6.1, Gym: docs/dev/SISTER_APPS.md).
//
// - Kod: 8 znaków [A-Z0-9] bez mylących (0/O, 1/I/L), ważny 10 minut, jednorazowy; w bazie tylko SHA-256.
//   Nowy kod unieważnia poprzednie niewykorzystane (na ekranie jest zawsze jeden).
// - Token: `on_` + 32 bajty base64url; w bazie tylko SHA-256 i 4 ostatnie znaki (hint). Jedyny zakres
//   `summary:read` – innych zakresów nie ma w kodzie. Odwołanie = revoked = 1 (od razu 401).
// - Wartość tokenu i kodu nigdy nie trafia do logów ani do odpowiedzi poza jedną chwilą wydania.
import crypto from 'node:crypto';

export const CODE_TTL_MS = 10 * 60e3;
export const SCOPE = 'summary:read';
export const APP = 'opengym';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // bez 0 O 1 I L
export const TOKEN_RE = /^on_[A-Za-z0-9_-]{16,}$/;

export const sha256 = s => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');

export function newCode() {
  // Bez przesunięcia modulo: odrzucamy bajty spoza wielokrotności długości alfabetu.
  let out = '';
  const lim = 256 - (256 % ALPHABET.length);
  while (out.length < 8) for (const b of crypto.randomBytes(16)) { if (b < lim && out.length < 8) out += ALPHABET[b % ALPHABET.length]; }
  return out;
}

/** Kod tak, jak wpisał go człowiek: bez spacji i myślników, wielkie litery. Null = nie ten kształt. */
export function normalizeCode(raw) {
  const c = String(raw || '').replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{8}$/.test(c) ? c : null;
}

/** Nowy kod parowania (sesja konta `userId`). Zwraca { code, expiresAt }. */
export function createPairCode(db, userId, now = Date.now()) {
  if (!userId) throw new Error('brak konta');
  const code = newCode();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM pair_codes WHERE user_id = ?').run(String(userId)); // jeden kod na konto: nowy unieważnia poprzedni
    db.prepare('INSERT INTO pair_codes (hash, user_id, expires, used) VALUES (?, ?, ?, 0)').run(sha256(code), String(userId), now + CODE_TTL_MS);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { code, expiresAt: now + CODE_TTL_MS };
}

/**
 * Wymiana kodu na token. Zwraca { token, scopes } albo null (zły/wygasły/użyty kod → 401).
 * Zużycie kodu i wydanie tokenu w jednej transakcji: kod działa dokładnie raz, nawet przy dwóch równoległych próbach.
 */
export function redeemCode(db, rawCode, { now = Date.now(), app = APP } = {}) {
  const code = normalizeCode(rawCode);
  if (!code) return null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const pc = db.prepare('SELECT user_id FROM pair_codes WHERE hash = ? AND used = 0 AND expires > ?').get(sha256(code), now);
    const r = pc ? db.prepare('UPDATE pair_codes SET used = 1 WHERE hash = ? AND used = 0 AND expires > ?').run(sha256(code), now) : { changes: 0 };
    if (r.changes !== 1) { db.exec('ROLLBACK'); return null; }
    const token = 'on_' + crypto.randomBytes(32).toString('base64url');
    const id = 'it_' + crypto.randomBytes(9).toString('base64url');
    db.prepare('INSERT INTO integration_tokens (id, user_id, hash, app, scopes, hint, created, last_used, revoked) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0)')
      .run(id, pc.user_id, sha256(token), app, JSON.stringify([SCOPE]), token.slice(-4), new Date(now).toISOString());
    db.exec('COMMIT');
    return { token, scopes: [SCOPE] };
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* już zamknięta */ } throw e; }
}

/** Token z nagłówka Authorization → rekord aktywnego tokenu z zakresem summary:read albo null. */
export function checkToken(db, authorization, now = Date.now()) {
  const m = /^Bearer\s+(\S+)$/i.exec(String(authorization || ''));
  if (!m || !TOKEN_RE.test(m[1])) return null;
  const row = db.prepare('SELECT id, user_id, scopes, last_used FROM integration_tokens WHERE hash = ? AND revoked = 0').get(sha256(m[1]));
  if (!row) return null;
  let scopes = [];
  try { scopes = JSON.parse(row.scopes); } catch { /* brak */ }
  if (!Array.isArray(scopes) || !scopes.includes(SCOPE)) return null;
  // last_used z dokładnością do minuty – bez zapisu przy każdym odczycie.
  const iso = new Date(now).toISOString();
  if (!row.last_used || Date.parse(row.last_used) < now - 60e3) db.prepare('UPDATE integration_tokens SET last_used = ? WHERE id = ?').run(iso, row.id);
  return { id: row.id, userId: row.user_id };
}

/** Lista aktywnych tokenów (kontrakt integration-token.schema.json) – bez wartości, tylko końcówka. */
export function listTokens(db, userId) {
  return db.prepare('SELECT id, app, scopes, hint, created, last_used FROM integration_tokens WHERE user_id = ? AND revoked = 0 ORDER BY created DESC').all(String(userId))
    .map(r => {
      let scopes = [SCOPE];
      try { const s = JSON.parse(r.scopes); if (Array.isArray(s)) scopes = s.filter(x => x === SCOPE); } catch { /* domyślny */ }
      return { id: r.id, app: r.app, scopes, hint: r.hint, created: r.created, lastUsed: r.last_used || null };
    });
}

/** Odwołanie tokenu. true = był aktywny i jest odwołany; false = nie ma takiego (404). */
export function revokeToken(db, userId, id) {
  return db.prepare('UPDATE integration_tokens SET revoked = 1 WHERE id = ? AND user_id = ? AND revoked = 0').run(String(id || ''), String(userId)).changes === 1;
}
