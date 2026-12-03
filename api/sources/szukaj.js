// Wyszukiwarka: łączenie źródeł w locie, ocena trafności, deduplikacja i ranking (plan 3.6).
// Źródła to obiekty z interfejsem planu 3.5: { id, search(q|tokeny, {limit}), byBarcode(ean), get(id) }.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizuj, normalizujEan, tokenyZapytania, odleglosc } from './normalizuj.js';
import { openFtsFile } from './fts-zrodlo.js';
import { OffCache } from './off-cache.js';
import { userLang } from '../lib/i18n.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const PLIK_PRIORYTETOW = path.join(HERE, '..', 'config', 'priorytety.json');

export function wczytajKonfiguracje(plik = PLIK_PRIORYTETOW) {
  return JSON.parse(fs.readFileSync(plik, 'utf8'));
}

/** Priorytet źródła: pole `priorytet` z rejestru, inaczej liczba z pliku priorytetów, inaczej 0. */
export function priorytet(konf, src, zrodlo) {
  if (zrodlo && typeof zrodlo.priorytet === 'number') return zrodlo.priorytet;
  const v = konf?.[src];
  return typeof v === 'number' ? v : 0;
}

/** Priorytet 0..1 do rankingu (skala z konfiguracji, domyślnie 1000 = pełny). */
const prioUlamek = (p, skala) => Math.min(1, Math.max(0, p / (skala || 1000)));

/**
 * Trafność tekstowa 0..~1.6: każde słowo zapytania dopasowane do słowa nazwy
 * (dokładnie 1.0 / prefiks całego słowa 0.8 / prefiks rdzenia 0.7 / tylko marka albo środek 0.35),
 * premia, gdy nazwa zaczyna się od pierwszego słowa zapytania (dokładnie 0.3, prefiksem 0.25) i gdy kolejność słów się zgadza,
 * kara za długie nazwy (dużo słów spoza zapytania).
 */
export function trafnosc(tokeny, nazwaNorm, markaNorm = '') {
  if (!tokeny.length) return 0;
  const slowa = nazwaNorm.split(' ').filter(Boolean);
  const marka = markaNorm ? markaNorm.split(' ') : [];
  let suma = 0;
  let poprzedniaPoz = -1;
  let kolejnosc = 0;
  for (const t of tokeny) {
    let best = 0;
    let poz = -1;
    for (let i = 0; i < slowa.length; i++) {
      const w = slowa[i];
      let s = 0;
      if (w === t.slowo) s = 1;
      else if (w.startsWith(t.slowo)) s = 0.8;
      else if (w.startsWith(t.rdzen)) s = 0.7;
      if (s > best) { best = s; poz = i; }
      if (best === 1) break;
    }
    if (!best && marka.some((w) => w.startsWith(t.rdzen))) best = 0.35;
    if (!best) best = 0.2; // dopasowanie FTS w innej kolumnie / nietypowe
    if (poz >= 0 && poz > poprzedniaPoz) kolejnosc++;
    if (poz >= 0) poprzedniaPoz = poz;
    suma += best;
  }
  let wynik = suma / tokeny.length;
  // dokładne słowo wyraźnie przed dłuższym słowem z tym samym początkiem („banan” przed „banane”, „bananen”)
  if (slowa[0] === tokeny[0].slowo) wynik += 0.3;
  else if (slowa[0] && slowa[0].startsWith(tokeny[0].rdzen)) wynik += 0.25;
  if (tokeny.length > 1) wynik += 0.1 * (kolejnosc / tokeny.length);
  const nadmiar = Math.max(0, slowa.length - tokeny.length);
  wynik /= 1 + 0.06 * nadmiar;
  return wynik;
}

/**
 * Klucz „bardzo podobnej nazwy + marki” (P): zbiór słów nazwy i marki bez kolejności – „Jogurt naturalny” (marka
 * Piątnica) = „Piątnica jogurt naturalny” (marka Piątnica). Duplikat dopiero przy zgodnym kcal ±5%.
 */
