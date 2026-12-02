// Kod kreskowy spoza lokalnej bazy → JEDNO zapytanie do API Open Food Facts (sam kod, ogólny nagłówek klienta,
// bez danych właściciela, bez wyszukiwania tekstowego) i zapis do lokalnej pamięci podręcznej (plan 3.6).
// Do OFF nic nie wysyłamy poza samym kodem w adresie. Pamięć podręczna: plik SQLite poza repo.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { normalizuj, normalizujEan } from './normalizuj.js';
import { sprawdz } from './filtry.js';

const POLA = 'code,product_name,product_name_pl,generic_name,brands,quantity,serving_size,serving_quantity,countries_tags,nutriments,unique_scans_n,completeness';

/** Produkt z API OFF (v2) → rekord kontraktu albo { odrzut: powód }. */
export function mapujProduktOff(kod, prod) {
  const n = prod?.nutriments || {};
  const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
  let kcal = num(n['energy-kcal_100g']);
  if (kcal == null) {
    const kj = num(n['energy-kj_100g']) ?? num(n.energy_100g);
    kcal = kj == null ? null : kj / 4.184;
  }
  let sol = num(n.salt_100g);
  if (sol == null && num(n.sodium_100g) != null) sol = num(n.sodium_100g) * 2.5;
  const nazwa = String(prod?.product_name_pl || prod?.product_name || prod?.generic_name || '').trim();
  const rek = {
    name: nazwa, kcal, protein: num(n.proteins_100g), fat: num(n.fat_100g), carbs: num(n.carbohydrates_100g),
    fiber: num(n.fiber_100g), alcohol: num(n.alcohol_100g),
  };
  const powod = sprawdz(rek, num(n.polyols_100g));
  if (powod) return { odrzut: powod };
  const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
  const porcjaG = num(prod.serving_quantity);
  const marka = String(prod.brands || '').split(',')[0].trim() || null;
  return {
    src: 'off-cache',
    id: kod,
    nazwa: nazwa.slice(0, 200),
    marka: marka ? marka.slice(0, 120) : null,
    ean: kod,
    jednostka: /\d\s*(ml|cl|dl|l|ltr|litr\w*)\b/i.test(prod.quantity || '') ? 'ml' : 'g',
    na100: {
      kcal: r2(rek.kcal), bialko: r2(rek.protein), tluszcz: r2(rek.fat), wegle: r2(rek.carbs),
      blonnik: r2(rek.fiber), cukry: r2(num(n.sugars_100g)), nasycone: r2(num(n['saturated-fat_100g'])), sol: r2(sol),
    },
    porcje: porcjaG > 0 && porcjaG <= 2000
      ? [{ nazwa: String(prod.serving_size || 'porcja').slice(0, 60), g: Math.round(porcjaG * 10) / 10 }] : [],
    kompletnosc: Math.min(1, Number(prod.completeness) || 0.6),
    popularnosc: Number(prod.unique_scans_n) || 0,
    _nazwaNorm: normalizuj(nazwa),
    _pl: Array.isArray(prod.countries_tags) && prod.countries_tags.includes('en:poland'),
  };
}

export class OffCache {
  /**
   * @param {object} o
   * @param {string} o.plik          np. /var/lib/openfit/zrodla/off-cache/cache.sqlite (poza repo)
   * @param {object} o.konf          sekcja offApi z api/config/priorytety.json
   * @param {Function} [o.fetch]     do testów (atrapa)
   */
  constructor({ plik, konf = {}, fetch: f = globalThis.fetch }) {
    this.id = 'off-cache';
    this.konf = { wlaczone: true, timeoutMs: 5000, negatywneDni: 7, ...konf };
    this.fetch = f;
    this.wToku = new Map();
    if (plik !== ':memory:') fs.mkdirSync(path.dirname(plik), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(plik);
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS skany (ean TEXT PRIMARY KEY, stan TEXT NOT NULL, rekord TEXT, ts INTEGER NOT NULL);`);
    if (plik !== ':memory:') { try { fs.chmodSync(plik, 0o600); } catch { /* */ } }
    this.stGet = this.db.prepare('SELECT stan, rekord, ts FROM skany WHERE ean = ?');
    this.stPut = this.db.prepare('INSERT OR REPLACE INTO skany (ean, stan, rekord, ts) VALUES (?, ?, ?, ?)');
    this.zapytan = 0; // licznik wywołań API (do testów i raportu) – bez treści
  }

  /** Tylko z pamięci podręcznej (bez sieci). */
  get(id) {
    const r = this.stGet.get(String(id));
    return r && r.stan === 'ok' ? JSON.parse(r.rekord) : null;
  }

  /** Z pamięci podręcznej, a gdy brak – jedno zapytanie do API OFF (równoległe skany tego samego kodu łączone). */
  async pobierz(ean) {
    const kod = normalizujEan(ean);
    if (!kod) return null;
    const r = this.stGet.get(kod);
    if (r) {
      if (r.stan === 'ok') return JSON.parse(r.rekord);
      const wazneDo = r.ts + this.konf.negatywneDni * 86400e3;
      if (Date.now() < wazneDo) return null;
    }
    if (!this.konf.wlaczone || !this.fetch) return null;
    if (this.wToku.has(kod)) return this.wToku.get(kod);
    const obietnica = this._zapytaj(kod).finally(() => this.wToku.delete(kod));
    this.wToku.set(kod, obietnica);
    return obietnica;
  }

  async _zapytaj(kod) {
    const url = (this.konf.url || 'https://world.openfoodfacts.org/api/v2/product/{ean}.json').replace('{ean}', kod) + `?fields=${POLA}`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), this.konf.timeoutMs);
    this.zapytan++;
    try {
      const res = await this.fetch(url, {
        // ogólna nazwa klienta – bez danych właściciela, bez ciasteczek, bez Referer
        headers: { 'User-Agent': this.konf.userAgent || 'Mozilla/5.0 (compatible; food-diary/1.0; non-commercial)', Accept: 'application/json' },
        signal: ctrl.signal,
        redirect: 'follow',
        referrerPolicy: 'no-referrer',
      });
      if (res.status === 404) { this._zapisz(kod, 'brak', null); return null; }
      if (!res.ok) return null; // błąd chwilowy (429/5xx) – bez zapisu, następny skan spróbuje ponownie
      const j = await res.json();
      if (!j || j.status === 0 || !j.product) { this._zapisz(kod, 'brak', null); return null; }
      const rek = mapujProduktOff(kod, j.product);
      if (rek.odrzut) { this._zapisz(kod, 'odrzut', null); return null; }
      this._zapisz(kod, 'ok', rek);
      return rek;
    } catch {
      return null; // sieć/timeout – nic nie logujemy (logi bez kodów i nazw)
    } finally {
      clearTimeout(t);
    }
  }

  _zapisz(kod, stan, rek) {
    this.stPut.run(kod, stan, rek ? JSON.stringify(rek) : null, Date.now());
  }

  close() { try { this.db.close(); } catch { /* */ } }
}
