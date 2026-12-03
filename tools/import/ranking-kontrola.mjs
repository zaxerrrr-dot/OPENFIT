#!/usr/bin/env node
// Zapytania kontrolne rankingu „najpierw polskie” (grupy wyników, docs/ZRODLA-DANYCH.md – „Ranking: grupy”).
// Ta sama ścieżka co serwer: rejestr A + wyszukiwarka B. Wypisuje dla każdego zapytania, ile z top 10 to grupa 2
// (źródła krajowe + polskie OFF) i ciąg grup top 10 (np. 2222222233). Nazwy produktów – WYŁĄCZNIE z OFF i tylko z --nazwy-off
// (dane własnych źródeł nie trafiają do logów ani raportów).
//   node tools/import/ranking-kontrola.mjs [--zrodla /var/lib/openfit/zrodla] [--nazwy-off] [--bez-adapterow] [--json]
//        [--jezyk pl|en] [--zapytania banan,jablko,…]
// --jezyk: język użytkownika (jak Accept-Language interfejsu; domyślnie pl). Liczona „grupa 2” to zawsze produkty
// polskie (niezależnie od języka); źródło z kolumną `rynek` (wielorynkowe) – polskie tylko z rynkiem pl.
// Grupa jest liczona tu niezależnie od wyszukiwarki (kolumna `pl` pliku OFF + prefiks EAN 590), żeby ten sam skrypt
// dawał porównywalne liczby „przed” (stary ranking) i „po”.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createRegistry } from '../../api/sources/registry.js';
import { utworzWyszukiwarke } from '../../api/sources/szukaj.js';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const DIR = arg('zrodla', '/var/lib/openfit/zrodla');
const NAZWY_OFF = process.argv.includes('--nazwy-off');
// --bez-adapterow: konto obce przy KRAJOWE_VISIBILITY=owner – pokazuje działanie grup na samych bazach darmowych
const BEZ_ADAPTEROW = process.argv.includes('--bez-adapterow');
if (BEZ_ADAPTEROW) process.env.KRAJOWE_VISIBILITY = 'owner';
const WLASCICIEL = BEZ_ADAPTEROW ? { id: 'kontrola', owner: false, admin: false } : { id: 'kontrola', owner: true, admin: true };
const JEZYK = arg('jezyk', 'pl');
export const ZAPYTANIA_DOMYSLNE = ['mleko', 'jogurt naturalny', 'chleb', 'ser gouda', 'kurczak', 'pierogi', 'cola', 'baton',
  'maslo', 'szynka', 'twarog', 'kefir', 'parowki', 'sok pomaranczowy', 'platki owsiane', 'czekolada',
  'nutella', 'snickers', 'ketchup', 'pizza', 'tortilla', 'hummus', 'muesli', 'chipsy', 'piwo', 'protein bar',
  // podpowiedzi przy pisaniu (prefiksy)
  'kombucha', 'tempeh', 'edamame', 'halloumi', 'skyr', 'kimchi',
  'ml', 'mle', 'jog', 'jogurt n', 'chl', 'ser g', 'kur', 'pier', 'co', 'bat'];
const ZAPYTANIA = arg('zapytania', null)?.split(',').map((s) => s.trim()).filter(Boolean) || ZAPYTANIA_DOMYSLNE;

const registry = createRegistry({ dir: DIR, log: () => {} });
await registry.refresh(true);
const w = utworzWyszukiwarke({ registry, sourcesDir: DIR });
const offPlik = path.join(DIR, 'off', 'off.sqlite');
const off = fs.existsSync(offPlik) ? new DatabaseSync(offPlik, { readOnly: true }) : null;
const stPl = off?.prepare('SELECT pl FROM products WHERE id = ?');
// źródła z kolumną `rynek` (kraj/język katalogu produktu) – czytane z ich plików, tylko do odczytu
const stRynek = new Map();
for (const id of fs.existsSync(DIR) ? fs.readdirSync(DIR) : []) {
  try {
    const man = JSON.parse(fs.readFileSync(path.join(DIR, id, 'manifest.json'), 'utf8'));
    const plik = path.join(DIR, id, man.indeks || man.plik || '');
    if (!man.plik || !fs.existsSync(plik)) continue;
    const db = new DatabaseSync(plik, { readOnly: true });
    if (db.prepare('PRAGMA table_info(products)').all().some((c) => c.name === 'rynek')) stRynek.set(man.id || id, db.prepare('SELECT rynek FROM products WHERE id = ?'));
    else db.close();
  } catch { /* brak manifestu / inny format */ }
}

function grupa(p) {
  if (p.src === 'wlasne') return 1;
  if (stRynek.has(p.src)) return (stRynek.get(p.src).get(String(p.id))?.rynek || 'pl') === 'pl' ? 2 : 3;
  if (p.src === 'krajowe') return 2;
  if (p.src === 'off' || p.src === 'off-cache') {
    if (p.ean && String(p.ean).startsWith('590')) return 2;
    return stPl?.get(String(p.id))?.pl === 1 ? 2 : 3;
  }
  if (p.src === 'usda' || p.src === 'ciqual') return 4;
  return 3;
}

const wynik = [];
let suma = 0, suma20 = 0, n20 = 0;
for (const q of ZAPYTANIA) {
  const lista20 = await w.search(q, { limit: 20, viewer: WLASCICIEL, jezyk: JEZYK });
  const lista = lista20.slice(0, 10);
  const grupy = lista.map(grupa);
  const g2 = grupy.filter((g) => g === 2).length;
  const g2_20 = lista20.map(grupa).filter((g) => g === 2).length;
  suma += g2; suma20 += g2_20; n20 += lista20.length;
  const zrodla = lista.map((p) => ({ krajowe: 'K', off: 'O', usda: 'U', ciqual: 'C', wlasne: 'W' }[p.src] || '?')).join('');
  const r = { q, g2, g2_20, n20: lista20.length, grupy: grupy.join(''), zrodla };
  r.pierwszy = lista[0] ? { src: lista[0].src, grupa: grupy[0], ...(lista[0].src === 'off' ? { nazwa: lista[0].nazwa } : {}) } : null;
  if (NAZWY_OFF) r.off = lista.map((p, i) => (p.src === 'off' ? `${i + 1}. ${p.nazwa}${p.marka ? ` (${p.marka})` : ''} [g${grupy[i]}]` : null)).filter(Boolean);
  wynik.push(r);
}
if (process.argv.includes('--json')) console.log(JSON.stringify({ wynik, suma, max: ZAPYTANIA.length * 10, suma20, n20 }, null, 1));
else {
  for (const r of wynik) {
    console.log(`${r.q.padEnd(18)} grupa 2: ${String(r.g2).padStart(2)}/10 (top 20: ${String(r.g2_20).padStart(2)}/${r.n20})   grupy ${r.grupy.padEnd(10)}  źródła ${r.zrodla}`);
    for (const n of r.off || []) console.log(`    ${n}`);
  }
  console.log(`Razem grupa 2 w top 10: ${suma}/${ZAPYTANIA.length * 10}; w top 20: ${suma20}/${n20}`);
}
off?.close();
w.close();
