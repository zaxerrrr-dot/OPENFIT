#!/usr/bin/env python3
"""OpenFIT – budowa darmowych źródeł danych (OFF, USDA, CIQUAL) jednym poleceniem.

    nice -n 19 ionice -c3 python3 -I tools/import/zbuduj.py [--zrodla DIR] [--tmp DIR] [--tylko off,usda,ciqual]
                                                         [--bez-pobierania] [--zostaw-pobrane]

Wynik: <zrodla>/<id>/<id>.sqlite + manifest.json (podmiana atomowa, poprzednia wersja jako *.prev),
raport <zrodla>/raport-budowy.json. Pliki baz NIGDY do repo. Pobieranie: ogólny nagłówek klienta, bez danych
właściciela; nic nie jest wysyłane do serwisów (tylko GET plików eksportu).
Domyślne katalogi: /var/lib/openfit/zrodla i /var/lib/openfit/tmp (zmienne HF_ZRODLA / HF_TMP).
"""
import argparse
import fcntl
import json
import os
import re
import shutil
import sys
import time
import urllib.request

TU = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, TU)

import ciqual  # noqa: E402
import off  # noqa: E402
import usda  # noqa: E402
from wspolne import wczytaj_slownik  # noqa: E402

UA = "Mozilla/5.0 (compatible; food-data-import/1.0; non-commercial)"
SLOWNIK = os.path.normpath(os.path.join(TU, "..", "..", "data", "slownik-pl"))
MIN_WOLNE_GB_OFF = 15  # pełny OFF: ~1,5 GB pobrane + ~3 GB robocze + plik wynikowy + .prev


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def pobierz(url, cel):
    """GET do pliku (.part → rename). Zwraca ścieżkę. Bez ciasteczek, bez danych właściciela."""
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=120) as r, open(cel + ".part", "wb") as f:
        shutil.copyfileobj(r, f, 1 << 20)
    os.replace(cel + ".part", cel)
    return cel


def pobierz_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def wolne_gb(sciezka):
    s = os.statvfs(sciezka)
    return s.f_bavail * s.f_frsize / 1e9


# ---------------------------------------------------------------- źródła
def krok_off(a, raport):
    katalog = os.path.join(a.tmp, "off")
    os.makedirs(katalog, exist_ok=True)
    plik = os.path.join(katalog, "off.csv.gz")
    if not a.bez_pobierania:
        wolne = wolne_gb(a.tmp)
        if wolne < MIN_WOLNE_GB_OFF:
            raise RuntimeError("za mało miejsca na dysku: %.1f GB wolne < %d GB" % (wolne, MIN_WOLNE_GB_OFF))
        log("off: pobieram pełny eksport CSV")
        pobierz(off.URL, plik)
    wersja = time.strftime("eksport CSV z %Y-%m-%d", time.localtime(os.path.getmtime(plik)))
    m = off.zbuduj(plik, a.zrodla, wersja=wersja, log=log)
    if not a.zostaw_pobrane:
        os.remove(plik)
    raport["off"] = m


def _usda_najnowsze():
    req = urllib.request.Request(usda.URL_STRONY, headers={"User-Agent": UA})
    html = urllib.request.urlopen(req, timeout=60).read().decode("utf-8", "replace")
    pliki = sorted(set(re.findall(r"FoodData_Central_foundation_food_json_[\d-]+\.zip", html)))
    if not pliki:
        raise RuntimeError("usda: nie znalazłem pliku Foundation na stronie pobierania")
    return [pliki[-1], "FoodData_Central_sr_legacy_food_json_2018-04.zip"]


def krok_usda(a, raport):
    katalog = os.path.join(a.tmp, "usda")
    os.makedirs(katalog, exist_ok=True)
    if a.bez_pobierania:
        nazwy = sorted(f for f in os.listdir(katalog) if f.endswith(".zip"))
    else:
        nazwy = _usda_najnowsze()
        for n in nazwy:
            if not os.path.exists(os.path.join(katalog, n)):
                log("usda: pobieram", n)
                pobierz(usda.URL_PLIKU + n, os.path.join(katalog, n))
    slownik = wczytaj_slownik(os.path.join(SLOWNIK, "usda.tsv"))
    raport["usda"] = usda.zbuduj([os.path.join(katalog, n) for n in nazwy], a.zrodla, slownik, log=log)


