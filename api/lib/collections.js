// Kolekcje synchronizowane (plan 3.9): id z urządzenia, _ts, nagrobki; scalanie „ostatni zapis wygrywa” per rekord.
import { HttpError, ISO_DATE } from './http.js';
import { normalizeName } from '../sources/normalize.js';
import { tx } from './db.js';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MEALS = new Set(['sniadanie', 'drugie_sniadanie', 'obiad', 'podwieczorek', 'kolacja', 'przekaska']);
const UNITS = new Set(['g', 'ml', 'porcja', 'szt']);
export const NUTRIENTS = ['kcal', 'bialko', 'tluszcz', 'wegle', 'blonnik', 'cukry', 'nasycone', 'sol'];
const MAX_RECORD = 64 * 1024;

const bad = (i, msg) => new HttpError(400, 'zly-rekord', `Rekord ${i}: ${msg}`);
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const nutrientsOk = o => o && typeof o === 'object' && !Array.isArray(o) &&
  ['kcal', 'bialko', 'tluszcz', 'wegle'].every(k => k in o) &&
  Object.entries(o).every(([k, v]) => NUTRIENTS.includes(k) && (v === null || (isNum(v) && v >= 0)));

/** Wspólna kontrola pól scalania. Zwraca rekord znormalizowany. */
function base(r, i) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) throw bad(i, 'nie jest obiektem');
  if (!ID.test(String(r.id))) throw bad(i, 'zły id');
  if (!Number.isSafeInteger(r._ts) || r._ts < 0) throw bad(i, 'zły _ts');
  if ('deleted' in r && typeof r.deleted !== 'boolean') throw bad(i, 'deleted musi być boolean');
  if (JSON.stringify(r).length > MAX_RECORD) throw bad(i, 'za duży');
  return r.deleted ? { id: r.id, _ts: r._ts, deleted: true } : r;
}

const miedzy = (lo, hi) => v => isNum(v) && v >= lo && v <= hi;
const PROFIL = {
  plec: v => v === 'k' || v === 'm',
  rokUrodzenia: v => Number.isInteger(v) && v >= 1900 && v <= 2100,
  wzrost: miedzy(100, 250),            // cm
  waga: miedzy(20, 400),               // kg – waga początkowa z ankiety
  praca: v => ['siedzaca', 'stojaca', 'fizyczna'].includes(v),
  treningi: v => Number.isInteger(v) && v >= 0 && v <= 14,   // w tygodniu
  cel: v => ['schudnac', 'utrzymac', 'przytyc'].includes(v),
  tempo: miedzy(0, 1.5),               // kg na tydzień
  wagaDocelowa: miedzy(20, 400),
  wagaObliczen: miedzy(20, 400),       // waga, z której policzono obowiązujący cel
  odlozonoPrzy: miedzy(20, 400),       // waga, przy której odłożono propozycję nowego celu
  zaktualizowano: v => typeof v === 'string' && v.length <= 40
};

const CHECKS = {
  entries(r, i) {
    if (!ISO_DATE.test(String(r.date))) throw bad(i, 'zła data');
    if (!MEALS.has(r.meal)) throw bad(i, 'zły posiłek');
    if (typeof r.name !== 'string' || r.name.length > 200) throw bad(i, 'zła nazwa');
    if (!isNum(r.qty) || r.qty <= 0) throw bad(i, 'zła ilość');
    if (!UNITS.has(r.unit)) throw bad(i, 'zła jednostka');
    if (!isNum(r.grams) || r.grams < 0) throw bad(i, 'złe grams');
    if (!nutrientsOk(r.wartosci)) throw bad(i, 'złe wartosci');
    if (r.na100 !== undefined && !nutrientsOk(r.na100)) throw bad(i, 'złe na100');
  },
  custom_products(r, i) {
    if (typeof r.nazwa !== 'string' || !r.nazwa || r.nazwa.length > 200) throw bad(i, 'zła nazwa');
    if (!nutrientsOk(r.na100)) throw bad(i, 'złe na100');
    if (r.ean != null && !/^\d{8,14}$/.test(String(r.ean))) throw bad(i, 'zły ean');
  },
  recipes(r, i) {
    if (typeof r.nazwa !== 'string' || !r.nazwa) throw bad(i, 'zła nazwa');
    if (!isNum(r.porcje) || r.porcje <= 0) throw bad(i, 'złe porcje');
    if (!Array.isArray(r.skladniki)) throw bad(i, 'złe skladniki');
  },
  targets() {},
  readings(r, i) {
    if (!ISO_DATE.test(String(r.date))) throw bad(i, 'zła data');
    if (!['waga', 'energia_aktywna', 'energia_spoczynkowa', 'kroki', 'trening', 'woda'].includes(r.rodzaj)) throw bad(i, 'zły rodzaj');
    if (!isNum(r.wartosc)) throw bad(i, 'zła wartosc');
  },
  // Ustawienia to dowolny JSON – poza rekordem „profil” (ankieta: dane o zdrowiu konta, kontrakt 2.3.0,
  // contract/schemas/profile.schema.json), który ma stały kształt i zakresy; każde pole jest opcjonalne.
  // Rekord „jezyk” (2.4.0): język interfejsu konta – 'pl' albo 'en' (lib/i18n.js czyta go do e-maili).
  settings(r, i) {
    if (r.id === 'jezyk') { if (r.value !== 'pl' && r.value !== 'en') throw bad(i, 'jezyk: pl albo en'); return; }
    if (r.id !== 'profil') return;
    const v = r.value;
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad(i, 'profil: value musi być obiektem');
    for (const [k, w] of Object.entries(v)) {
      const reg = PROFIL[k];
      if (!reg) throw bad(i, `profil: nieznane pole ${String(k).slice(0, 40)}`);
      if (w !== null && !reg(w)) throw bad(i, `profil: złe pole ${k}`);
    }
  }
};

