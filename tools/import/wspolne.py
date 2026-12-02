"""Wspólne elementy potoku importu darmowych baz (OpenFIT, agent B).

Tylko biblioteka standardowa Pythona (>= 3.9, sqlite3 z FTS5).
Ten plik NIE zawiera żadnych danych – wyłącznie kod. Pliki baz powstają poza repo
(domyślnie /var/lib/openfit/zrodla/), pliki pośrednie w /var/lib/openfit/tmp/.
"""
import json
import os
import re
import sqlite3
import time
import unicodedata

WERSJA_SCHEMATU = 1

# Produkty generyczne z ręcznie sprawdzoną polską nazwą (ok. 500 najczęściej jedzonych) dostają taką
# „popularność”, żeby np. „mleko” dawało mleko krowie, a nie owcze (ranking: log10(1 + popularność)).
POP_SPRAWDZONE = 50

# ---------------------------------------------------------------- normalizacja
# Bliźniak normalizeName() z api/sources/normalize.js (agent A) – trzymaj obie zgodne
# (test: tools/import/test_wspolne.py + api/test/sources-szukaj.test.js na wspólnych przykładach).
_NIE_LITERA = re.compile(r"[\W_]+")


def normalizuj(tekst):
    """Małe litery, ł→l ręcznie, bez ogonków (NFD), ß→ss, æ→ae, ø→o, đ→d, reszta znaków → spacja."""
    if not tekst:
        return ""
    t = str(tekst).lower().replace("ł", "l")
    t = unicodedata.normalize("NFD", t)
    t = "".join(ch for ch in t if not unicodedata.combining(ch))
    t = t.replace("ß", "ss").replace("æ", "ae").replace("ø", "o").replace("đ", "d")
    return _NIE_LITERA.sub(" ", t).strip()


# ---------------------------------------------------------------- kody kreskowe
def _cyfra_kontrolna_ok(kod):
    cyfry = [int(c) for c in kod]
    suma = 0
    for i, c in enumerate(reversed(cyfry[:-1])):
        suma += c * (3 if i % 2 == 0 else 1)
    return (10 - suma % 10) % 10 == cyfry[-1]


def normalizuj_ean(kod):
    """Zwraca znormalizowany kod (EAN-13 albo EAN-8) lub None.

    UPC-A (12 cyfr) → EAN-13 z wiodącym zerem; GTIN-14 z zerem z przodu → EAN-13.
    Kody z błędną cyfrą kontrolną zostają (OFF ma też kody wewnętrzne sklepów),
    ale tylko jeśli mają 8 lub 13 cyfr.
    """
    if not kod:
        return None
    k = re.sub(r"\D", "", str(kod))
    if not k:
        return None
    if len(k) == 14 and k.startswith("0"):
        k = k[1:]
    if len(k) == 12:
        k = "0" + k
    if len(k) > 13 and set(k[: len(k) - 13]) == {"0"}:
        k = k[len(k) - 13:]
    if len(k) in (8, 13):
        return k
    if len(k) < 8:
        return None
    return k  # inne długości (np. 10, 11) zostawiamy jako są – szukanie dokładne


# ---------------------------------------------------------------- filtry jakości
POWODY = (
    "brak_nazwy", "brak_kcal", "brak_makro", "kcal_ponad_900", "makro_ujemne",
    "makro_ponad_100", "energia_niezgodna", "duplikat_id",
)


def kcal_z_makro(b, t, w, blonnik=None, alkohol=None, poliole=None):
    k = 4 * (b or 0) + 9 * (t or 0) + 4 * (w or 0)
    if blonnik:
        k += 2 * blonnik
    if alkohol:
        k += 7 * alkohol
    if poliole:
        k += 2.4 * poliole
    return k


KCAL_MAX = 905  # plan: > 900 → odrzut; czysty tłuszcz (smalec, oleje rybne) ma 900–902 kcal


def _zgodne(kcal, wyliczone):
    # tolerancja 20% (plan 3.6); dla bardzo małych wartości próg bezwzględny 15 kcal
    return abs(kcal - wyliczone) <= max(15.0, 0.2 * max(kcal, wyliczone))


