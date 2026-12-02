// Wspólny schemat pliku źródła (plan 3.5): tabela products + FTS5 + meta. Używa go potok importu (B)
// i indeks adaptera. Plik powstaje POZA repo (/var/lib/openfit/zrodla/<id>/), nigdy w obrazie.
import { normalizeName, normalizeEan } from './normalize.js';

export const NUTRIENTS = ['kcal', 'bialko', 'tluszcz', 'wegle', 'blonnik', 'cukry', 'nasycone', 'sol'];

export const COMMON_SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS products (
  rowid INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  nazwa TEXT NOT NULL, marka TEXT, ean TEXT, jednostka TEXT NOT NULL DEFAULT 'g',
  kcal REAL, bialko REAL, tluszcz REAL, wegle REAL, blonnik REAL, cukry REAL, nasycone REAL, sol REAL,
  porcje TEXT,                 -- JSON [{nazwa, g}]
  kompletnosc REAL NOT NULL DEFAULT 0,
  popularnosc REAL NOT NULL DEFAULT 0,
  name_norm TEXT NOT NULL, brand_norm TEXT
);
CREATE INDEX IF NOT EXISTS products_ean ON products (ean) WHERE ean IS NOT NULL;
CREATE VIRTUAL TABLE IF NOT EXISTS products_fts USING fts5(
  name_norm, brand_norm, content='products', content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2', prefix='2 3'
);`;

export function createCommonSchema(db) { db.exec(COMMON_SCHEMA); }

/** Kompletność 0..1: ile z 8 składników jest podanych. */
export const completeness = na100 => NUTRIENTS.filter(k => na100?.[k] != null).length / NUTRIENTS.length;

/** Przygotowany zapis rekordu wspólnego (product.schema.json) do pliku źródła. */
export function productWriter(db) {
  const ins = db.prepare(`INSERT OR REPLACE INTO products (id, nazwa, marka, ean, jednostka, ${NUTRIENTS.join(', ')}, porcje, kompletnosc, popularnosc, name_norm, brand_norm)
    VALUES (?, ?, ?, ?, ?, ${NUTRIENTS.map(() => '?').join(', ')}, ?, ?, ?, ?, ?)`);
  return p => ins.run(String(p.id), p.nazwa, p.marka ?? null, normalizeEan(p.ean), p.jednostka || 'g',
    ...NUTRIENTS.map(k => p.na100?.[k] ?? null), JSON.stringify(p.porcje || []),
    p.kompletnosc ?? completeness(p.na100), p.popularnosc ?? 0, normalizeName(p.nazwa), p.marka ? normalizeName(p.marka) : null);
}

/** Po wstawieniu wszystkich rekordów: przebudowa FTS + optymalizacja. */
export function finishIndex(db) {
  db.exec(`INSERT INTO products_fts(products_fts) VALUES ('rebuild'); INSERT INTO products_fts(products_fts) VALUES ('optimize');`);
}

/** Wiersz tabeli products → rekord wspólny. */
export function rowToProduct(src, r) {
  const out = {
    src, id: r.id, nazwa: r.nazwa, marka: r.marka ?? null, ean: r.ean ?? null, jednostka: r.jednostka || 'g',
    na100: Object.fromEntries(NUTRIENTS.map(k => [k, r[k] ?? null])),
    porcje: r.porcje ? JSON.parse(r.porcje) : [],
    kompletnosc: r.kompletnosc ?? 0, popularnosc: r.popularnosc ?? 0
  };
  return out;
}