/** Dodatkowe kolumny tabeli liczone z rekordu (do zapytań bez parsowania JSON). */
const EXTRA = {
  entries: r => {
    const w = r.wartosci || {};
    return { date: r.date ?? null, meal: r.meal ?? null, src: r.src ?? null, product_id: r.productId ?? null, name: r.name ?? null,
      qty: r.qty ?? null, unit: r.unit ?? null, grams: r.grams ?? null,
      ...Object.fromEntries(NUTRIENTS.map(k => [k, isNum(w[k]) ? w[k] : null])) };
  },
  custom_products: r => ({ ean: r.ean ?? null, name_norm: r.nazwa ? normalizeName(r.nazwa) : null }),
  readings: r => ({ date: r.date ?? null })
};

export const COLLECTIONS = {
  diary: 'entries', custom: 'custom_products', recipes: 'recipes', targets: 'targets', readings: 'readings', settings: 'settings'
};

export function createCollections(db, { now = Date.now } = {}) {
  const cache = {};
  const stmts = table => {
    if (cache[table]) return cache[table];
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
    const extra = cols.filter(c => !['user_id', 'id', 'data', '_ts', 'deleted', '_srv'].includes(c));
    const all = ['user_id', 'id', 'data', '_ts', 'deleted', '_srv', ...extra];
    // Każde zapytanie ma user_id = ? – dane kont są rozdzielone (test izolacji: api/test/konta.test.js).
    return (cache[table] = {
      extra,
      get: db.prepare(`SELECT _ts FROM ${table} WHERE user_id = ? AND id = ?`),
      upsert: db.prepare(`INSERT INTO ${table} (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')})
        ON CONFLICT(user_id, id) DO UPDATE SET ${all.slice(2).map(c => `${c} = excluded.${c}`).join(', ')}`),
      since: db.prepare(`SELECT data FROM ${table} WHERE user_id = ? AND _srv > ? ORDER BY _srv`),   // czas serwera (003)
      alive: db.prepare(`SELECT data FROM ${table} WHERE user_id = ? AND deleted = 0 ORDER BY _ts`),
      all: db.prepare(`SELECT data FROM ${table} WHERE user_id = ? ORDER BY _ts`),
      range: cols.includes('date') ? db.prepare(`SELECT data FROM ${table} WHERE user_id = ? AND deleted = 0 AND date >= ? AND date <= ? ORDER BY date, _ts`) : null
    });
  };
  const usageBump = db.prepare(`INSERT INTO usage (user_id, src, product_id, count, last_used) VALUES (?, ?, ?, 1, ?)
    ON CONFLICT(user_id, src, product_id) DO UPDATE SET count = count + 1, last_used = excluded.last_used`);

  function list(userId, table, { since, from, to } = {}) {
    if (!userId) throw new Error('list: brak userId');
    const s = stmts(table);
    let rows;
    if (since !== undefined) rows = s.since.all(userId, since);
    else if (from || to) {
      if (!s.range) throw new HttpError(400, 'zly-parametr', 'Ta kolekcja nie ma dat.');
      rows = s.range.all(userId, from || '0000-01-01', to || '9999-12-31');
    } else rows = s.alive.all(userId);
    // ts = znacznik do następnego ?since= (czas serwera; najwyżej ostatni przydzielony _srv).
    return { items: rows.map(r => JSON.parse(r.data)), ts: Math.max(now(), lastSrv) };
  }

  /** Wszystkie rekordy konta (z nagrobkami) – eksport. */
  const dump = (userId, table) => stmts(table).all.all(userId).map(r => JSON.parse(r.data));

  // Czas przyjęcia przez serwer: ściśle rosnący (dwa zapisy w tej samej ms dostają różne wartości), żeby
  // klient z `since = ts` z poprzedniej odpowiedzi niczego nie zgubił.
  let lastSrv = 0;
  const srvNow = () => (lastSrv = Math.max(now(), lastSrv + 1));

  function put(userId, table, items) {
    if (!userId) throw new Error('put: brak userId');
    if (!Array.isArray(items) || items.length > 2000) throw new HttpError(400, 'zle-items', 'items: tablica (maks. 2000).');
    const clean = items.map((r, i) => { const b = base(r, i); if (!b.deleted) CHECKS[table](b, i); return b; });
    const s = stmts(table);
    let applied = 0, skipped = 0;
    tx(db, () => {
      for (const r of clean) {
        const cur = s.get.get(userId, r.id);
        if (cur && cur._ts >= r._ts) { skipped++; continue; }
        const ex = r.deleted ? {} : (EXTRA[table]?.(r) || {});
        s.upsert.run(userId, r.id, JSON.stringify(r), r._ts, r.deleted ? 1 : 0, srvNow(), ...s.extra.map(c => ex[c] ?? null));
        applied++;
        if (table === 'entries' && !r.deleted && !cur && r.src && r.productId) usageBump.run(userId, String(r.src), String(r.productId), now());
      }
    });
    return { applied, skipped, ts: Math.max(now(), lastSrv) };
  }

  return { list, put, dump };
}