def sprawdz(rek, poliole=None):
    """Zwraca None (rekord OK) albo kod powodu odrzucenia (POWODY). Drobne ujemne wartości
    (do -1 g, artefakt „węglowodany z różnicy”) zeruje w miejscu."""
    if not rek.get("name") or not rek["name"].strip():
        return "brak_nazwy"
    kcal = rek.get("kcal")
    if kcal is None:
        return "brak_kcal"
    for p in ("protein", "fat", "carbs", "sugars", "sat_fat", "fiber", "salt"):
        v = rek.get(p)
        if v is not None and -1.0 <= v < 0:
            rek[p] = 0.0
    b, t, w = rek.get("protein"), rek.get("fat"), rek.get("carbs")
    if b is None or t is None or w is None:
        return "brak_makro"
    if min(kcal, b, t, w) < 0:
        return "makro_ujemne"
    if kcal > KCAL_MAX:
        return "kcal_ponad_900"
    if b > 100 or t > 100 or w > 100 or (b + t + w) > 105:
        return "makro_ponad_100"
    alkohol = rek.get("alcohol") or 0
    if alkohol > 0.5 or (poliole or 0) > 0.5:
        return None  # alkohol i poliole – nie porównujemy energii z makro
    if _zgodne(kcal, kcal_z_makro(b, t, w)):
        return None
    f = rek.get("fiber")
    if f:
        # UE: węglowodany bez błonnika, błonnik 2 kcal/g
        if _zgodne(kcal, kcal_z_makro(b, t, w, blonnik=f)):
            return None
        # USA (USDA, część OFF): węglowodany ogółem zawierają błonnik
        if f <= w and _zgodne(kcal, kcal_z_makro(b, t, w - f, blonnik=f)):
            return None
    return "energia_niezgodna"


def kj_na_kcal(kj):
    return None if kj is None else kj / 4.184


def sol_z_sodu(sod_g):
    return None if sod_g is None else sod_g * 2.5


def kompletnosc(rek):
    """0..1 – udział wypełnionych pól odżywczych (kcal+3 makro obowiązkowe, reszta premiowana)."""
    pola = ("sugars", "sat_fat", "fiber", "salt")
    pelne = sum(1 for p in pola if rek.get(p) is not None)
    return round(0.6 + 0.1 * pelne, 3)


# ---------------------------------------------------------------- liczby
def liczba(x):
    """'1,5' / '< 0,5' / 'traces' / '-' / '' → float albo None."""
    if x is None:
        return None
    if isinstance(x, (int, float)):
        v = float(x)
        return v if v == v else None  # NaN → None
    s = str(x).strip().lower()
    if not s or s in ("-", "nan", "none", "null"):
        return None
    if s.startswith("trace") or s == "tr":
        return 0.0
    s = s.replace(",", ".").replace("<", "").replace(">", "").replace("≤", "").strip()
    try:
        v = float(s)
    except ValueError:
        return None
    if v != v or v in (float("inf"), float("-inf")):
        return None
    return v


def zaokr(v, n=2):
    return None if v is None else round(v, n)


# ---------------------------------------------------------------- plik SQLite
# Wspólny schemat pliku źródła = api/sources/schema.js (COMMON_SCHEMA, agent A) + kolumny dodatkowe B
# (pl, nazwa_oryg, ilosc, kategoria, alkohol). Kolumny A muszą zostać 1:1 – czyta je api/sources/built.js.
SCHEMAT = """
PRAGMA journal_mode=OFF;
PRAGMA synchronous=OFF;
CREATE TABLE products_tmp(
  rowid INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE, nazwa TEXT NOT NULL, marka TEXT, ean TEXT, jednostka TEXT NOT NULL DEFAULT 'g',
  kcal REAL, bialko REAL, tluszcz REAL, wegle REAL, blonnik REAL, cukry REAL, nasycone REAL, sol REAL,
  porcje TEXT, kompletnosc REAL NOT NULL DEFAULT 0, popularnosc REAL NOT NULL DEFAULT 0,
  name_norm TEXT NOT NULL, brand_norm TEXT,
  pl INTEGER NOT NULL DEFAULT 0, nazwa_oryg TEXT, ilosc TEXT, kategoria TEXT, alkohol REAL
);
"""

_KOL_A = ("id, nazwa, marka, ean, jednostka, kcal, bialko, tluszcz, wegle, blonnik, cukry, nasycone, sol, "
          "porcje, kompletnosc, popularnosc, name_norm, brand_norm, pl, nazwa_oryg, ilosc, kategoria, alkohol")