export function kluczNazwy(nazwaNorm, markaNorm = '') {
  return [...new Set(`${nazwaNorm} ${markaNorm}`.split(' ').filter(Boolean))].sort().join(' ');
}

function bliskieKcal(a, b, tol) {
  if (a == null || b == null) return false;
  if (a === 0 && b === 0) return true;
  return Math.abs(a - b) <= tol * Math.max(a, b);
}

/** Domyślne ustawienia grup rankingu – nadpisywane sekcją ranking.grupy w priorytety.json. */
export const GRUPY_DOMYSLNE = Object.freeze({
  wlasne: ['wlasne'],
  polskieZawsze: ['krajowe'],
  polskieGdyPL: ['off', 'off-cache'],
  generyczne: ['usda', 'ciqual'],
  prefiksyEanPL: ['590'],
  mnoznik2: 2.5,
  mnoznik3: 1.0,
  mnoznik4: 0.7,
  progTrafnosciMin: 0.4,
  progTrafnosciPelny: 0.7,
  premiaWlasne: 100,
  premiaUzyc: 10,
  // Rynek użytkownika: język (nagłówek Accept-Language z interfejsu → ustawienie konta → jezykDomyslny) wskazuje
  // rynki, których produkty idą do grupy 2. Pusta lista = bez preferencji kraju (nikt nie dostaje mnożnika grupy 2).
  rynkiJezyka: { pl: ['pl'], en: [] },
  jezykDomyslny: 'pl',
  // produkt ze znanego INNEGO rynku (np. katalog zagraniczny źródła wielorynkowego), gdy użytkownik ma preferencję
  mnoznikObcy: 0.8,
});

/**
 * Rynek produktu (kraj/język): `_rynek` ze źródła wielorynkowego (kolumna rynek), inaczej „pl” dla źródeł
 * polskieZawsze oraz OFF oznaczonego jako polski (kolumna pl albo EAN 590…), inaczej null (nieznany).
 */
export function rynekProduktu(p, g = GRUPY_DOMYSLNE) {
  if (p._rynek) return p._rynek;
  if (g.polskieZawsze.includes(p.src)) return 'pl';
  if (g.polskieGdyPL.includes(p.src)) {
    if (p._pl) return 'pl';
    const ean = p.ean ? String(p.ean) : '';
    return ean && g.prefiksyEanPL.some((x) => ean.startsWith(x)) ? 'pl' : null;
  }
  return null;
}

/** Rynki preferowane dla języka (rynkiJezyka; nieznany język → jak jezykDomyslny). */
export function rynkiDlaJezyka(jezyk, g = GRUPY_DOMYSLNE) {
  const m = g.rynkiJezyka || {};
  if (jezyk && Array.isArray(m[jezyk])) return m[jezyk];
  return Array.isArray(m[g.jezykDomyslny]) ? m[g.jezykDomyslny] : ['pl'];
}

/**
 * Grupa produktu: 1 własne; 2 z rynku użytkownika – dla języka polskiego: źródła polskieZawsze (rynek pl) albo OFF
 * oznaczony jako polski przy imporcie (kraj sprzedaży Polska / polski sklep / miejsce zakupu – kolumna `pl`) albo
 * z kodem GS1 Polska (590…); 3 pozostałe (OFF, inne rynki, źródła nieznane); 4 generyczne (USDA, CIQUAL).
 * Kolumna `pl` USDA/CIQUAL znaczy „polska nazwa” – nie grupa 2. `jezyk` – język użytkownika (domyślnie jezykDomyslny).
 */
export function grupaProduktu(p, ustawienia = null, jezyk = null) {
  const g = ustawienia ? { ...GRUPY_DOMYSLNE, ...ustawienia } : GRUPY_DOMYSLNE;
  return grupaZ(p, g, rynkiDlaJezyka(jezyk, g));
}

