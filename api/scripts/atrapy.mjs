#!/usr/bin/env node
// Tworzy DWIE ATRAPY źródeł z ZMYŚLONYMI produktami (plan 9.2 A, 5.2): „zbudowaną” (wspólny schemat) i „adapter”
// (obcy plik czytany adapterem api/sources/adapters/atrapa.js). Użycie: node scripts/atrapy.mjs <katalog-zrodel>
// Pliki powstają poza repo (domyślnie /var/lib/openfit/zrodla lub katalog tymczasowy testu).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { createCommonSchema, productWriter, finishIndex } from '../sources/schema.js';

// Znacznik składany z części, żeby jego literał nie trafiał do obrazu (test 10.6 szuka go w obrazach dockera).
export const MARKER = ['QX', 'ATR', 'APA'].join('');

// [nazwa, marka, ean|null, kcal, b, t, w, błonnik, porcja_g, porcja_nazwa]
const ZBUDOWANA = [
  ['Jogurt naturalny 2%', 'Mleczarnia Przykładowa', '5900000000015', 61, 4.3, 2, 6.2, 0, 180, 'kubek'],
  ['Ser żółty gouda', 'Serowar Testowy', '5900000000022', 356, 25, 28, 0.1, 0, 20, 'plaster'],
  ['Pierś z kurczaka surowa', null, null, 98, 21.5, 1.3, 0, 0, null, null],
  ['Bułka pszenna', 'Piekarnia Atrapa', '5900000000039', 270, 8.6, 2.2, 54, 2.5, 50, 'sztuka'],
  ['Żurek w proszku', 'Zupy Fikcyjne', '5900000000046', 362, 9, 6, 66, 3, 15, 'porcja'],
  ['Masło 82%', 'Mleczarnia Przykładowa', '5900000000053', 740, 0.7, 82, 0.7, 0, 5, 'łyżeczka'],
  ['Chleb żytni razowy', 'Piekarnia Atrapa', '5900000000060', 220, 6, 1.5, 44, 8, 35, 'kromka'],
  ['Jajko kurze całe', null, null, 140, 12.5, 9.7, 0.6, 0, 50, 'sztuka'],
  ['Płatki owsiane górskie', 'Młyn Testowy', '5900000000077', 370, 13, 7, 58, 10, 40, 'porcja'],
  ['Banan', null, null, 97, 1, 0.3, 21.8, 1.7, 120, 'sztuka'],
  ['Twaróg półtłusty', 'Mleczarnia Przykładowa', '5900000000084', 133, 18.7, 4.7, 3.7, 0, 50, 'porcja'],
  ['Ryż biały gotowany', null, null, 130, 2.7, 0.3, 28, 0.4, 150, 'porcja'],
  ['Łosoś atlantycki surowy', null, null, 201, 20, 13.6, 0, 0, null, null],
  ['Ziemniaki gotowane', null, null, 77, 1.9, 0.1, 17, 1.8, 100, 'porcja'],
  ['Mleko 3,2%', 'Mleczarnia Przykładowa', '5900000000091', 60, 3.2, 3.2, 4.7, 0, 250, 'szklanka'],
  ['Oliwa z oliwek', 'Tłocznia Zmyślona', '5900000000107', 884, 0, 100, 0, 0, 10, 'łyżka'],
  ['Pomidor', null, null, 18, 0.9, 0.2, 3.9, 1.2, 120, 'sztuka'],
  ['Kefir naturalny', 'Mleczarnia Przykładowa', '5900000000114', 50, 3.4, 2, 4.7, 0, 400, 'butelka'],
  ['Makaron pszenny suchy', 'Młyn Testowy', '5900000000121', 352, 12, 1.5, 71, 3, 80, 'porcja'],
  ['Jabłko', null, null, 52, 0.3, 0.2, 13.8, 2.4, 180, 'sztuka'],
  ['Szynka gotowana', 'Wędliny Atrapa', '012345678905', 107, 18, 3.5, 1, 0, 15, 'plaster'],
  ['Serek wiejski', 'Mleczarnia Przykładowa', '5900000000138', 98, 11, 5, 2, 0, 200, 'opakowanie'],
  ['Ogórek kiszony', null, null, 12, 0.6, 0.2, 2, 1, 60, 'sztuka'],
  ['Kasza gryczana gotowana', null, null, 92, 3.4, 0.6, 20, 2.7, 150, 'porcja'],
  ['Czekolada gorzka 70%', 'Słodycze Testowe', '5900000000145', 580, 8, 42, 34, 11, 10, 'kostka']
];
// Atrapa adaptera: nazwy ze znacznikiem, energia w kJ (adapter przelicza), część kodów pokrywa się z zbudowaną.
const OBCA = [
  [1, 'Jogurt grecki', 'Fikcja Nabiał', '5900000000152', 556, 9, 10, 3.6, 2, 150, 'kubek'],
  [2, 'Ser żółty gouda plastry', 'Fikcja Nabiał', '5900000000022', 1490, 25, 28, 0.1, 0, 20, 'plaster'],
  [3, 'Bułka grahamka', 'Fikcja Piekarnia', '5900000000169', 1046, 9, 3, 47, 6, 60, 'sztuka'],
  [4, 'Żurek śląski gotowy', 'Fikcja Zupy', '5900000000176', 167, 1.5, 2, 4, 0.5, 300, 'talerz'],
  [5, 'Kurczak pierś grillowana', 'Fikcja Mięso', '5900000000183', 548, 27, 3, 0, 0, 100, 'porcja'],
  [6, 'Łódzki serek kanapkowy', 'Fikcja Nabiał', '5900000000190', 1004, 7, 22, 3, 0, 30, 'porcja'],
  [7, 'Pierogi ruskie mrożone', 'Fikcja Garmaż', '5900000000206', 795, 6, 4, 34, 2, 250, 'porcja'],
  [8, 'Kabanosy wieprzowe', 'Fikcja Mięso', '5900000000213', 2092, 24, 43, 1, 0, 30, 'sztuka'],
  [9, 'Baton proteinowy kakao', 'Fikcja Sport', '5900000000220', 1506, 33, 13, 33, 6, 55, 'baton'],
  [10, 'Woda mineralna', 'Fikcja Źródło', '5900000000237', 0, 0, 0, 0, 0, 500, 'butelka'],
  [11, 'Barszcz czerwony', 'Fikcja Zupy', '5900000000244', 84, 0.5, 0, 4.5, 0.4, 250, 'kubek'],
  [12, 'Granola orzechowa', 'Fikcja Śniadania', '5900000000251', 1925, 10, 20, 58, 7, 50, 'porcja']
];