# Wiersze w kolejności „najpierw polskie, potem popularne, potem kompletne”: rowid rośnie wraz ze spadkiem
# popularności, więc FTS „ORDER BY rowid LIMIT n” (api/sources/fts-zrodlo.js) daje od razu najpopularniejsze
# trafienia bez liczenia bm25 dla setek tysięcy dopasowań.
INDEKSY = """
CREATE TABLE f.meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE f.products (
  rowid INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  nazwa TEXT NOT NULL, marka TEXT, ean TEXT, jednostka TEXT NOT NULL DEFAULT 'g',
  kcal REAL, bialko REAL, tluszcz REAL, wegle REAL, blonnik REAL, cukry REAL, nasycone REAL, sol REAL,
  porcje TEXT,
  kompletnosc REAL NOT NULL DEFAULT 0,
  popularnosc REAL NOT NULL DEFAULT 0,
  name_norm TEXT NOT NULL, brand_norm TEXT,
  pl INTEGER NOT NULL DEFAULT 0, nazwa_oryg TEXT, ilosc TEXT, kategoria TEXT, alkohol REAL
);
INSERT INTO f.products(%(k)s) SELECT %(k)s FROM products_tmp ORDER BY pl DESC, popularnosc DESC, kompletnosc DESC, rowid;
CREATE INDEX f.products_ean ON products (ean) WHERE ean IS NOT NULL;
CREATE VIRTUAL TABLE f.products_fts USING fts5(
  name_norm, brand_norm, content='products', content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2', prefix='2 3'
);
INSERT INTO f.products_fts(products_fts) VALUES('rebuild');
INSERT INTO f.products_fts(products_fts) VALUES('optimize');
""" % {"k": _KOL_A}

# klucze rekordu w importerach (angielskie, wewnętrzne) → kolumny pliku
MAPA = (
    ("id", "id"), ("name", "nazwa"), ("brand", "marka"), ("ean", "ean"), ("unit", "jednostka"),
    ("kcal", "kcal"), ("protein", "bialko"), ("fat", "tluszcz"), ("carbs", "wegle"), ("fiber", "blonnik"),
    ("sugars", "cukry"), ("sat_fat", "nasycone"), ("salt", "sol"), ("servings", "porcje"),
    ("completeness", "kompletnosc"), ("popularity", "popularnosc"), ("name_norm", "name_norm"),
    ("brand_norm", "brand_norm"), ("pl", "pl"), ("name_orig", "nazwa_oryg"), ("quantity", "ilosc"),
    ("category", "kategoria"), ("alcohol", "alkohol"),
)
KOLUMNY = tuple(k for k, _ in MAPA)
_INSERT = "INSERT OR IGNORE INTO products_tmp(%s) VALUES(%s)" % (
    ",".join(c for _, c in MAPA), ",".join("?" * len(MAPA)))