/** j.w., z pełnymi (już scalonymi) ustawieniami i listą rynków – bez kopiowania obiektu dla każdego kandydata. */
function grupaZ(p, g, rynki) {
  if (g.wlasne.includes(p.src)) return 1;
  if (g.generyczne.includes(p.src)) return 4;
  const r = rynekProduktu(p, g);
  return r && rynki.includes(r) ? 2 : 3;
}

export class Wyszukiwarka {
  /**
   * @param {object} o
   * @param {object} [o.registry] rejestr źródeł A (createRegistry) – lista pobierana przy każdym zapytaniu
   * @param {Array} [o.zrodla]    albo stała lista źródeł (testy)
   * @param {object} [o.konf]     zawartość api/config/priorytety.json
   * @param {Function} [o.uzycia] (src, id, userId) → liczba użyć konta (ostatnie/ulubione liczone per konto)
   * @param {object} [o.offCache] OffCache (kod spoza bazy → API OFF)
   */
  constructor({ registry = null, zrodla = [], konf = wczytajKonfiguracje(), uzycia = null, offCache = null, jezykKonta = null }) {
    this.registry = registry;
    this.jezykKonta = jezykKonta; // (userId) → 'pl' | 'en' | null – ustawienie konta, gdy żądanie nie podało języka
    this.konf = konf;
    this.uzycia = uzycia;
    this.offCache = offCache;
    this.stale = zrodla;
  }

  // viewer = konto z sesji { id, owner, admin } (A 2.0): rejestr pokazuje tylko źródła widoczne dla konta,
  // źródło „wlasne” zwraca produkty tylko tego konta (userId). Bez viewer – jak konto obce.
  async zrodla(viewer = null) {
    const lista = this.registry ? await this.registry.list(viewer) : this.stale;
    this.prio = new Map(lista.map((z) => [z.id, priorytet(this.konf, z.id, z)]));
    return [...lista].sort((a, b) => this.p(b.id) - this.p(a.id));
  }

  p(src) { return this.prio?.get(src) ?? priorytet(this.konf, src); }

  /** Grupa wyniku (1 własne, 2 rynek użytkownika: źródła polskieZawsze + polskie OFF, 3 pozostałe, 4 generyczne USDA/CIQUAL). */
  grupa(p, rynki = this.rynki(null, null)) { return grupaZ(p, this.ustawieniaGrup(), rynki); }

  /** Rynki preferowane: język żądania (Accept-Language z interfejsu) → język konta → jezykDomyslny. */
  rynki(jezyk, viewer) {
    let j = jezyk || null;
    if (!j && viewer?.id != null && this.jezykKonta) { try { j = this.jezykKonta(viewer.id); } catch { j = null; } }
    return rynkiDlaJezyka(j, this.ustawieniaGrup());
  }

  /** Ustawienia grup scalone z domyślnymi – liczone raz na zmianę konfiguracji (konf przeładowywany w locie). */
  ustawieniaGrup() {
    const zr = this.konf.ranking?.grupy;
    if (!this._grupy || this._grupyZr !== zr) { this._grupyZr = zr; this._grupy = { ...GRUPY_DOMYSLNE, ...(zr || {}) }; }
    return this._grupy;
  }