def krok_ciqual(a, raport):
    katalog = os.path.join(a.tmp, "ciqual")
    os.makedirs(katalog, exist_ok=True)
    xlsx, xml = os.path.join(katalog, "ciqual.xlsx"), os.path.join(katalog, "alim.xml")
    licencja = None
    if not a.bez_pobierania:
        meta = pobierz_json(ciqual.API_PLIKI)["data"]["latestVersion"]
        licencja = meta.get("license") or {}
        if "etalab" not in (licencja.get("name") or "").lower():
            raise RuntimeError("ciqual: licencja zbioru zmieniła się (%r) – sprawdź ręcznie" % licencja)
        pliki = {f["dataFile"]["filename"]: f["dataFile"]["id"] for f in meta["files"]}
        n_xlsx = [n for n in pliki if n.endswith(".xlsx")]
        n_xml = [n for n in pliki if n.startswith("alim_") and n.endswith(".xml")]
        if not n_xlsx or not n_xml:
            raise RuntimeError("ciqual: brak pliku XLSX/alim XML w zbiorze")
        for nazwa, cel in ((n_xlsx[0], xlsx), (n_xml[0], xml)):
            log("ciqual: pobieram", nazwa)
            pobierz("https://entrepot.recherche.data.gouv.fr/api/access/datafile/%s" % pliki[nazwa], cel)
    slownik = wczytaj_slownik(os.path.join(SLOWNIK, "ciqual.tsv"))
    m = ciqual.zbuduj(xlsx, xml, a.zrodla, slownik, log=log)
    if licencja:
        m.setdefault("licencja_sprawdzona_przy_budowie", {"nazwa": licencja.get("name"), "uri": licencja.get("uri"),
                                                         "data": time.strftime("%Y-%m-%d")})
        with open(os.path.join(a.zrodla, "ciqual", "manifest.json"), "w", encoding="utf-8") as f:
            json.dump(m, f, ensure_ascii=False, indent=2)
    raport["ciqual"] = m


KROKI = {"usda": krok_usda, "ciqual": krok_ciqual, "off": krok_off}


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--zrodla", default=os.environ.get("HF_ZRODLA", "/var/lib/openfit/zrodla"))
    p.add_argument("--tmp", default=os.environ.get("HF_TMP", "/var/lib/openfit/tmp"))
    p.add_argument("--tylko", default="usda,ciqual,off")
    p.add_argument("--bez-pobierania", action="store_true", help="użyj plików już leżących w --tmp")
    p.add_argument("--zostaw-pobrane", action="store_true", help="nie kasuj eksportu OFF po budowie")
    a = p.parse_args()
    a.zrodla, a.tmp = os.path.abspath(a.zrodla), os.path.abspath(a.tmp)
    if os.path.commonpath([a.zrodla, os.path.abspath(os.path.join(TU, "..", ".."))]) == \
            os.path.abspath(os.path.join(TU, "..", "..")):
        sys.exit("odmawiam: katalog źródeł wewnątrz repo (dane nigdy do repo)")
    os.makedirs(a.zrodla, mode=0o750, exist_ok=True)
    os.makedirs(a.tmp, mode=0o700, exist_ok=True)
    os.environ["HF_TMP"] = a.tmp
    blokada = open(os.path.join(a.tmp, "zbuduj.lock"), "w")
    try:
        fcntl.flock(blokada, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        sys.exit("inna budowa już trwa")

    raport, bledy, start = {}, {}, time.time()
    for id_ in [x.strip() for x in a.tylko.split(",") if x.strip()]:
        if id_ not in KROKI:
            sys.exit("nieznane źródło: %s" % id_)
        log("== %s ==" % id_)
        t = time.time()
        try:
            KROKI[id_](a, raport)
            m = raport[id_]
            log("%s: %d produktów (polskie: %d, z kodem: %d), odrzucone: %s, %.1f MB, %.0f s" % (
                id_, m["liczby"]["produkty"], m["liczby"]["polskie"], m["liczby"]["z_kodem"],
                json.dumps(m["liczby"]["odrzucone"], ensure_ascii=False), m["rozmiar_bajty"] / 1e6, time.time() - t))
        except Exception as e:  # jedno źródło nie blokuje pozostałych; stara wersja pliku zostaje
            bledy[id_] = "%s: %s" % (type(e).__name__, e)
            log("%s: BŁĄD – %s (poprzednia wersja zostaje)" % (id_, bledy[id_]))
    # pliki mają należeć do właściciela katalogu źródeł (kontener openfit-api działa jako uid 1000)
    st = os.stat(a.zrodla)
    for id_ in raport:
        for kor, _, pliki in os.walk(os.path.join(a.zrodla, id_)):
            for x in [kor] + [os.path.join(kor, f) for f in pliki]:
                try:
                    os.chown(x, st.st_uid, st.st_gid)
                except OSError:
                    pass
    wynik = {
        "zakonczono": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "czas_s": round(time.time() - start, 1),
        "zrodla": {k: {"liczby": v["liczby"], "rozmiar_bajty": v["rozmiar_bajty"], "czas_budowy_s": v["czas_budowy_s"],
                       "wersja": v.get("wersja")} for k, v in raport.items()},
        "bledy": bledy,
        "wolne_gb_po": round(wolne_gb(a.zrodla), 1),
    }
    with open(os.path.join(a.zrodla, "raport-budowy.json"), "w", encoding="utf-8") as f:
        json.dump(wynik, f, ensure_ascii=False, indent=2)
    log("gotowe w %.0f s; raport: %s" % (wynik["czas_s"], os.path.join(a.zrodla, "raport-budowy.json")))
    sys.exit(1 if bledy else 0)


if __name__ == "__main__":
    main()
