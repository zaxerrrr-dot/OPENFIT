"""Open Food Facts – pełny eksport CSV (tab, gzip) → zrodla/off/off.sqlite.

Czyta strumieniowo z pliku .csv.gz (bez rozpakowania na dysk).
Licencja: ODbL 1.0 (baza), DbCL 1.0 (zawartość) – atrybucja w manifeście.
"""
import csv
import gzip
import io
import re
import sys

from wspolne import Budowa, liczba, normalizuj, normalizuj_ean, kompletnosc, sol_z_sodu

URL = "https://static.openfoodfacts.org/data/en.openfoodfacts.org.products.csv.gz"

LICENCJA = {
    "nazwa": "ODbL 1.0 (baza), DbCL 1.0 (zawartość)",
    "url": "https://opendatacommons.org/licenses/odbl/1-0/",
    "atrybucja": "Zawiera dane z Open Food Facts (https://world.openfoodfacts.org), "
                 "na licencji Open Database License (ODbL).",
    "uwagi": "Przy publicznym udostępnieniu zmodyfikowanej bazy – share-alike. "
             "Niczego nie wysyłamy do OFF automatycznie.",
}


_PLYN = re.compile(r"\d\s*(ml|cl|dl|l|ltr|litr\w*)\b", re.I)


def _pierwsza(tekst):
    if not tekst:
        return None
    t = tekst.split(",")[0].strip()
    return t or None


# „Polski” produkt OFF (grupa 2 rankingu, docs/ZRODLA-DANYCH.md): sprzedawany w Polsce (countries_tags en:poland)
# ALBO kod GS1 Polska (EAN z prefiksem 590) ALBO sklep / miejsce zakupu w Polsce (pola stores, purchase_places).
# Sieci międzynarodowe (Lidl, Kaufland, Carrefour…) liczą się tylko z dopiskiem „Polska”/„Poland” – inaczej
# łapałyby produkty niemieckie czy francuskie.
SIECI_PL = ("biedronka", "zabka", "dino", "stokrotka", "lewiatan", "polomarket", "topaz", "groszek",
            "delikatesy centrum", "spolem", "frisco", "chata polska", "freshmarket", "eurocash", "odido",
            "piotr i pawel", "aldik", "duzy ben")
SLOWA_PL = ("polska", "poland", "pologne", "polen", "polonia", "pl")
MIASTA_PL = ("warszawa", "warsaw", "krakow", "wroclaw", "poznan", "gdansk", "gdynia", "sopot", "lodz", "szczecin",
             "lublin", "katowice", "bialystok", "bydgoszcz", "torun", "rzeszow", "kielce", "olsztyn", "opole",
             "gliwice", "czestochowa", "radom", "sosnowiec", "zielona gora", "bielsko biala", "koszalin")
_RE_SIEC = re.compile(r"(?:^| )(?:%s)(?: |$)" % "|".join(re.escape(x) for x in SIECI_PL))
_RE_SLOWO = re.compile(r"(?:^| )(?:%s)(?: |$)" % "|".join(re.escape(x) for x in SLOWA_PL))
_RE_MIASTO = re.compile(r"(?:^| )(?:%s)(?: |$)" % "|".join(re.escape(x) for x in MIASTA_PL))


def powody_pl(kraje, ean, sklepy, miejsca):
    """Zbiór powodów uznania produktu za polski: 'kraj', 'ean590', 'sklep', 'miejsce' (pusty = niepolski)."""
    p = set()
    if "en:poland" in (kraje or ""):
        p.add("kraj")
    if ean and ean.startswith("590"):
        p.add("ean590")
    s = normalizuj(sklepy)
    if s and (_RE_SIEC.search(s) or _RE_SLOWO.search(s)):
        p.add("sklep")
    m = normalizuj(miejsca)
    if m and (_RE_SLOWO.search(m) or _RE_MIASTO.search(m)):
        p.add("miejsce")
    return p