  /**
   * Ocena = jakość dopasowania × mnożnik grupy (+ premie bezwzględne). Jakość: trafność tekstowa × kompletność ×
   * popularność × (mały) priorytet źródła. Grupa 2 dostaje mnożnik ×2,5 – ale pełny dopiero od trafności 0,7, poniżej
   * 0,4 żaden (liniowo pomiędzy), więc słabo dopasowany polski produkt nie wyprzedzi dokładnej nazwy z grupy 3.
   * Grupa 1 (własne) +100 – zawsze na górze; produkty używane przez konto (ostatnie/ulubione) +10 – nad resztą.
   */
  ocena(p, tokeny, userId = null, rynki = this.rynki(null, null)) {
    const r = this.konf.ranking || {};
    const g = this.ustawieniaGrup();
    const prio = prioUlamek(this.p(p.src), r.skalaPriorytetu);
    const tekst = trafnosc(tokeny, p._nazwaNorm || normalizuj(p.nazwa), p._markaNorm ?? normalizuj(p.marka || ''));
    let s = tekst;
    s *= 1 - (r.wagaPriorytetu ?? 0.1) * (1 - prio);
    s *= 1 - (r.wagaKompletnosci ?? 0.3) * (1 - (p.kompletnosc ?? 0.6));
    s *= 1 + (r.wagaPopularnosci ?? 0.08) * Math.log10(1 + (p.popularnosc || 0));
    const grupa = grupaZ(p, g, rynki);
    if (grupa === 2) {
      const lo = g.progTrafnosciMin, hi = g.progTrafnosciPelny;
      const udzial = hi > lo ? Math.min(1, Math.max(0, (tekst - lo) / (hi - lo))) : (tekst >= hi ? 1 : 0);
      s *= 1 + (g.mnoznik2 - 1) * udzial;
    } else if (grupa === 3) {
      s *= g.mnoznik3;
      // znany inny rynek (np. katalog zagraniczny) – pod produktami o nieznanym kraju, gdy użytkownik ma rynek
      if (rynki.length && rynekProduktu(p, g)) s *= g.mnoznikObcy ?? 1;
    }
    else if (grupa === 4) {
      s *= g.mnoznik4;
      if (p._pl) s *= r.premiaPolska ?? 1.25; // generyczne: polska nazwa (słownik B) przed nieprzetłumaczoną
    }
    if (grupa === 1) s += g.premiaWlasne;
    if (this.uzycia) {
      const u = (userId != null && this.uzycia(p.src, p.id, userId)) || 0;
      if (u > 0) s += g.premiaUzyc + Math.log2(1 + u); // ostatnie/ulubione nad resztą (pod własnymi)
    }
    return s;
  }

  /** Wyszukiwanie we wszystkich źródłach; wynik zgodny z product.schema.json (bez pól _*). */
  async search(q, o = {}) { return (await this.szukaj(q, o)).items; }

  /**
   * Jak search(), ale z informacją o poprawionej literówce: { items, poprawione? }. Gdy zapytanie daje mało
   * wyników (< 8), a któreś słowo (≥ 4 litery) jest w indeksach rzadkie i ma bardzo podobnego, co najmniej
   * 20× częstszego sąsiada (ta sama pierwsza para liter – także odwrócona, odległość edycyjna ≤ 1, od 8 liter ≤ 2),
   * słowo jest zamieniane i szukamy jeszcze raz. Poprawka wygrywa tylko wtedy, gdy daje więcej wyników.
   * `poprawione` = zapytanie po poprawce (znormalizowane).
   */
  async szukaj(q, { limit = 20, viewer = null, jezyk = null } = {}) {
    const tokeny = tokenyZapytania(q);
    if (!tokeny.length) return { items: [] };
    const zrodla = await this.zrodla(viewer);
    const rynki = this.rynki(jezyk, viewer);
    const items = this.szukajTokeny(tokeny, q, zrodla, limit, viewer, rynki);
    if (items.length >= Math.min(8, limit) || (this.konf.ranking?.literowki ?? true) === false) return { items };
    const poprawione = this.poprawTokeny(tokeny, zrodla);
    if (!poprawione) return { items };
    const tekst = poprawione.map((t) => t.slowo).join(' ');
    const lepsze = this.szukajTokeny(poprawione, tekst, zrodla, limit, viewer, rynki);
    return lepsze.length > items.length ? { items: lepsze, poprawione: tekst } : { items };
  }

