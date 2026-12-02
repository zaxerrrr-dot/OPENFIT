"""CIQUAL 2025 (ANSES) – XLSX → zrodla/ciqual/ciqual.sqlite.

Licencja wydania 2025 potwierdzona u źródła 2.12.2026: Licence Ouverte / Etalab 2.0
(Recherche Data Gouv, doi:10.57745/RDMHWY, metadane zbioru: license = "etalab 2.0").
Nazwy angielskie z alim_<data>.xml (alim_nom_eng). Polskie: data/slownik-pl/ciqual.tsv.
Wymaga openpyxl (tylko do odczytu XLSX).
"""
import re
import xml.etree.ElementTree as ET

from wspolne import POP_SPRAWDZONE, Budowa, liczba, normalizuj

DOI = "doi:10.57745/RDMHWY"
URL = "https://entrepot.recherche.data.gouv.fr/dataset.xhtml?persistentId=" + DOI
API_PLIKI = "https://entrepot.recherche.data.gouv.fr/api/datasets/:persistentId/?persistentId=" + DOI

LICENCJA = {
    "nazwa": "Licence Ouverte / Open Licence – Etalab 2.0",
    "url": "https://spdx.org/licenses/etalab-2.0.html",
    "atrybucja": "Anses. 2025. Table de composition nutritionnelle des aliments Ciqual 2025. "
                 "https://doi.org/10.57745/RDMHWY",
    "potwierdzono": "2026-12-02, metadane zbioru w Recherche Data Gouv (" + API_PLIKI + "): "
                    "license.name = 'etalab 2.0', wersja 1.0 z 2025-11-19",
    "uwagi": "Polskie nazwy – tłumaczenie własne (słownik w repo).",
}


def nazwy_eng(plik_xml):
    wynik = {}
    for _, el in ET.iterparse(plik_xml):
        if el.tag == "ALIM":
            kod = (el.findtext("alim_code") or "").strip()
            eng = (el.findtext("alim_nom_eng") or "").strip()
            if kod:
                wynik[kod] = eng
            el.clear()
    return wynik


def _kol(naglowek, wzor):
    for i, h in enumerate(naglowek):
        if h and re.search(wzor, h.replace("\n", " "), re.I):
            return i
    raise KeyError(wzor)


def zbuduj(plik_xlsx, plik_alim_xml, katalog_zrodel, slownik, log=print):
    import openpyxl
    eng = nazwy_eng(plik_alim_xml) if plik_alim_xml else {}
    wb = openpyxl.load_workbook(plik_xlsx, read_only=True)
    ws = wb.active
    wiersze = ws.iter_rows(values_only=True)
    h = [str(x) if x is not None else "" for x in next(wiersze)]
    k = {
        "kod": h.index("alim_code"), "nazwa_fr": h.index("alim_nom_fr"),
        "grupa": h.index("alim_ssgrp_nom_fr"),
        "kcal": _kol(h, r"Energie, R.glement .* \(kcal"),
        "kcal2": _kol(h, r"Energie, N x .*\(kcal"),
        "bialko": _kol(h, r"^Prot.ines, N x facteur de Jones"),
        "wegle": _kol(h, r"^Glucides"),
        "tluszcz": _kol(h, r"^Lipides"),
        "cukry": _kol(h, r"^Sucres"),
        "blonnik": _kol(h, r"^Fibres"),
        "nasycone": _kol(h, r"^AG satur"),
        "sol": _kol(h, r"^Sel"),
        "alkohol": _kol(h, r"^Alcool"),
        "poliole": _kol(h, r"^Polyols"),
    }
    b = Budowa(katalog_zrodel, "ciqual")
    for w in wiersze:
        kod = str(w[k["kod"]] or "").strip()
        if not kod:
            continue
        fr = (w[k["nazwa_fr"]] or "").strip()
        en = eng.get(kod) or ""
        tl = slownik.get(kod)
        nazwa_pl = tl["pl"] if tl and tl["pl"] else None
        kcal = liczba(w[k["kcal"]])
        if kcal is None:
            kcal = liczba(w[k["kcal2"]])
        rek = {
            "id": kod,
            "name": nazwa_pl or en or fr,
            "name_orig": (en or fr) if nazwa_pl else (fr if en else None),
            "kcal": kcal,
            "protein": liczba(w[k["bialko"]]),
            "fat": liczba(w[k["tluszcz"]]),
            "carbs": liczba(w[k["wegle"]]),
            "sugars": liczba(w[k["cukry"]]),
            "sat_fat": liczba(w[k["nasycone"]]),
            "fiber": liczba(w[k["blonnik"]]),
            "salt": liczba(w[k["sol"]]),
            "alcohol": liczba(w[k["alkohol"]]),
            "category": (str(w[k["grupa"]] or "").replace("\n", " ")[:80] or None),
            "pl": 1 if nazwa_pl else 0,
            "popularity": (POP_SPRAWDZONE if tl and tl["sprawdzone"] else 0) + 1,
        }
        rek["name_norm"] = normalizuj(" ".join(x for x in (rek["name"], tl["klucze"] if tl else "") if x))
        b.dodaj(rek, poliole=liczba(w[k["poliole"]]))
    return b.zakoncz({
        "nazwa": "CIQUAL 2025 (ANSES)",
        "wersja": "2025 (2025-11-03, publikacja 2025-11-19)",
        "priorytet_domyslny": 300,
        "licencja": LICENCJA,
        "pobrano_z": URL,
        "nazwy_pl": sum(1 for v in slownik.values() if v["pl"]),
        "nazwy_pl_sprawdzone": sum(1 for v in slownik.values() if v["sprawdzone"]),
    })