def zbuduj(plik_csv_gz, katalog_zrodel, wersja=None, log=print):
    csv.field_size_limit(sys.maxsize)
    b = Budowa(katalog_zrodel, "off")
    with gzip.open(plik_csv_gz, "rb") as gz:
        tekst = io.TextIOWrapper(gz, encoding="utf-8", errors="replace", newline="")
        r = csv.reader(tekst, delimiter="\t", quoting=csv.QUOTE_NONE)
        nagl = next(r)
        ix = {n: i for i, n in enumerate(nagl)}
        n_kol = len(nagl)

        def g(w, nazwa):
            i = ix.get(nazwa)
            if i is None or i >= len(w):
                return ""
            return w[i]

        bledne_wiersze = 0
        pl_powody = {"kraj": 0, "ean590": 0, "sklep": 0, "miejsce": 0, "tylko_ean590": 0, "tylko_sklep_miejsce": 0}
        for nr, w in enumerate(r, 1):
            if len(w) != n_kol:
                bledne_wiersze += 1
                if len(w) < ix["proteins_100g"]:
                    continue
            nazwa = (g(w, "product_name") or g(w, "generic_name") or g(w, "abbreviated_product_name")).strip()
            kcal = liczba(g(w, "energy-kcal_100g"))
            if kcal is None:
                kj = liczba(g(w, "energy-kj_100g"))
                if kj is None:
                    kj = liczba(g(w, "energy_100g"))
                kcal = None if kj is None else kj / 4.184
            sol = liczba(g(w, "salt_100g"))
            if sol is None:
                sol = sol_z_sodu(liczba(g(w, "sodium_100g")))
            kod = g(w, "code").strip()
            marka = _pierwsza(g(w, "brands"))
            kraje = g(w, "countries_tags")
            ean = normalizuj_ean(kod)
            powody = powody_pl(kraje, ean, g(w, "stores"), g(w, "purchase_places"))
            rek = {
                "id": kod,
                "name": nazwa[:300],
                "brand": marka[:120] if marka else None,
                "ean": ean,
                "kcal": kcal,
                "protein": liczba(g(w, "proteins_100g")),
                "fat": liczba(g(w, "fat_100g")),
                "carbs": liczba(g(w, "carbohydrates_100g")),
                "sugars": liczba(g(w, "sugars_100g")),
                "sat_fat": liczba(g(w, "saturated-fat_100g")),
                "fiber": liczba(g(w, "fiber_100g")),
                "salt": sol,
                "alcohol": liczba(g(w, "alcohol_100g")),
                "quantity": (g(w, "quantity").strip()[:60] or None),
                "unit": "ml" if _PLYN.search(g(w, "quantity")) else "g",
                "category": (g(w, "main_category_en").strip()[:80] or None),
                "popularity": int(liczba(g(w, "unique_scans_n")) or 0),
                "pl": 1 if powody else 0,
            }
            if not kod:
                rek["name"] = ""
            porcja_g = liczba(g(w, "serving_quantity"))
            if porcja_g and 0 < porcja_g <= 2000:
                opis = g(w, "serving_size").strip()[:60] or "porcja"
                rek["servings"] = [{"nazwa": opis, "g": round(porcja_g, 1)}]
            wl = kompletnosc(rek)
            off_k = liczba(g(w, "completeness"))
            rek["completeness"] = round(0.5 * wl + 0.5 * min(1.0, off_k or 0.0), 3)
            rek["name_norm"] = normalizuj(rek["name"])
            if b.dodaj(rek, poliole=liczba(g(w, "polyols_100g"))) and powody:
                for x in powody:
                    pl_powody[x] += 1
                if "kraj" not in powody:
                    pl_powody["tylko_ean590" if powody == {"ean590"} else "tylko_sklep_miejsce"] += 1
            if nr % 500000 == 0:
                log("off: %d wierszy, %d przyjętych" % (nr, b.przyjete + len(b._bufor)))
    log("off: wiersze z nietypową liczbą kolumn: %d" % bledne_wiersze)
    log("off: polskie wg powodu (przed usunięciem duplikatów id): %s" % pl_powody)
    return b.zakoncz({
        "nazwa": "Open Food Facts",
        "wersja": wersja or "eksport CSV",
        "priorytet_domyslny": 500,
        "licencja": LICENCJA,
        "pobrano_z": URL,
        "uwagi": {"wiersze_z_nietypowa_liczba_kolumn": bledne_wiersze, "polskie_wg_powodu": pl_powody},
    })