export function makeAtrapy(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const now = new Date().toISOString();
  // 1) zbudowana
  const zd = path.join(dir, 'atrapa-zbudowana');
  fs.mkdirSync(zd, { recursive: true, mode: 0o700 });
  const zf = path.join(zd, 'produkty.sqlite');
  fs.rmSync(zf, { force: true });
  const z = new DatabaseSync(zf);
  createCommonSchema(z);
  const w = productWriter(z);
  z.exec('BEGIN');
  ZBUDOWANA.forEach(([nazwa, marka, ean, kcal, b, t, wg, bl, pg, pn], i) => w({
    id: 'z' + String(i + 1).padStart(4, '0'), nazwa, marka, ean, jednostka: /mleko|kefir|oliwa/i.test(nazwa) ? 'ml' : 'g',
    na100: { kcal, bialko: b, tluszcz: t, wegle: wg, blonnik: bl, cukry: null, nasycone: null, sol: null },
    porcje: pg ? [{ nazwa: pn, g: pg }] : [], popularnosc: ZBUDOWANA.length - i
  }));
  z.exec('COMMIT'); finishIndex(z); z.close();
  fs.chmodSync(zf, 0o600);
  fs.writeFileSync(path.join(zd, 'manifest.json'), JSON.stringify({
    id: 'atrapa-zbudowana', nazwa: 'Atrapa (zbudowana)', rodzaj: 'zbudowane', plik: 'produkty.sqlite', wersja: 'atrapa-1',
    zbudowano: now, priorytet: 100, licencja: { nazwa: 'Dane zmyślone (testowe)', url: null, atrybucja: null, uwagi: 'atrapa do testów' }
  }, null, 2), { mode: 0o600 });
  // 2) adapter – obcy plik
  const ad = path.join(dir, 'atrapa-adapter');
  fs.mkdirSync(ad, { recursive: true, mode: 0o700 });
  const af = path.join(ad, 'obca-baza.sqlite');
  fs.rmSync(af, { force: true });
  fs.rmSync(path.join(ad, 'indeks.sqlite'), { force: true });
  const a = new DatabaseSync(af);
  a.exec(`CREATE TABLE zywnosc (ident INTEGER PRIMARY KEY, nazwa_prod TEXT, producent TEXT, kod TEXT, energia_kj REAL,
    bialka REAL, tluszcze REAL, weglowodany REAL, blonnik_g REAL, porcja_g REAL, porcja_nazwa TEXT)`);
  const ins = a.prepare('INSERT INTO zywnosc VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  for (const [id, n, p, k, kj, b, t, wg, bl, pg, pn] of OBCA) ins.run(id, `${n} ${MARKER}${String(id).padStart(2, '0')}`, p, k, kj, b, t, wg, bl, pg, pn);
  a.close();
  fs.chmodSync(af, 0o400); // obcy plik: tylko do odczytu
  fs.writeFileSync(path.join(ad, 'manifest.json'), JSON.stringify({
    id: 'atrapa-adapter', nazwa: 'Atrapa (adapter)', rodzaj: 'adapter', adapter: 'atrapa', plik: 'obca-baza.sqlite', wersja: 'atrapa-1',
    zbudowano: now, priorytet: 150, licencja: { nazwa: 'Dane zmyślone (testowe)', url: null, atrybucja: null, uwagi: `nazwy ze znacznikiem ${MARKER} – do testów wycieku` }
  }, null, 2), { mode: 0o600 });
  return { zbudowana: ZBUDOWANA.length, adapter: OBCA.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] || process.env.FIT_SOURCES_DIR || '/data/zrodla';
  console.log(JSON.stringify({ katalog: dir, ...makeAtrapy(dir) }));
}
