// Szybki czytnik źródła „zbudowanego” (wspólny schemat z api/sources/schema.js + kolumny B).
// Różnica względem built.js (A): kandydaci FTS w kolejności rowid (= popularności, potok importu sortuje
// wiersze), bez liczenia bm25 dla wszystkich dopasowań – p95 < 100 ms także na pełnym OFF.
// Zwraca ten sam obiekt co openCommonFile(file, src) – rejestr może użyć jednego albo drugiego.
import { DatabaseSync } from 'node:sqlite';
import { rowToProduct } from './schema.js';
import { normalizujEan, tokenyZapytania, zapytanieFts } from './normalizuj.js';

const KOL = 'p.rowid AS rowid, p.id, p.nazwa, p.marka, p.ean, p.jednostka, p.kcal, p.bialko, p.tluszcz, p.wegle, p.blonnik, p.cukry, p.nasycone, p.sol, p.porcje, p.kompletnosc, p.popularnosc, p.name_norm, p.brand_norm';

// Kopia produktu z pamięci podręcznej: wyszukiwarka dopisuje do wyniku ocenę i `inneZrodla`, więc każde
// zapytanie dostaje własne obiekty (pola wewnętrzne _* zostają nieenumerowalne).
function kopia(p) {
  const k = { ...p };
  Object.defineProperty(k, '_nazwaNorm', { value: p._nazwaNorm, enumerable: false });
  Object.defineProperty(k, '_markaNorm', { value: p._markaNorm, enumerable: false });
  Object.defineProperty(k, '_pl', { value: p._pl, enumerable: false });
  Object.defineProperty(k, '_rynek', { value: p._rynek, enumerable: false });
  return k;
}

export function openFtsFile(file, src, { kandydaci = 300, cacheMb = 32, pamiec = 400 } = {}) {
  const db = new DatabaseSync(file, { readOnly: true });
  // Słownik indeksu (fts5vocab, tabela tymczasowa – plik zostaje tylko do odczytu): poprawianie literówek.
  let qSlownik = null;
  try {
    db.exec("CREATE VIRTUAL TABLE temp.slownik USING fts5vocab('main', 'products_fts', 'row')");
    qSlownik = db.prepare('SELECT term, doc FROM temp.slownik WHERE term >= ? AND term < ?');
  } catch { /* plik bez FTS5 albo bez fts5vocab – po prostu bez poprawek */ }
  db.exec(`PRAGMA query_only = 1; PRAGMA cache_size = -${Math.round(cacheMb * 1024)}; PRAGMA mmap_size = 0;`);
  const kolumny = new Set(db.prepare('PRAGMA table_info(products)').all().map((c) => c.name));
  // rynek (opcjonalna kolumna źródeł wielorynkowych): kraj/język katalogu produktu, np. „pl”, „de”
  const kolPl = (kolumny.has('pl') ? ', p.pl AS pl' : ', 0 AS pl') + (kolumny.has('rynek') ? ', p.rynek AS rynek' : ', NULL AS rynek');
  const qFts = db.prepare(`SELECT ${KOL}${kolPl} FROM products p
    WHERE p.rowid IN (SELECT rowid FROM products_fts WHERE products_fts MATCH ? ORDER BY rowid LIMIT ?) ORDER BY p.rowid`);
  const qEan = db.prepare(`SELECT ${KOL}${kolPl} FROM products p WHERE p.ean = ? ORDER BY p.rowid LIMIT 1`);
  const qId = db.prepare(`SELECT ${KOL}${kolPl} FROM products p WHERE p.id = ?`);
  const qCount = db.prepare('SELECT COUNT(*) AS n FROM products');

  const naProdukt = (r) => {
    const p = rowToProduct(src, r);
    p.id = String(p.id);
    if (p.ean && !/^\d{8,14}$/.test(p.ean)) p.ean = null;
    if (p.nazwa && p.nazwa.length > 200) p.nazwa = p.nazwa.slice(0, 200);
    // pola wewnętrzne do rankingu – usuwane przed odpowiedzią (czysty() w szukaj.js)
    Object.defineProperty(p, '_nazwaNorm', { value: r.name_norm || '', enumerable: false });
    Object.defineProperty(p, '_markaNorm', { value: r.brand_norm || '', enumerable: false });
    Object.defineProperty(p, '_pl', { value: r.pl === 1, enumerable: false });
    Object.defineProperty(p, '_rynek', { value: r.rynek || null, enumerable: false });
    return p;
  };

  // Pamięć podręczna kandydatów (wyrażenie MATCH → produkty): plik jest niezmienny – po podmianie rejestr
  // otwiera nowy czytnik – a kandydaci nie zależą od konta. Krótkie prefiksy („ml”, „ser”) powtarzają się
  // u wszystkich piszących, więc drugie i kolejne zapytanie nie dotyka dysku. Tylko w pamięci procesu, LRU.
  const lru = new Map();
  const statystyki = { trafienia: 0, pudla: 0 };

  return {
    tokeny: true, // wyszukiwarka B może podać gotowe tokeny
    /** q: tekst albo gotowe tokeny (tokenyZapytania). Zwraca do `kandydaci` trafień wg popularności. */
    search(q, { limit = 20 } = {}) {
      const tokeny = Array.isArray(q) ? q : tokenyZapytania(q);
      const m = zapytanieFts(tokeny);
      if (!m) return [];
      const ile = Math.max(limit, kandydaci);
      const klucz = `${ile}|${m}`;
      let wyn = pamiec > 0 ? lru.get(klucz) : undefined;
      if (wyn) { lru.delete(klucz); lru.set(klucz, wyn); statystyki.trafienia++; }
      else {
        wyn = qFts.all(m, ile).map(naProdukt);
        statystyki.pudla++;
        if (pamiec > 0) { lru.set(klucz, wyn); if (lru.size > pamiec) lru.delete(lru.keys().next().value); }
      }
      return wyn.map(kopia);
    },
    /** Słowa indeksu zaczynające się od `prefiks` z liczbą produktów: [{ term, doc }] – do poprawiania literówek. */
    slownik(prefiks) { try { return qSlownik && prefiks ? qSlownik.all(prefiks, prefiks + '\uffff') : []; } catch { return []; } },
    statystyki,
    byBarcode(ean) { const e = normalizujEan(ean); const r = e && qEan.get(e); return r ? naProdukt(r) : null; },
    get(id) { const r = qId.get(String(id)); return r ? naProdukt(r) : null; },
    count: () => qCount.get().n,
    close: () => db.close(),
  };
}