  szukajTokeny(tokeny, q, zrodla, limit, viewer, rynki = this.rynki(null, viewer)) {
    const kand = (this.konf.ranking || {}).kandydaciNaZrodlo ?? 300;
    const wszystkie = [];
    for (const z of zrodla) {
      let wyn;
      // źródła B przyjmują tokeny; inne (własne, adaptery) – tekst zapytania
      try { wyn = z.search(z.tokeny ? tokeny : q, { limit: kand, viewer, userId: viewer?.id }); } catch { wyn = []; }
      if (!Array.isArray(wyn)) wyn = [];
      for (const p of wyn) {
        p._ocena = this.ocena(p, tokeny, viewer?.id, rynki);
        wszystkie.push(p);
      }
    }
    wszystkie.sort((a, b) => b._ocena - a._ocena);
    return this.deduplikuj(wszystkie, limit).map(czysty);
  }

  /** Tokeny z poprawionymi literówkami albo null, gdy nie ma czego (albo czym) poprawić. */
  poprawTokeny(tokeny, zrodla) {
    const ze = zrodla.filter((z) => typeof z.slownik === 'function');
    if (!ze.length) return null;
    this._poprawki ||= new Map();
    let zmiana = false;
    const out = tokeny.map((t) => {
      if (t.slowo.length < 4 || /\d/.test(t.slowo)) return t;
      // pamięć poprawek jest wspólna dla kont, więc klucz zawiera listę źródeł widocznych dla pytającego
      const klucz = `${ze.map((z) => z.id).join(',')}|${t.slowo}`;
      let lepsze = this._poprawki.get(klucz);
      if (lepsze === undefined) {
        lepsze = this.najblizszeSlowo(t, ze);
        this._poprawki.set(klucz, lepsze);
        if (this._poprawki.size > 2000) this._poprawki.delete(this._poprawki.keys().next().value);
      }
      if (!lepsze) return t;
      zmiana = true;
      return tokenyZapytania(lepsze)[0] || t;
    });
    return zmiana ? out : null;
  }

  najblizszeSlowo(token, zrodla) {
    const slowo = token.slowo;
    const max = slowo.length >= 8 ? 2 : 1;
    const g = this.ustawieniaGrup();
    // słowa z polskich źródeł ważą więcej niż z pełnego OFF (wielojęzyczny szum, cudze literówki)
    const mnoznik = (z) => (g.polskieZawsze.includes(z.id) ? 5 : g.generyczne.includes(z.id) ? 2 : 1);
    let wlasna = 0; // jak częste jest słowo w tej postaci (jako początek wyrazu)
    for (const z of zrodla) for (const { doc } of z.slownik(token.rdzen)) wlasna += doc * mnoznik(z);
    const kandydaci = new Map(); // słowo → { d, waga }
    // literówka zwykle nie jest w pierwszej parze liter; zamianę sąsiednich („lmeko”) łapie para odwrócona
    const pary = [...new Set([slowo.slice(0, 2), slowo[1] + slowo[0]])];
    for (const z of zrodla) {
      for (const para of pary) {
        for (const { term, doc } of z.slownik(para)) {
          if (term === slowo || Math.abs(term.length - slowo.length) > max || /\d/.test(term)) continue;
          const d = odleglosc(slowo, term, max);
          if (d > max) continue;
          const k = kandydaci.get(term) || { d, waga: 0 };
          k.waga += doc * mnoznik(z);
          kandydaci.set(term, k);
        }
      }
    }
    let best = null;
    for (const [term, k] of kandydaci) {
      if (k.waga < Math.max(1, 20 * wlasna)) continue;
      if (!best || k.d < best.d || (k.d === best.d && k.waga > best.waga)) best = { term, ...k };
    }
    return best ? best.term : null;
  }

