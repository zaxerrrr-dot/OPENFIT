"""USDA FoodData Central – Foundation Foods + SR Legacy (JSON) → zrodla/usda/usda.sqlite.

Licencja: CC0 1.0 (domena publiczna); USDA prosi o podanie źródła.
Polskie nazwy: data/slownik-pl/usda.tsv (id = fdcId).
"""
import json
import zipfile

from wspolne import POP_SPRAWDZONE, Budowa, normalizuj, sol_z_sodu

URL_STRONY = "https://fdc.nal.usda.gov/download-datasets"
URL_PLIKU = "https://fdc.nal.usda.gov/fdc-datasets/"

LICENCJA = {
    "nazwa": "CC0 1.0 (domena publiczna)",
    "url": "https://creativecommons.org/publicdomain/zero/1.0/",
    "atrybucja": "U.S. Department of Agriculture, Agricultural Research Service. FoodData Central "
                 "(Foundation Foods, SR Legacy). fdc.nal.usda.gov",
    "uwagi": "Polskie nazwy – tłumaczenie własne (słownik w repo).",
}

# id składników FDC
KCAL = (1008, 2047, 2048)   # Energy kcal, Atwater general, Atwater specific
KJ = (1062,)
BIALKO, TLUSZCZ = 1003, 1004
WEGLE = (1005, 1050)        # by difference, by summation
CUKRY = (2000, 1063)
BLONNIK, NASYCONE, SOD, ALKOHOL = 1079, 1258, 1093, 1018


def _wartosci(food):
    w = {}
    for fn in food.get("foodNutrients", []):
        n = fn.get("nutrient") or {}
        nid = n.get("id")
        amt = fn.get("amount")
        if amt is None:
            amt = fn.get("median")
        if nid is None or amt is None:
            continue
        if n.get("unitName") == "kJ" and nid not in KJ:
            continue
        w.setdefault(nid, float(amt))
    return w


def _pierwsza(w, ids):
    for i in ids:
        if i in w:
            return w[i]
    return None


def _porcje(food):
    wynik = []
    for p in food.get("foodPortions", [])[:6]:
        g = p.get("gramWeight")
        if not g or g <= 0 or g > 3000:
            continue
        jedn = (p.get("measureUnit") or {}).get("name") or ""
        opis = " ".join(str(x) for x in (
            ("%g" % p["amount"]) if p.get("amount") else "",
            jedn if jedn not in ("undetermined", "RACC") else "",
            p.get("modifier") or p.get("portionDescription") or "",
        ) if x).strip()
        if jedn == "RACC":
            opis = "porcja referencyjna (RACC)"
        wynik.append({"nazwa": opis[:60] or "porcja", "g": round(g, 1)})
    return wynik


def zbuduj(pliki_zip, katalog_zrodel, slownik, log=print):
    b = Budowa(katalog_zrodel, "usda")
    wersje = []
    for sciezka in pliki_zip:
        with zipfile.ZipFile(sciezka) as z:
            nazwa = [n for n in z.namelist() if n.endswith(".json")][0]
            wersje.append(nazwa.replace("FoodData_Central_", "").replace(".json", ""))
            dane = json.loads(z.read(nazwa))
        for klucz, lista in dane.items():
            typ = "Foundation" if "Foundation" in klucz else "SR Legacy"
            for food in lista:
                w = _wartosci(food)
                kcal = _pierwsza(w, KCAL)
                if kcal is None and KJ[0] in w:
                    kcal = w[KJ[0]] / 4.184
                sod = w.get(SOD)
                fid = str(food["fdcId"])
                orig = food.get("description", "").strip()
                tl = slownik.get(fid)
                nazwa_pl = tl["pl"] if tl and tl["pl"] else None
                rek = {
                    "id": fid,
                    "name": nazwa_pl or orig,
                    "name_orig": orig if nazwa_pl else None,
                    "kcal": kcal,
                    "protein": w.get(BIALKO),
                    "fat": w.get(TLUSZCZ),
                    "carbs": _pierwsza(w, WEGLE),
                    "sugars": _pierwsza(w, CUKRY),
                    "sat_fat": w.get(NASYCONE),
                    "fiber": w.get(BLONNIK),
                    "salt": sol_z_sodu(sod / 1000.0) if sod is not None else None,
                    "alcohol": w.get(ALKOHOL),
                    "servings": _porcje(food),
                    "category": ((food.get("foodCategory") or {}).get("description") or typ)[:80],
                    "pl": 1 if nazwa_pl else 0,
                    # Foundation – nowsze, dokładniejsze pomiary → lekka premia popularności
                    "popularity": (POP_SPRAWDZONE if tl and tl["sprawdzone"] else 0) + (2 if typ == "Foundation" else 1),
                }
                rek["name_norm"] = normalizuj(" ".join(
                    x for x in (rek["name"], tl["klucze"] if tl else "") if x))
                b.dodaj(rek)
    return b.zakoncz({
        "nazwa": "USDA FoodData Central (Foundation + SR Legacy)",
        "wersja": " + ".join(wersje),
        "priorytet_domyslny": 200,
        "licencja": LICENCJA,
        "pobrano_z": URL_STRONY,
        "nazwy_pl": sum(1 for v in slownik.values() if v["pl"]),
        "nazwy_pl_sprawdzone": sum(1 for v in slownik.values() if v["sprawdzone"]),
    })
