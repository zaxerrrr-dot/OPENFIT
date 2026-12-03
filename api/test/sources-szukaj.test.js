// Testy wyszukiwarki B: normalizacja, tokeny, ranking, deduplikacja, kod kreskowy, pamięć podręczna OFF.
// Dane wyłącznie syntetyczne (pliki tymczasowe w os.tmpdir(), kasowane po teście). Bez sieci.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openFtsFile } from '../sources/fts-zrodlo.js';
import { Wyszukiwarka, trafnosc, wczytajKonfiguracje, grupaProduktu, rynekProduktu } from '../sources/szukaj.js';
import { normalizujEan, tokenyZapytania, zapytanieFts, eanPoprawny } from '../sources/normalizuj.js';
import { OffCache, mapujProduktOff } from '../sources/off-cache.js';
import { sprawdz } from '../sources/filtry.js';
import { normalizeName } from '../sources/normalize.js';

const KAT = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-b-test-'));
test.after(() => fs.rmSync(KAT, { recursive: true, force: true }));

/** Plik źródła w schemacie potoku importu (tools/import/wspolne.py), wiersze w kolejności popularności. */
function zrodlo(id, wiersze) {
  const plik = path.join(KAT, `${id}.sqlite`);
  const db = new DatabaseSync(plik);
  db.exec(`CREATE TABLE products (rowid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, nazwa TEXT NOT NULL, marka TEXT, ean TEXT,
      jednostka TEXT NOT NULL DEFAULT 'g', kcal REAL, bialko REAL, tluszcz REAL, wegle REAL, blonnik REAL, cukry REAL, nasycone REAL, sol REAL,
      porcje TEXT, kompletnosc REAL NOT NULL DEFAULT 0, popularnosc REAL NOT NULL DEFAULT 0, name_norm TEXT NOT NULL, brand_norm TEXT,
      pl INTEGER NOT NULL DEFAULT 0, nazwa_oryg TEXT, ilosc TEXT, kategoria TEXT, alkohol REAL, rynek TEXT);
    CREATE INDEX products_ean ON products (ean) WHERE ean IS NOT NULL;
    CREATE VIRTUAL TABLE products_fts USING fts5(name_norm, brand_norm, content='products', content_rowid='rowid',
      tokenize='unicode61 remove_diacritics 2', prefix='2 3');`);
  const ins = db.prepare(`INSERT INTO products (id, nazwa, marka, ean, kcal, bialko, tluszcz, wegle, porcje, kompletnosc, popularnosc, name_norm, brand_norm, pl, rynek)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const w of wiersze) {
    ins.run(w.id, w.nazwa, w.marka ?? null, w.ean ?? null, w.kcal, w.b ?? 1, w.t ?? 1, w.w ?? 1, '[]', w.k ?? 0.8, w.pop ?? 0,
      normalizeName(w.nazwa), w.marka ? normalizeName(w.marka) : null, w.pl ?? 0, w.rynek ?? null);
  }
  db.exec("INSERT INTO products_fts(products_fts) VALUES('rebuild')");
  db.close();
  return plik;
}

const konf = wczytajKonfiguracje();

const off = openFtsFile(zrodlo('off', [
  { id: '5900000000017', ean: '5900000000017', nazwa: 'Jogurt naturalny', marka: 'Mleczarnia A', kcal: 61, pl: 1, pop: 50 },
  { id: '5900000000024', ean: '5900000000024', nazwa: 'Żurek śląski', marka: 'Firma B', kcal: 35, pl: 1, pop: 10 },
  { id: '0012345678905', ean: '0012345678905', nazwa: 'Jogurt naturalny', marka: 'Mleczarnia A', kcal: 62, pl: 0, pop: 0 },
  { id: '5900000000031', ean: '5900000000031', nazwa: 'Napój jogurtowy truskawkowy z kawałkami owoców', kcal: 80, pl: 1, pop: 5 },
]), 'off');
const ciqual = openFtsFile(zrodlo('ciqual', [
  { id: '19024', nazwa: 'Jogurt naturalny, pełnotłusty', kcal: 67, pl: 1 },
  { id: '36005', nazwa: 'Kurczak, pierś, bez skóry, surowa', kcal: 110, pl: 1 },
]), 'ciqual');
const usda = openFtsFile(zrodlo('usda', [
  { id: '171477', nazwa: 'Kurczak, pierś, mięso bez skóry, gotowane', kcal: 165, pl: 1 },
  { id: '170000', nazwa: 'Jogurt naturalny', marka: 'Mleczarnia A', kcal: 61.5, pl: 1 },
]), 'usda');
const zrodla = [
  { id: 'off', priorytet: konf.off, ...off }, { id: 'ciqual', priorytet: konf.ciqual, ...ciqual }, { id: 'usda', priorytet: konf.usda, ...usda },
];

test('normalizacja: ł→l, ogonki, EAN', () => {
  assert.equal(normalizeName('Żurek ŁÓDZKI, 500 g'), 'zurek lodzki 500 g');
  assert.equal(normalizujEan('012345678905'), '0012345678905'); // UPC-A → EAN-13
  assert.equal(normalizujEan('00012345678905'), '0012345678905'); // GTIN-14 → EAN-13
  assert.equal(normalizujEan('123'), null);
  assert.ok(eanPoprawny('5900000000015'));
  assert.ok(!eanPoprawny('5900000000017'));
});

test('tokeny: lekki stemmer i bezpieczne wyrażenie FTS', () => {
  const t = tokenyZapytania('Pomidory "x" OR jajka');
  assert.deepEqual(t.map((x) => x.rdzen), ['pomidor', 'x', 'or', 'jajk']);
  assert.equal(zapytanieFts(t), '"pomidor"* "or"* "jajk"*');
  assert.equal(zapytanieFts(tokenyZapytania('***')), null);
});

test('trafność: dokładne słowo na początku > długa nazwa ze słowem w środku', () => {
  const tk = tokenyZapytania('jogurt naturalny');
  assert.ok(trafnosc(tk, 'jogurt naturalny') > trafnosc(tk, 'napoj jogurtowy naturalny z kawalkami owocow'));
});

test('wyszukiwanie: polska nazwa bez ogonków, ranking, deduplikacja po EAN i nazwie', async () => {
  const w = new Wyszukiwarka({ zrodla, konf });
  const zur = await w.search('zurek');
  assert.equal(zur[0].nazwa, 'Żurek śląski');
  const jog = await w.search('jogurt naturalny', { limit: 10 });
  assert.equal(jog[0].src, 'off');
  assert.equal(jog[0].id, '5900000000017');
  // ten sam produkt w USDA (nazwa+marka, kcal ±5%) i drugi rekord OFF (nazwa+marka) zwinięte do inneZrodla
  const inne = (jog[0].inneZrodla || []).map((x) => `${x.src}:${x.id}`).sort();
  assert.deepEqual(inne, ['off:0012345678905', 'usda:170000']);
  for (const p of jog) for (const k of Object.keys(p)) assert.ok(!k.startsWith('_'), `pole wewnętrzne ${k} w odpowiedzi`);
  const kur = await w.search('kurczak pierś');
  assert.equal(kur.length, 2);
  assert.match(kur[0].nazwa, /^Kurczak, pierś/);
});

test('kod kreskowy: lokalnie (UPC-A → EAN-13), nieznany bez sieci → null', async () => {
  const w = new Wyszukiwarka({ zrodla, konf });
  assert.equal((await w.byBarcode('012345678905')).id, '0012345678905');
  assert.equal(await w.byBarcode('5901234123457'), null);
});

test('pamięć podręczna OFF: jedno zapytanie (sam kod, ogólny nagłówek), potem z pamięci; 404 → negatywny wpis', async () => {
  const wywolania = [];
  const fakeFetch = async (url, opt) => {
    wywolania.push({ url, ua: opt.headers['User-Agent'], naglowki: Object.keys(opt.headers) });
    if (url.includes('/5901234123457.json')) {
      return { ok: true, status: 200, json: async () => ({ status: 1, product: { product_name: 'Baton testowy', brands: 'X', countries_tags: ['en:poland'], nutriments: { 'energy-kcal_100g': 500, proteins_100g: 5, fat_100g: 25, carbohydrates_100g: 63 } } }) };
    }
    return { ok: false, status: 404, json: async () => ({ status: 0 }) };
  };
  const cache = new OffCache({ plik: ':memory:', konf: konf.offApi, fetch: fakeFetch });
  const w = new Wyszukiwarka({ zrodla, konf, offCache: cache });
  const [a, b] = await Promise.all([w.byBarcode('5901234123457'), w.byBarcode('5901234123457')]);
  assert.equal(a.nazwa, 'Baton testowy');
  assert.equal(a.src, 'off-cache');
  assert.equal(b.nazwa, 'Baton testowy');
  assert.equal((await w.byBarcode('5901234123457')).na100.kcal, 500);
  assert.equal(wywolania.length, 1, 'równoległe i kolejne skany = jedno zapytanie');
  assert.match(wywolania[0].url, /^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/5901234123457\.json\?fields=/);
  assert.equal(wywolania[0].ua, 'Mozilla/5.0 (compatible; food-diary/1.0; non-commercial)');
  assert.ok(!/habcore|fit\b/i.test(wywolania[0].ua), 'User-Agent bez nazwy projektu');
  assert.deepEqual(wywolania[0].naglowki.sort(), ['Accept', 'User-Agent']);
  assert.equal(await w.byBarcode('5909999999993'), null);
  assert.equal(await w.byBarcode('5909999999993'), null);
  assert.equal(wywolania.length, 2, '404 zapamiętane – bez ponownego pytania');
  assert.equal((await w.get('off-cache', '5901234123457')).nazwa, 'Baton testowy');
  cache.close();
});

test('filtry jakości (bliźniak Pythona)', () => {
  assert.equal(sprawdz({ name: 'x', kcal: 100, protein: 5, fat: 5, carbs: 10 }), null);
  assert.equal(sprawdz({ name: 'x', kcal: 950, protein: 0, fat: 100, carbs: 0 }), 'kcal_ponad_900');
  assert.equal(sprawdz({ name: 'x', kcal: 902, protein: 0, fat: 100, carbs: 0 }), null); // smalec
  assert.equal(sprawdz({ name: 'x', kcal: 400, protein: 1, fat: 1, carbs: 10 }), 'energia_niezgodna');
  assert.equal(sprawdz({ name: 'piwo', kcal: 43, protein: 0.5, fat: 0, carbs: 3.6, alcohol: 4 }), null);
  assert.equal(sprawdz({ name: 'x', kcal: 100, protein: 20, fat: 2, carbs: -0.4 }), null); // −0,4 → 0
  assert.equal(sprawdz({ name: '', kcal: 1, protein: 0, fat: 0, carbs: 0 }), 'brak_nazwy');
  assert.equal(mapujProduktOff('1', { product_name: 'x', nutriments: { 'energy-kcal_100g': 10 } }).odrzut, 'brak_makro');
});

// ---------------------------------------------------------------- grupy rankingu „najpierw polskie”
// Kolejność: 1 własne, 2 własne źródło krajowe + polskie OFF (pl=1 albo EAN 590), 3 pozostałe OFF, 4 generyczne USDA/CIQUAL.
test('grupy: przypisanie źródeł (pl w USDA/CIQUAL = polska nazwa, nie grupa 2)', () => {
  assert.equal(grupaProduktu({ src: 'wlasne' }), 1);
  assert.equal(grupaProduktu({ src: 'krajowe', ean: '4000000000000' }), 2);
  assert.equal(grupaProduktu({ src: 'off', _pl: true, ean: '4000000000000' }), 2);
  assert.equal(grupaProduktu({ src: 'off', ean: '5901234123457' }), 2); // GS1 Polska bez flagi kraju
  assert.equal(grupaProduktu({ src: 'off-cache', ean: '5901234123457' }), 2);
  assert.equal(grupaProduktu({ src: 'off', ean: '4001234123457' }), 3);
  assert.equal(grupaProduktu({ src: 'off', ean: null }), 3);
  assert.equal(grupaProduktu({ src: 'usda', _pl: true }), 4);
  assert.equal(grupaProduktu({ src: 'ciqual', _pl: true }), 4);
  assert.equal(grupaProduktu({ src: 'nieznane' }), 3);
  assert.equal(grupaProduktu({ src: 'off', ean: '5901234123457' }, { prefiksyEanPL: [] }), 3); // konfigurowalne
});

const offG = openFtsFile(zrodlo('off-grupy', [
  // popularne, dokładne nazwy spoza Polski (grupa 3)
  { id: '4000000000011', ean: '4000000000011', nazwa: 'Ketchup', marka: 'Obca', kcal: 100, pop: 5000, k: 1 },
  { id: '4000000000028', ean: '4000000000028', nazwa: 'Ketchup łagodny', marka: 'Obca', kcal: 101, pop: 4000, k: 1 },
  // polskie: EAN 590 bez flagi (grupa 2), z flagą kraju/sklepu (grupa 2), słabe dopasowanie (tylko marka, grupa 2)
  { id: '5900000000048', ean: '5900000000048', nazwa: 'Ketchup pikantny', marka: 'Polska A', kcal: 102, pop: 0, k: 0.6 },
  { id: '4000000000035', ean: '4000000000035', nazwa: 'Sos ketchup łagodny', marka: 'B', kcal: 90, pl: 1, pop: 0, k: 0.6 },
  { id: '5900000000055', ean: '5900000000055', nazwa: 'Majonez dekoracyjny', marka: 'Ketchupowo', kcal: 600, pop: 0, k: 0.6 },
  { id: '5900000000062', ean: '5900000000062', nazwa: 'Ketchup', marka: 'Polska C', kcal: 99, pop: 1, k: 0.7 },
]), 'off');
const ciqualG = openFtsFile(zrodlo('ciqual-grupy', [{ id: '11010', nazwa: 'Ketchup', kcal: 110, pl: 1, k: 1 }]), 'ciqual');
const krajoweG = openFtsFile(zrodlo('krajowe-grupy', [
  { id: 'f1', ean: '5900000000062', nazwa: 'Ketchup', marka: 'Polska C', kcal: 99, pl: 1, k: 0.9 }, // ten sam EAN co OFF
  { id: 'f2', ean: '5900000000079', nazwa: 'Ketchup kotlinski', marka: 'Polska D', kcal: 105, pl: 1, k: 0.9 },
]), 'krajowe');
const wlasneG = { id: 'wlasne', priorytet: 1000, search: (q) => (normalizeName(String(q)).includes('ketchup') ? [{ src: 'wlasne', id: 'w1', nazwa: 'Mój ketchup domowy z dodatkami', marka: null, ean: null, jednostka: 'g', na100: { kcal: 80 }, porcje: [], kompletnosc: 1, popularnosc: 0 }] : []), byBarcode: () => null, get: () => null };
const zrodlaG = [
  wlasneG, { id: 'krajowe', priorytet: konf.krajowe, ...krajoweG }, { id: 'off', priorytet: konf.off, ...offG },
  { id: 'ciqual', priorytet: konf.ciqual, ...ciqualG },
];

test('grupy: własne → polskie (krajowe/OFF PL) → reszta OFF → generyczne; duplikat EAN zwinięty do źródła krajowego', async () => {
  const w = new Wyszukiwarka({ zrodla: zrodlaG, konf });
  const wyn = await w.search('ketchup', { limit: 20 });
  const ids = wyn.map((p) => p.id);
  assert.equal(ids[0], 'w1'); // własne zawsze na górze, choć dopasowanie słabsze
  const gr = wyn.map((p) => grupaProduktu({ ...p, _pl: ['4000000000035'].includes(p.id) }));
  // ciąg grup niemalejący poza słabym polskim (tylko marka) – ten spada pod dobre dopasowania grupy 3
  const poz = (id) => ids.indexOf(id);
  assert.ok(poz('f1') < poz('4000000000011'), 'polski dokładny przed obcym dokładnym i popularnym');
  assert.ok(poz('5900000000048') < poz('4000000000011'), 'EAN 590 bez flagi kraju też w grupie 2');
  assert.ok(poz('4000000000035') < poz('4000000000011'), 'pl=1 (kraj/sklep) w grupie 2 przy średniej trafności');
  assert.ok(poz('5900000000055') > poz('4000000000011'), 'słabe dopasowanie (tylko marka) nie wyprzedza dokładnego z grupy 3');
  assert.ok(poz('11010') > poz('4000000000028'), 'generyczne po wszystkich OFF z dobrym dopasowaniem');
  assert.equal(gr[0], 1);
  // ten sam EAN w źródle krajowym i OFF → jeden wynik ze źródła krajowego, OFF w inneZrodla
  const f1 = wyn.find((p) => p.id === 'f1');
  assert.deepEqual(f1.inneZrodla, [{ src: 'off', id: '5900000000062' }]);
  assert.ok(!ids.includes('5900000000062'));
});

test('grupy: ostatnio używany produkt (licznik użyć) nad resztą, pod własnymi', async () => {
  const w = new Wyszukiwarka({ zrodla: zrodlaG, konf, uzycia: (src, id, u) => (u === 'k1' && id === '11010' ? 3 : 0) });
  const ids = (await w.search('ketchup', { viewer: { id: 'k1' } })).map((p) => p.id);
  assert.deepEqual(ids.slice(0, 2), ['w1', '11010']);
});

test('grupy: kod kreskowy z wieloma trafieniami – źródło krajowe przed OFF', async () => {
  const w = new Wyszukiwarka({ zrodla: [{ id: 'off', priorytet: konf.off, ...offG }, { id: 'krajowe', priorytet: konf.krajowe, ...krajoweG }], konf });
  const p = await w.byBarcode('5900000000062');
  assert.equal(p.src, 'krajowe');
  assert.deepEqual(p.inneZrodla, [{ src: 'off', id: '5900000000062' }]);
});

// ---- 2.3.0: szybkość krótkich prefiksów i literówki ----
import { odleglosc } from '../sources/normalizuj.js';

test('MATCH: jednoliterowe słowo obok dłuższych jest pomijane (indeks ma prefiksy 2 i 3), samo – zostaje', () => {
  assert.equal(zapytanieFts(tokenyZapytania('chleb p')), '"chleb"*');
  assert.equal(zapytanieFts(tokenyZapytania('oliwa z oliwek')), '"oliw"* "oliwek"*');
  assert.equal(zapytanieFts(tokenyZapytania('p')), '"p"*');
});

test('pamięć podręczna kandydatów: drugi raz bez zapytania do pliku, wynik ten sam, obiekty niezależne', async () => {
  const w = new Wyszukiwarka({ zrodla, konf });
  const przed = { ...off.statystyki };
  const a = await w.search('jogurt naturalny');
  const b = await w.search('jogurt naturalny');
  assert.deepEqual(a, b);
  assert.ok(off.statystyki.trafienia > przed.trafienia, 'drugie zapytanie z pamięci');
  // wyszukiwarka dopisuje do wyników ocenę i inneZrodla – kopie w pamięci muszą zostać czyste
  const surowe = off.search(tokenyZapytania('jogurt'));
  assert.ok(surowe.every(p => p._ocena === undefined && p.inneZrodla === undefined));
  assert.ok(surowe[0]._nazwaNorm, 'pola wewnętrzne zachowane w kopii');
  assert.notEqual(surowe[0], off.search(tokenyZapytania('jogurt'))[0], 'każde zapytanie dostaje własne obiekty');
});

test('odległość edycyjna: wstawienie, brak litery, zamiana sąsiednich, limit', () => {
  assert.equal(odleglosc('jogurt', 'jogurt'), 0);
  assert.equal(odleglosc('jogrt', 'jogurt'), 1);
  assert.equal(odleglosc('jogutr', 'jogurt'), 1);
  assert.equal(odleglosc('jogurtt', 'jogurt'), 1);
  assert.ok(odleglosc('jogurt', 'kurczak', 2) > 2);
});

test('literówki: „jogrt”, „jogutr”, „kurczka” → poprawione zapytanie i wyniki; dobre zapytanie bez poprawki', async () => {
  const w = new Wyszukiwarka({ zrodla, konf });
  for (const [zle, dobre, wzor] of [['jogrt', 'jogurt', /Jogurt/], ['jogutr naturalny', 'jogurt naturalny', /Jogurt naturalny/], ['kurczka', 'kurczak', /Kurczak/]]) {
    const r = await w.szukaj(zle);
    assert.equal(r.poprawione, dobre, zle);
    assert.ok(r.items.length > 0 && wzor.test(r.items[0].nazwa), `${zle} → ${r.items[0]?.nazwa}`);
  }
  const ok = await w.szukaj('jogurt');
  assert.equal(ok.poprawione, undefined);
  assert.ok(ok.items.length > 0);
  // brak polskich znaków to nie literówka
  assert.equal((await w.szukaj('zurek slaski')).poprawione, undefined);
  // słowo, którego nic nie przypomina – pusto, bez poprawki
  assert.deepEqual(await w.szukaj('xqzwv'), { items: [] });
  // search() (asystent, łącznik) korzysta z tej samej poprawki
  assert.ok((await w.search('jogrt')).length > 0);
});

// ---------------------------------------------------------------- rynek użytkownika (język) i źródła wielorynkowe
test('rynek: grupa zależy od języka użytkownika; znany obcy rynek pod nieznanym', () => {
  assert.equal(rynekProduktu({ src: 'x', _rynek: 'de' }), 'de');
  assert.equal(rynekProduktu({ src: 'off', ean: '5901234123457' }), 'pl');
  assert.equal(rynekProduktu({ src: 'off', ean: '4001234123457' }), null);
  assert.equal(grupaProduktu({ src: 'x', _rynek: 'de' }), 3);               // domyślnie (pl): obcy rynek = grupa 3
  assert.equal(grupaProduktu({ src: 'x', _rynek: 'pl' }, null, 'pl'), 2);
  assert.equal(grupaProduktu({ src: 'off', _pl: true }, null, 'en'), 3);    // en: bez preferencji kraju
  assert.equal(grupaProduktu({ src: 'x', _rynek: 'de' }, { rynkiJezyka: { de: ['de'] } }, 'de'), 2); // konfigurowalne
  assert.equal(grupaProduktu({ src: 'usda', _pl: true }, null, 'en'), 4);
});

test('trafność: dokładne słowo wyraźnie przed dłuższym słowem z tym samym początkiem', () => {
  const tk = tokenyZapytania('banan');
  assert.ok(trafnosc(tk, 'banan') > 1.15 * trafnosc(tk, 'banane'));
  assert.ok(trafnosc(tk, 'banan luz') > trafnosc(tk, 'bananen suss samtig'));
});

const wielo = openFtsFile(zrodlo('wielorynkowe', [
  // zagraniczne zweryfikowane (popularne) – w pliku nawet przed polskimi
  { id: 'd1', nazwa: 'Banane', kcal: 89, pop: 50, k: 1, rynek: 'de' },
  { id: 'd2', nazwa: 'Bananen süß & samtig', kcal: 90, pop: 50, k: 1, rynek: 'de' },
  { id: 'd3', nazwa: 'Bananenkompott', kcal: 70, pop: 50, k: 1, rynek: 'de' },
  { id: 'p1', nazwa: 'Banan', kcal: 89, pop: 0, k: 0.8, pl: 1, rynek: 'pl' },
  { id: 'p2', nazwa: 'Banany suszone', kcal: 350, pop: 0, k: 0.8, pl: 1, rynek: 'pl' },
]), 'wielorynkowe');
const offB = openFtsFile(zrodlo('off-banan', [
  { id: '5900000000086', ean: '5900000000086', nazwa: 'Chipsy bananowe', kcal: 520, pl: 1, pop: 3 },
  { id: '4000000000097', ean: '4000000000097', nazwa: 'Banana chips', kcal: 515, pl: 0, pop: 40 },
]), 'off');
const zrodlaB = [{ id: 'wielorynkowe', priorytet: 900, ...wielo }, { id: 'off', priorytet: konf.off, ...offB }];

test('rynek: konto pl – polskie produkty pierwsze, zagraniczne niżej (nie znikają); en – dokładne słowo pierwsze', async () => {
  const jezykKonta = (id) => (id === 'kontoEn' ? 'en' : id === 'kontoPl' ? 'pl' : null);
  const w = new Wyszukiwarka({ zrodla: zrodlaB, konf, jezykKonta });
  const pl = (await w.search('banan', { limit: 20, jezyk: 'pl' })).map((p) => p.id);
  assert.equal(pl[0], 'p1', 'dokładne polskie „Banan” na górze');
  for (const d of ['d1', 'd2', 'd3']) {
    assert.ok(pl.includes(d), 'zagraniczne nadal w wynikach');
    for (const x of ['p1', 'p2', '5900000000086']) assert.ok(pl.indexOf(x) < pl.indexOf(d), `${x} przed ${d}`);
  }
  // bez nagłówka – język konta
  assert.deepEqual((await w.search('banan', { limit: 20, viewer: { id: 'kontoPl' } })).map((p) => p.id), pl);
  const en = (await w.search('banan', { limit: 20, viewer: { id: 'kontoEn' } })).map((p) => p.id);
  assert.equal(en[0], 'p1', 'en: dokładne słowo przed „Banane” mimo popularności');
  assert.ok(en.indexOf('d1') < en.indexOf('5900000000086'), 'en: bez premii za kraj');
  // nagłówek ma pierwszeństwo przed kontem
  assert.deepEqual((await w.search('banan', { limit: 20, viewer: { id: 'kontoEn' }, jezyk: 'pl' })).map((p) => p.id), pl);
});
