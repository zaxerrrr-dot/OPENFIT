"""Testy potoku importu (bez danych, bez sieci): python3 -I -m unittest discover -s tools/import -p 'test_*.py'"""
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from wspolne import Budowa, liczba, normalizuj, normalizuj_ean, sprawdz  # noqa: E402

PRZYKLADY = ["Żurek ŁÓDZKI, 500 g", "Crème brûlée", "Straße", "Øl", "  jogurt  naturalny 2% ", "Kurczak – pierś (filet)",
             "Ser żółty Gouda", "Wódka", "Ćwikła z chrzanem", "Œuf", "pâté de foie", "Ñandú"]
REPO = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


class Normalizacja(unittest.TestCase):
    def test_podstawy(self):
        self.assertEqual(normalizuj("Żurek ŁÓDZKI, 500 g"), "zurek lodzki 500 g")
        self.assertEqual(normalizuj("Ćwikła z chrzanem"), "cwikla z chrzanem")
        self.assertEqual(normalizuj(""), "")

    def test_zgodnosc_z_js(self):
        """Ta sama normalizacja w Pythonie (import) i JS (zapytania) – inaczej wyszukiwarka gubi trafienia."""
        skrypt = ("import('%s/api/sources/normalize.js').then(m => console.log(JSON.stringify(%s.map(m.normalizeName))))"
                  % (REPO, json.dumps(PRZYKLADY, ensure_ascii=False)))
        try:
            wyj = subprocess.run(["node", "-e", skrypt], capture_output=True, text=True, timeout=30, check=True).stdout
        except (OSError, subprocess.CalledProcessError) as e:
            self.skipTest("node niedostępny: %s" % e)
        self.assertEqual(json.loads(wyj), [normalizuj(p) for p in PRZYKLADY])

    def test_ean(self):
        self.assertEqual(normalizuj_ean("012345678905"), "0012345678905")
        self.assertEqual(normalizuj_ean("00012345678905"), "0012345678905")
        self.assertEqual(normalizuj_ean("5900000000015"), "5900000000015")
        self.assertIsNone(normalizuj_ean("123"))
        self.assertIsNone(normalizuj_ean(""))


class Filtry(unittest.TestCase):
    def test_liczby(self):
        self.assertEqual(liczba("1,5"), 1.5)
        self.assertEqual(liczba("< 0,5"), 0.5)
        self.assertEqual(liczba("traces"), 0.0)
        self.assertIsNone(liczba("-"))
        self.assertIsNone(liczba("nan"))

    def test_sprawdz(self):
        self.assertIsNone(sprawdz({"name": "x", "kcal": 100, "protein": 5, "fat": 5, "carbs": 10}))
        self.assertEqual(sprawdz({"name": "x", "kcal": 950, "protein": 0, "fat": 100, "carbs": 0}), "kcal_ponad_900")
        self.assertIsNone(sprawdz({"name": "smalec", "kcal": 902, "protein": 0, "fat": 100, "carbs": 0}))
        self.assertEqual(sprawdz({"name": "x", "kcal": 400, "protein": 1, "fat": 1, "carbs": 10}), "energia_niezgodna")
        self.assertIsNone(sprawdz({"name": "piwo", "kcal": 43, "protein": .5, "fat": 0, "carbs": 3.6, "alcohol": 4}))
        # USA: węglowodany ogółem zawierają błonnik (cynamon)
        self.assertIsNone(sprawdz({"name": "c", "kcal": 247, "protein": 4, "fat": 1.2, "carbs": 80.6, "fiber": 53.1}))
        self.assertEqual(sprawdz({"name": "x", "kcal": 10}), "brak_makro")
        self.assertEqual(sprawdz({"name": " ", "kcal": 10, "protein": 0, "fat": 0, "carbs": 2.5}), "brak_nazwy")


class BudowaPliku(unittest.TestCase):
    def test_plik_manifest_kolejnosc(self):
        with tempfile.TemporaryDirectory() as d:
            b = Budowa(os.path.join(d, "zrodla"), "test", katalog_tmp=os.path.join(d, "tmp"))
            b.dodaj({"id": "1", "name": "Mleko rzadkie", "kcal": 50, "protein": 3, "fat": 2, "carbs": 5, "popularity": 1})
            b.dodaj({"id": "2", "name": "Mleko popularne", "kcal": 50, "protein": 3, "fat": 2, "carbs": 5,
                     "popularity": 100, "pl": 1, "ean": "5900000000015", "servings": [{"nazwa": "szklanka", "g": 250}]})
            b.dodaj({"id": "3", "name": "Zły", "kcal": 999, "protein": 0, "fat": 100, "carbs": 0})
            b.dodaj({"id": "2", "name": "Duplikat", "kcal": 50, "protein": 3, "fat": 2, "carbs": 5})
            m = b.zakoncz({"nazwa": "Test", "wersja": "1", "priorytet_domyslny": 10, "licencja": {"nazwa": "x"}})
            self.assertEqual(m["liczby"]["produkty"], 2)
            self.assertEqual(m["liczby"]["odrzucone"], {"kcal_ponad_900": 1, "duplikat_id": 1})
            self.assertEqual(m["priorytet"], 10)
            self.assertEqual(m["rodzaj"], "zbudowane")
            db = sqlite3.connect(os.path.join(d, "zrodla", "test", "test.sqlite"))
            wiersze = db.execute("SELECT rowid, id FROM products ORDER BY rowid").fetchall()
            self.assertEqual(wiersze, [(1, "2"), (2, "1")])  # popularne (i polskie) pierwsze
            fts = db.execute("SELECT rowid FROM products_fts WHERE products_fts MATCH '\"mlek\"*' ORDER BY rowid").fetchall()
            self.assertEqual(fts, [(1,), (2,)])
            self.assertFalse(os.listdir(os.path.join(d, "tmp")))  # plik roboczy usunięty


class PolskieOff(unittest.TestCase):
    """Grupa 2 rankingu: OFF „polski” = kraj en:poland ALBO EAN 590 ALBO polski sklep / miejsce zakupu."""

    def test_powody(self):
        import off
        self.assertEqual(off.powody_pl("en:germany,en:poland", None, "", ""), {"kraj"})
        self.assertEqual(off.powody_pl("en:germany", "5901234123457", "", ""), {"ean590"})
        self.assertEqual(off.powody_pl("", "4001234123457", "Biedronka", ""), {"sklep"})
        self.assertEqual(off.powody_pl("", None, "Żabka, Lidl", ""), {"sklep"})
        self.assertEqual(off.powody_pl("", None, "Lidl Polska", ""), {"sklep"})
        self.assertEqual(off.powody_pl("", None, "", "Kraków, Polska"), {"miejsce"})
        self.assertEqual(off.powody_pl("", None, "", "Łódź"), {"miejsce"})
        # sieci międzynarodowe bez dopisku „Polska” i obce miasta – nie
        self.assertEqual(off.powody_pl("en:germany", "4001234123457", "Lidl, Kaufland", "Berlin"), set())
        self.assertEqual(off.powody_pl("en:france", "3001234123457", "Carrefour", "Paris"), set())
        # „dino” tylko jako całe słowo sklepu
        self.assertEqual(off.powody_pl("", None, "Dinosaur shop", ""), set())


if __name__ == "__main__":
    unittest.main()