  /**
   * Deduplikacja: po znormalizowanym EAN (wygrywa wyższy priorytet źródła, przy remisie wyższa ocena),
   * bez kodu – (nazwa_norm, marka_norm) + kcal ±5%. Przegrani lądują w `inneZrodla` zwycięzcy.
   */
  deduplikuj(posortowane, limit) {
    const tol = this.konf.deduplikacja?.tolerancjaKcal ?? 0.05;
    const poEan = new Map();
    const poNazwie = new Map();
    const wynik = [];
    for (const p of posortowane) {
      const ean = p.ean ? normalizujEan(p.ean) : null;
      let zwyciezca = ean ? poEan.get(ean) : undefined;
      const kluczN = kluczNazwy(p._nazwaNorm || normalizuj(p.nazwa), p._markaNorm ?? normalizuj(p.marka || ''));
      if (!zwyciezca) {
        const kandydaci = poNazwie.get(kluczN) || [];
        zwyciezca = kandydaci.find((w) => bliskieKcal(w.na100.kcal, p.na100.kcal, tol));
      }
      if (zwyciezca) {
        // wyższy priorytet przejmuje miejsce (zachowując pozycję lepszej oceny)
        if (this.p(p.src) > this.p(zwyciezca.src)) {
          const stary = { src: zwyciezca.src, id: zwyciezca.id };
          const inne = zwyciezca.inneZrodla || [];
          const pozycja = wynik.indexOf(zwyciezca);
          Object.assign(p, { inneZrodla: [stary, ...inne] });
          wynik[pozycja] = p;
          if (ean) poEan.set(ean, p);
          const lista = poNazwie.get(kluczN) || [];
          poNazwie.set(kluczN, lista.map((w) => (w === zwyciezca ? p : w)));
        } else if (!(zwyciezca.src === p.src && zwyciezca.id === p.id)) {
          (zwyciezca.inneZrodla ||= []);
          if (zwyciezca.inneZrodla.length < 10) zwyciezca.inneZrodla.push({ src: p.src, id: p.id });
        }
        continue;
      }
      if (wynik.length >= limit) continue; // dalsze tylko jako ewentualne duplikaty (inneZrodla)
      wynik.push(p);
      if (ean) poEan.set(ean, p);
      if (!poNazwie.has(kluczN)) poNazwie.set(kluczN, []);
      poNazwie.get(kluczN).push(p);
    }
    return wynik;
  }

  /** Kod kreskowy: źródła lokalne wg priorytetu, potem pamięć podręczna OFF / jedno zapytanie do API OFF. */
  async byBarcode(ean, { viewer = null, jezyk = null } = {}) {
    const k = normalizujEan(ean);
    if (!k) return null;
    const trafienia = [];
    for (const z of await this.zrodla(viewer)) {
      let p = null;
      try { p = z.byBarcode(k, { viewer, userId: viewer?.id }); } catch { p = null; }
      if (p) trafienia.push(p);
    }
    // kilka trafień: kolejność grup rankingu (własne, polskie, reszta OFF, generyczne), w grupie – priorytet źródła
    const rynki = this.rynki(jezyk, viewer);
    trafienia.sort((a, b) => this.grupa(a, rynki) - this.grupa(b, rynki) || this.p(b.src) - this.p(a.src));
    let zwyciezca = trafienia[0] || null;
    const inne = trafienia.slice(1).map((p) => ({ src: p.src, id: p.id }));
    if (!zwyciezca && this.offCache) zwyciezca = await this.offCache.pobierz(k);
    if (!zwyciezca) return null;
    if (inne.length) zwyciezca.inneZrodla = inne;
    return czysty(zwyciezca);
  }

  async get(src, id, { viewer = null } = {}) {
    const z = (await this.zrodla(viewer)).find((x) => x.id === src);
    if (z) {
      const p = z.get(id, { viewer, userId: viewer?.id });
      return p ? czysty(p) : null;
    }
    if (this.offCache && src === this.offCache.id) {
      const p = this.offCache.get(id);
      return p ? czysty(p) : null;
    }
    return null;
  }
}

/** Usuwa pola wewnętrzne (_*) – kontrakt ma additionalProperties: false. */
export function czysty(p) {
  const o = {};
  for (const [k, v] of Object.entries(p)) if (!k.startsWith('_')) o[k] = v;
  if (o.inneZrodla && !o.inneZrodla.length) delete o.inneZrodla;
  return o;
}