class Budowa:
    """Buduje plik <katalog>/<id>.sqlite.new, na końcu podmiana atomowa (poprzednia wersja → .prev).

    Rekordy najpierw trafiają do pliku roboczego w katalogu tymczasowym (domyślnie /var/lib/openfit/tmp),
    potem posortowane do pliku docelowego – bez VACUUM i bez podwajania pliku docelowego.
    """

    def __init__(self, katalog_zrodel, id_zrodla, katalog_tmp=None):
        self.id = id_zrodla
        self.katalog = os.path.join(katalog_zrodel, id_zrodla)
        os.makedirs(self.katalog, mode=0o750, exist_ok=True)
        self.cel = os.path.join(self.katalog, id_zrodla + ".sqlite")
        self.tmp = self.cel + ".new"
        katalog_tmp = katalog_tmp or os.environ.get("HF_TMP") or os.path.join(katalog_zrodel, "..", "tmp")
        os.makedirs(katalog_tmp, mode=0o700, exist_ok=True)
        self.robocza = os.path.join(katalog_tmp, "budowa-%s.sqlite" % id_zrodla)
        for p in (self.tmp, self.tmp + "-journal", self.robocza, self.robocza + "-journal"):
            if os.path.exists(p):
                os.remove(p)
        self.db = sqlite3.connect(self.robocza, isolation_level=None)
        self.db.executescript(SCHEMAT)
        self.db.execute("BEGIN")
        self.start = time.time()
        self.wczytane = 0
        self.dodane = 0
        self.odrzuty = {p: 0 for p in POWODY}
        self.pl = 0
        self.z_ean = 0
        self._bufor = []
        self.przyjete = 0

    def dodaj(self, rek, poliole=None):
        self.wczytane += 1
        powod = sprawdz(rek, poliole)
        if powod:
            self.odrzuty[powod] += 1
            return False
        rek["unit"] = rek.get("unit") or "g"
        rek["pl"] = 1 if rek.get("pl") else 0
        rek["popularity"] = rek.get("popularity") or 0
        if not rek.get("name_norm"):
            rek["name_norm"] = normalizuj(rek["name"])
        rek.setdefault("brand_norm", normalizuj(rek.get("brand") or ""))
        rek.setdefault("completeness", kompletnosc(rek))
        rek["servings"] = json.dumps(rek.get("servings") or [], ensure_ascii=False) \
            if not isinstance(rek.get("servings"), str) else rek["servings"]
        rek["brand_norm"] = rek["brand_norm"] or None
        for p in ("kcal", "protein", "fat", "carbs", "sugars", "sat_fat", "fiber", "salt", "alcohol"):
            rek[p] = zaokr(rek.get(p))
        self._bufor.append(tuple(rek.get(k) for k in KOLUMNY))
        if len(self._bufor) >= 20000:
            self._zrzuc()
        return True

    def _zrzuc(self):
        if not self._bufor:
            return
        self.db.executemany(_INSERT, self._bufor)
        self.przyjete += len(self._bufor)
        self._bufor = []

    def zakoncz(self, manifest):
        self._zrzuc()
        self.db.execute("COMMIT")
        self.dodane = self.db.execute("SELECT count(*) FROM products_tmp").fetchone()[0]
        self.odrzuty["duplikat_id"] += self.przyjete - self.dodane
        self.pl = self.db.execute("SELECT count(*) FROM products_tmp WHERE pl=1").fetchone()[0]
        self.z_ean = self.db.execute("SELECT count(*) FROM products_tmp WHERE ean IS NOT NULL").fetchone()[0]
        self.db.execute("ATTACH DATABASE ? AS f", (self.tmp,))
        self.db.execute("PRAGMA f.journal_mode=OFF")
        self.db.execute("PRAGMA f.synchronous=OFF")
        self.db.execute("PRAGMA f.page_size=4096")
        self.db.executescript("BEGIN;" + INDEKSY + "COMMIT;")
        czas = round(time.time() - self.start, 1)
        manifest = dict(manifest)
        manifest.update({
            "id": self.id,
            "rodzaj": "zbudowane",
            "plik": os.path.basename(self.cel),
            "schemat": WERSJA_SCHEMATU,
            "zbudowano": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "liczby": {
                "wczytane": self.wczytane, "produkty": self.dodane, "polskie": self.pl,
                "z_kodem": self.z_ean,
                "odrzucone": {k: v for k, v in self.odrzuty.items() if v},
            },
            "czas_budowy_s": czas,
            "priorytet": manifest.pop("priorytet_domyslny", 0),
        })
        for k, v in manifest.items():
            if k in ("nazwa", "wersja", "zbudowano", "id"):
                self.db.execute("INSERT INTO f.meta VALUES(?,?)", (k, str(v)))
        self.db.execute("DETACH DATABASE f")
        self.db.close()
        os.remove(self.robocza)
        os.chmod(self.tmp, 0o640)
        manifest["rozmiar_bajty"] = os.path.getsize(self.tmp)
        # podmiana atomowa: poprzednia wersja zostaje jako .prev
        if os.path.exists(self.cel):
            os.replace(self.cel, self.cel + ".prev")
        os.replace(self.tmp, self.cel)
        sciezka_m = os.path.join(self.katalog, "manifest.json")
        if os.path.exists(sciezka_m):
            os.replace(sciezka_m, sciezka_m + ".prev")
        with open(sciezka_m + ".tmp", "w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)
        os.replace(sciezka_m + ".tmp", sciezka_m)
        return manifest


def wczytaj_slownik(sciezka):
    """TSV: id <TAB> nazwa_oryginalna <TAB> nazwa_pl <TAB> sprawdzone(0/1) [<TAB> slowa_kluczowe].

    `sciezka` = np. data/slownik-pl/usda.tsv; czyta też części usda-1.tsv, usda-2.tsv… (pliki w repo dzielone
    na < 512 kB – próg strażnika danych)."""
    import glob
    baza, rozsz = os.path.splitext(sciezka)
    pliki = ([sciezka] if os.path.exists(sciezka) else []) + sorted(glob.glob(baza + "-*" + rozsz))
    slownik = {}
    for plik in pliki:
        with open(plik, encoding="utf-8") as f:
            for linia in f:
                if not linia.strip() or linia.startswith("#"):
                    continue
                cz = linia.rstrip("\n").split("\t")
                if len(cz) < 3 or cz[0] == "id":
                    continue
                slownik[cz[0]] = {
                    "pl": cz[2].strip(),
                    "sprawdzone": len(cz) > 3 and cz[3].strip() == "1",
                    "klucze": cz[4].strip() if len(cz) > 4 else "",
                }
    return slownik
