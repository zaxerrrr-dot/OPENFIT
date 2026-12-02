// Pomocnicze dla testów integracji: baza w pamięci, mały walidator JSON Schema (podzbiór używany przez
// contract/schemas/summary.v1 i spółkę), serwer HTTP z modułem integracji i atrapą sesji właściciela.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..', '..', '..');
export const CONTRACT = path.join(ROOT, 'contract');

/** Dziennik w pamięci: prawdziwe migracje A, gdy są w gałęzi; inaczej kopia potrzebnych tabel (schema-a.sql). */
export const U1 = 'u-test-1';
export const U2 = 'u-test-2';

export function testDb() {
  const db = new DatabaseSync(':memory:');
  const migDir = path.join(ROOT, 'api', 'migrations');
  const files = fs.existsSync(migDir) ? fs.readdirSync(migDir).filter(f => /^\d{3}_[\w-]+\.sql$/.test(f)).sort() : [];
  if (files.length) for (const f of files) db.exec(fs.readFileSync(path.join(migDir, f), 'utf8'));
  else db.exec(fs.readFileSync(path.join(HERE, 'schema-a.sql'), 'utf8'));
  // Konta (A 2.0): dwa konta testowe – U1 (domyślne w testach) i U2 (izolacja).
  for (const [id, n] of [[U1, 'u1'], [U2, 'u2']]) db.prepare('INSERT INTO users (id, name, name_key, created, updated) VALUES (?, ?, ?, ?, ?)').run(id, n, n, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
  return db;
}

export const readJson = p => JSON.parse(fs.readFileSync(p, 'utf8'));
export const schema = name => readJson(path.join(CONTRACT, 'schemas', name));
export const example = name => readJson(path.join(CONTRACT, 'examples', name));

/** Walidator: type, const, enum, pattern, required, properties, additionalProperties:false, items, min/max, maxItems/minItems. Zwraca listę błędów. */
export function validate(s, v, at = '$') {
  const errs = [];
  const typeOf = x => (x === null ? 'null' : Array.isArray(x) ? 'array' : Number.isInteger(x) ? 'integer' : typeof x);
  if (s.const !== undefined && v !== s.const) errs.push(`${at}: const`);
  if (s.enum && !s.enum.includes(v)) errs.push(`${at}: enum`);
  if (s.type) {
    const ts = [].concat(s.type), t = typeOf(v);
    if (!ts.includes(t) && !(t === 'integer' && ts.includes('number'))) { errs.push(`${at}: type ${t} ∉ ${ts}`); return errs; }
  }
  if (typeof v === 'string' && s.pattern && !new RegExp(s.pattern).test(v)) errs.push(`${at}: pattern`);
  if (typeof v === 'number') {
    if (s.minimum !== undefined && v < s.minimum) errs.push(`${at}: minimum`);
    if (s.maximum !== undefined && v > s.maximum) errs.push(`${at}: maximum`);
  }
  if (Array.isArray(v)) {
    if (s.maxItems !== undefined && v.length > s.maxItems) errs.push(`${at}: maxItems`);
    if (s.minItems !== undefined && v.length < s.minItems) errs.push(`${at}: minItems`);
    if (s.items) v.forEach((x, i) => errs.push(...validate(s.items, x, `${at}[${i}]`)));
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const k of s.required || []) if (!(k in v)) errs.push(`${at}: brak ${k}`);
    for (const [k, x] of Object.entries(v)) {
      if (s.properties?.[k]) errs.push(...validate(s.properties[k], x, `${at}.${k}`));
      else if (s.additionalProperties === false) errs.push(`${at}: dodatkowe pole ${k}`);
    }
  }
  return errs;
}

/**
 * Serwer jak u A (uproszczony, ten sam interfejs tras: { auth, handler(req, res, { params, query, ip, send }) },
 * parametry `{id}`): `auth: 'session'` wymaga nagłówka X-Test-Session: ok (atrapa sesji właściciela),
 * 'self' i 'public' – bez sesji. Pełny serwer A testuje app-a.test.js.
 */
export function serve(routes) {
  const table = Object.entries(routes).map(([k, r]) => {
    const [method, p] = k.split(' ');
    const re = new RegExp('^' + p.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)') + '$');
    return { method, re, r };
  });
  const send = (res, status, body) => { res.writeHead(status, body ? { 'Content-Type': 'application/json' } : {}); res.end(body ? JSON.stringify(body) : undefined); };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    for (const { method, re, r } of table) {
      const m = method === req.method && re.exec(url.pathname);
      if (!m) continue;
      if ((r.auth || 'session') === 'session' && req.headers['x-test-session'] !== 'ok') { res.writeHead(401); res.end(); return; }
      try {
        const session = { user: { id: req.headers['x-test-user'] || U1 } };
        const out = await r.handler(req, res, { params: m.groups || {}, query: url.searchParams, ip: req.headers['x-test-ip'] || '127.0.0.1', send, session, user: session.user });
        if (!res.headersSent) send(res, 200, out ?? { ok: true });
      } catch (e) { res.writeHead(500); res.end(String(e.message)); }
      return;
    }
    res.writeHead(404); res.end();
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => server.close(r)) })));
}

/** Wpis dziennika w tabeli entries (jak zapisze go A): kolumny liczbowe = migawka `wartosci`. */
export function addEntry(db, e) {
  const w = e.wartosci || {};
  db.prepare(`INSERT INTO entries (user_id, id, date, meal, src, product_id, name, qty, unit, grams, kcal, bialko, tluszcz, wegle, blonnik, cukry, nasycone, sol, data, _ts, deleted)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    e.userId ?? U1, e.id, e.date, e.meal, e.src ?? null, e.productId ?? null, e.name ?? '', e.qty ?? 1, e.unit ?? 'g', e.grams ?? 100,
    w.kcal ?? null, w.bialko ?? null, w.tluszcz ?? null, w.wegle ?? null, w.blonnik ?? null, w.cukry ?? null, w.nasycone ?? null, w.sol ?? null,
    JSON.stringify(e), e._ts ?? 1, e.deleted ? 1 : 0);
}
export const addRow = (db, table, rec, extra = {}) => {
  const { userId = U1, ...rest } = extra;
  extra = rest;
  const cols = ['user_id', 'id', 'data', '_ts', 'deleted', ...Object.keys(extra)];
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(userId, rec.id, JSON.stringify(rec), rec._ts ?? 1, rec.deleted ? 1 : 0, ...Object.values(extra));
};