/**
 * Wyszukiwarka podłączona do serwera (api/server.js): rejestr A + szybki czytnik B + licznik użyć + pamięć OFF.
 *   const wyszukiwarka = utworzWyszukiwarke({ registry, db, sourcesDir: config.sourcesDir, dataDir: config.dataDir });
 *   'GET /api/search'       → { items: await wyszukiwarka.search(q, { limit }) }
 *   'GET /api/barcode/{ean}'→ await wyszukiwarka.byBarcode(ean)
 *   'GET /api/product/…'    → await wyszukiwarka.get(src, id)
 * Źródła „zbudowane” otwarte przez rejestr starym czytnikiem (built.js, bm25) są otwierane drugi raz szybkim
 * czytnikiem B (fts-zrodlo.js) – do czasu, aż rejestr sam użyje openFtsFile.
 */
export function utworzWyszukiwarke({ registry, db = null, sourcesDir = null, dataDir = null, fetch: f, konf: konfStala = null } = {}) {
  const plikKonf = () => (sourcesDir && fs.existsSync(path.join(sourcesDir, 'priorytety.json')) ? path.join(sourcesDir, 'priorytety.json') : PLIK_PRIORYTETOW);
  let konf = konfStala || wczytajKonfiguracje(plikKonf());
  let konfMtime = 0;
  const odswiezKonf = () => {
    if (konfStala) return;
    try { const m = fs.statSync(plikKonf()).mtimeMs; if (m !== konfMtime) { konfMtime = m; konf = wczytajKonfiguracje(plikKonf()); w.konf = konf; } } catch { /* zostaje poprzednia */ }
  };
  const stUsage = db ? db.prepare('SELECT count FROM usage WHERE user_id = ? AND src = ? AND product_id = ?') : null;
  const uzycia = stUsage ? (src, id, userId) => stUsage.get(String(userId), src, String(id))?.count || 0 : null;
  const offCache = dataDir && (konf.offApi?.wlaczone ?? true)
    ? new OffCache({ plik: path.join(dataDir, 'off-cache.sqlite'), konf: konf.offApi || {}, fetch: f })
    : null;

  const szybkie = new Map(); // id → { klucz, impl }
  const zrodlaRejestru = {
    async list(viewer) {
      odswiezKonf();
      const lista = await registry.list(viewer);
      return lista.map((s) => {
        if (s.tokeny || s.rodzaj !== 'zbudowane' || !sourcesDir) return s;
        try {
          const mf = path.join(sourcesDir, s.id, 'manifest.json');
          const man = JSON.parse(fs.readFileSync(mf, 'utf8'));
          const plik = path.resolve(sourcesDir, s.id, man.plik);
          const st = fs.statSync(plik);
          const klucz = `${plik}:${st.size}:${st.mtimeMs}`;
          let e = szybkie.get(s.id);
          if (!e || e.klucz !== klucz) {
            try { e?.impl.close(); } catch { /* */ }
            e = { klucz, impl: openFtsFile(plik, s.id, { kandydaci: konf.ranking?.kandydaciNaZrodlo ?? 300 }) };
            szybkie.set(s.id, e);
          }
          return { ...s, ...e.impl };
        } catch { return s; }
      });
    },
  };
  const jezykKonta = db ? (userId) => userLang(db, userId) : null;
  const w = new Wyszukiwarka({ registry: zrodlaRejestru, konf, uzycia, offCache, jezykKonta });
  return {
    search: (q, o) => w.search(q, o),
    szukaj: (q, o) => w.szukaj(q, o),
    byBarcode: (ean, o) => w.byBarcode(ean, o),
    get: (src, id, o) => w.get(src, id, o),
    close() { offCache?.close(); for (const e of szybkie.values()) { try { e.impl.close(); } catch { /* */ } } },
    _w: w,
  };
}
