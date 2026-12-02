#!/usr/bin/env node
// Pomiar wyszukiwarki na zbudowanych plikach (plan 9.2 B, 10.5): 40 polskich zapytań (sensowny 1. wynik),
// p50/p95 wyszukiwania i kodu kreskowego, zimny start, RSS. Bez sieci (OFF API wyłączone).
//   node tools/import/pomiar.mjs [--zrodla /var/lib/openfit/zrodla] [--powtorzen 5] [--pokaz 3]
// Wypisuje tylko liczby i nazwy produktów z darmowych baz – nic z dziennika.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openFtsFile } from '../../api/sources/fts-zrodlo.js';
import { Wyszukiwarka, wczytajKonfiguracje } from '../../api/sources/szukaj.js';
import { normalizeName } from '../../api/sources/normalize.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const DIR = arg('zrodla', process.env.HF_ZRODLA || '/var/lib/openfit/zrodla');
const POWT = Number(arg('powtorzen', 5));
const POKAZ = Number(arg('pokaz', 3));

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const ms = (t0) => Number(process.hrtime.bigint() - t0) / 1e6;

const konf = wczytajKonfiguracje();
const t0 = process.hrtime.bigint();
const zrodla = [];
for (const id of fs.readdirSync(DIR).sort()) {
  const mf = path.join(DIR, id, 'manifest.json');
  if (!fs.existsSync(mf)) continue;
  const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  if (m.rodzaj !== 'zbudowane') continue;
  const z = openFtsFile(path.join(DIR, id, m.plik), id, { kandydaci: konf.ranking?.kandydaciNaZrodlo ?? 300 });
  zrodla.push({ id, nazwa: m.nazwa, priorytet: konf[id] ?? m.priorytet ?? 0, ...z, rozmiar: fs.statSync(path.join(DIR, id, m.plik)).size });
}
const w = new Wyszukiwarka({ zrodla, konf });
const tOtwarcie = ms(t0);
const t1 = process.hrtime.bigint();
await w.search('mleko');
const tPierwsze = ms(t1);

console.log(`Źródła: ${zrodla.map((z) => `${z.id} (${z.count()} rek., ${(z.rozmiar / 1e6).toFixed(0)} MB)`).join(', ')}`);
console.log(`Zimny start: otwarcie ${tOtwarcie.toFixed(1)} ms, pierwsze zapytanie ${tPierwsze.toFixed(1)} ms`);

const linie = fs.readFileSync(path.join(HERE, 'zapytania-pl.txt'), 'utf8').split('\n')
  .filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.split(' | ').map((s) => s.trim()));
const czasy = [];
let ok = 0;
const zle = [];
for (const [q, wzor] of linie) {
  let wynik;
  for (let i = 0; i < POWT; i++) {
    const t = process.hrtime.bigint();
    wynik = await w.search(q, { limit: 20 });
    czasy.push(ms(t));
  }
  const pierwszy = wynik[0];
  const trafny = pierwszy && new RegExp(wzor).test(normalizeName(pierwszy.nazwa));
  if (trafny) ok++; else zle.push(q);
  const pokaz = wynik.slice(0, POKAZ).map((p) => `${p.nazwa}${p.marka ? ` [${p.marka}]` : ''} (${p.src}, ${p.na100.kcal} kcal)`).join(' · ');
  console.log(`${trafny ? 'OK ' : 'ŹLE'} ${q.padEnd(22)} → ${pokaz}`);
}
console.log(`\nSensowny pierwszy wynik: ${ok}/${linie.length}${zle.length ? ` (źle: ${zle.join(', ')})` : ''}`);
console.log(`Wyszukiwanie (${czasy.length} zapytań, ciepłe): p50 ${pct(czasy, 50).toFixed(1)} ms, p95 ${pct(czasy, 95).toFixed(1)} ms, max ${Math.max(...czasy).toFixed(1)} ms`);

// prefiksy jak przy pisaniu („podpowiedzi”)
const pref = [];
for (const [q] of linie) for (let n = 2; n <= q.length; n++) { const t = process.hrtime.bigint(); await w.search(q.slice(0, n)); pref.push(ms(t)); }
console.log(`Podpowiedzi w trakcie pisania (${pref.length} prefiksów): p50 ${pct(pref, 50).toFixed(1)} ms, p95 ${pct(pref, 95).toFixed(1)} ms, max ${Math.max(...pref).toFixed(1)} ms`);

// kody kreskowe: losowe istniejące + nieistniejące
const off = zrodla.find((z) => z.id === 'off');
if (off) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(DIR, 'off', 'off.sqlite'), { readOnly: true });
  const max = db.prepare('SELECT max(rowid) n FROM products').get().n;
  const kody = [];
  for (let i = 0; i < 300; i++) { const r = db.prepare('SELECT ean FROM products WHERE rowid >= ? AND ean IS NOT NULL LIMIT 1').get(1 + Math.floor(Math.random() * max)); if (r) kody.push(r.ean); }
  db.close();
  const tk = [];
  let znal = 0;
  for (const k of kody) { const t = process.hrtime.bigint(); const p = await w.byBarcode(k); tk.push(ms(t)); if (p) znal++; }
  for (let i = 0; i < 100; i++) { const t = process.hrtime.bigint(); await w.byBarcode(String(2990000000000 + i)); tk.push(ms(t)); }
  console.log(`Kod kreskowy (${tk.length}: ${kody.length} istniejących, znaleziono ${znal}; 100 nieistniejących): p50 ${pct(tk, 50).toFixed(2)} ms, p95 ${pct(tk, 95).toFixed(2)} ms, max ${Math.max(...tk).toFixed(2)} ms`);
}
const mu = process.memoryUsage();
console.log(`Pamięć procesu: RSS ${(mu.rss / 1e6).toFixed(0)} MB (sterta JS ${(mu.heapUsed / 1e6).toFixed(0)} MB)`);
for (const z of zrodla) z.close();
