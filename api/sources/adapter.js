// Źródło „adapter” (plan 3.5): czyta CUDZY plik SQLite w miejscu, tylko do odczytu, mapuje pola modułem
// z api/sources/adapters/<adapter>.js i buduje WŁASNY indeks (wspólny schemat + FTS5) w osobnym pliku obok
// manifestu – oryginał nigdy nie jest zmieniany. Nowa wersja pliku (rozmiar/mtime) → przebudowa indeksu.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { createCommonSchema, productWriter, finishIndex } from './schema.js';
import { openCommonFile } from './built.js';

export const INDEX_FILE = 'indeks.sqlite';

const signature = file => { const s = fs.statSync(file); return `${s.size}:${Math.floor(s.mtimeMs)}`; };

export async function openAdapter(manifest, dir, adapterModule) {
  // Hak: adapter z indeksem budowanym poza procesem API sam go otwiera.
  if (typeof adapterModule.openIndex === 'function') return adapterModule.openIndex(manifest, dir);
  const foreign = path.resolve(dir, manifest.plik);
  const index = path.join(dir, manifest.indeks || INDEX_FILE);
  const sig = signature(foreign);
  let current = null;
  if (fs.existsSync(index)) {
    try { const d = new DatabaseSync(index, { readOnly: true }); current = d.prepare("SELECT value FROM meta WHERE key = 'signature'").get()?.value; d.close(); }
    catch { current = null; }
  }
  if (current !== sig) buildIndex(foreign, index, sig, adapterModule);
  return openCommonFile(index, manifest.id);
}

export function buildIndex(foreign, index, sig, adapterModule) {
  const src = new DatabaseSync(foreign, { readOnly: true });
  const tmp = index + '.tmp-' + process.pid;
  fs.rmSync(tmp, { force: true });
  const out = new DatabaseSync(tmp);
  try {
    out.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF;');
    createCommonSchema(out);
    const write = productWriter(out);
    out.exec('BEGIN');
    let n = 0;
    for (const row of adapterModule.rows(src)) {
      const p = adapterModule.map(row);
      if (p) { write(p); n++; }
    }
    out.prepare('INSERT INTO meta (key, value) VALUES (?, ?), (?, ?), (?, ?)').run('signature', sig, 'built', new Date().toISOString(), 'count', String(n));
    out.exec('COMMIT');
    finishIndex(out);
  } finally { out.close(); src.close(); }
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, index);   // podmiana atomowa
}
