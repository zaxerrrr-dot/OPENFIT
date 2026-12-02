// Źródło „zbudowane”: plik SQLite we wspólnym schemacie (schema.js), otwierany TYLKO DO ODCZYTU.
import { DatabaseSync } from 'node:sqlite';
import { ftsQuery, normalizeEan } from './normalize.js';
import { rowToProduct } from './schema.js';

export function openCommonFile(file, src) {
  const db = new DatabaseSync(file, { readOnly: true });
  db.exec('PRAGMA query_only = 1; PRAGMA cache_size = -16000;');
  const qSearch = db.prepare(`SELECT p.*, bm25(products_fts) AS score FROM products_fts JOIN products p ON p.rowid = products_fts.rowid
    WHERE products_fts MATCH ? ORDER BY score LIMIT ?`);
  const qEan = db.prepare('SELECT * FROM products WHERE ean = ? LIMIT 1');
  const qId = db.prepare('SELECT * FROM products WHERE id = ?');
  const qCount = db.prepare('SELECT COUNT(*) n FROM products');
  return {
    search(q, { limit = 20 } = {}) {
      const m = ftsQuery(q);
      if (!m) return [];
      return qSearch.all(m, limit).map(r => ({ ...rowToProduct(src, r), _score: -r.score }));
    },
    byBarcode(ean) { const e = normalizeEan(ean); const r = e && qEan.get(e); return r ? rowToProduct(src, r) : null; },
    get(id) { const r = qId.get(String(id)); return r ? rowToProduct(src, r) : null; },
    count: () => qCount.get().n,
    close: () => db.close()
  };
}
