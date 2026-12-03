# Źródła danych – darmowe bazy produktów

Ten dokument opisuje, skąd są
dane, na jakiej licencji, jak je zbudować i jak działa wyszukiwarka. **Pliki baz nigdy nie trafiają do repo, obrazów,
paczek ani logów** – leżą w `/var/lib/openfit/zrodla/` (pliki pośrednie: `/var/lib/openfit/tmp/`).

## Źródła

| id | Baza | Wersja | Licencja (sprawdzona) | Priorytet | Uwagi |
|---|---|---|---|---|---|
| `off` | Open Food Facts – pełny eksport CSV | nocny eksport (`en.openfoodfacts.org.products.csv.gz`) | ODbL 1.0 (baza), DbCL 1.0 (zawartość). Atrybucja: „Zawiera dane z Open Food Facts, na licencji Open Database License (ODbL)”. | 70 | kody kreskowe; filtry jakości; zdjęć nie pobieramy |
| `off-cache` | Open Food Facts – pojedyncze skany spoza lokalnej bazy | na bieżąco | jw. | 71 | 1 skan = 1 zapytanie API z samym kodem |
| `ciqual` | CIQUAL 2025 (ANSES) | 2025-11-03, publikacja 2025-11-19 | **Licence Ouverte / Etalab 2.0** – potwierdzone 2026-12-02 w metadanych zbioru Recherche Data Gouv (`https://entrepot.recherche.data.gouv.fr/api/datasets/:persistentId/?persistentId=doi:10.57745/RDMHWY` → `license.name = "etalab 2.0"`, `https://spdx.org/licenses/etalab-2.0.html`). Cytowanie: Anses. 2025. Table de composition nutritionnelle des aliments Ciqual 2025. doi:10.57745/RDMHWY | 50 | generyczne europejskie, polskie nazwy ze słownika; skrypt budowy przy każdym pobraniu sprawdza, czy licencja nadal brzmi „etalab” (inaczej przerywa) |
| `usda` | USDA FoodData Central – Foundation Foods + SR Legacy | Foundation 2026-10-29, SR Legacy 2018-04 | CC0 1.0 (domena publiczna), USDA prosi o podanie źródła | 40 | surowce; polskie nazwy ze słownika; Branded pomijamy |
| `wlasne` | Własne produkty (dziennik) | – | dane własne | 1000 | zawsze na górze |
| `krajowe` | (opcjonalnie) własne źródło operatora instancji podłączone adapterem – zob. „Własne źródło” | – | wg licencji danych operatora | 90 | umowne id; priorytet i grupa „polskie” już wpisane |

Nie używamy: tabel NIZP-PZH, NEVO, zbioru OpenNutrition, BLS (rezerwa), USDA Branded.

Priorytety i wagi rankingu: **jeden plik** `api/config/priorytety.json` (rejestr A czyta liczby po id źródła,
wyszukiwarka B – sekcje `ranking`, `deduplikacja`, `offApi`). Plik `/var/lib/openfit/zrodla/priorytety.json`
(jeśli istnieje) nadpisuje go bez przebudowy obrazu.

## Budowa

```bash
# jednorazowo (root): jednostka systemd z niskim priorytetem (Nice=19, IOSchedulingClass=idle, MemoryMax=2G)
sudo tools/import/instaluj-jednostke.sh
sudo systemctl start openfit-import.service      # log: journalctl -u openfit-import
# co tydzień w nocy (niedziela 03:30):
sudo systemctl enable --now openfit-import.timer

# ręcznie, bez systemd:
nice -n 19 ionice -c3 python3 -I tools/import/zbuduj.py [--tylko usda,ciqual,off] [--bez-pobierania] [--zostaw-pobrane]
```

- Jedno polecenie buduje wszystkie trzy źródła; każde osobno (błąd jednego nie blokuje pozostałych, stara wersja
  zostaje). Wynik: `/var/lib/openfit/zrodla/<id>/<id>.sqlite` + `manifest.json`; poprzednia wersja jako `*.prev`
  (podmiana atomowa `rename`, rejestr A przeładowuje źródło w locie po zmianie pliku). Raport liczb, odrzutów,
  rozmiarów i czasów: `/var/lib/openfit/zrodla/raport-budowy.json` (i w logu).
- OFF: przed pobraniem sprawdza wolne miejsce (min. 15 GB), czyta `.csv.gz` strumieniowo (bez rozpakowania na
  dysk), po budowie kasuje pobrany plik (chyba że `--zostaw-pobrane`); plik roboczy w `/var/lib/openfit/tmp`
  usuwany po budowie.
- Wymagania: Python ≥ 3.9 z `sqlite3` (FTS5) i `openpyxl` (tylko CIQUAL/XLSX). Skrypt odmawia zapisu do katalogu
  w repo.
- Pobieranie: zwykłe GET plików eksportu z ogólnym nagłówkiem `User-Agent` importera;
  bez danych użytkowników; do żadnego serwisu nic nie wysyłamy.

### Filtry jakości (plan 3.6)
Odrzut: pusta nazwa, brak kcal, brak białka/tłuszczu/węglowodanów, wartości ujemne (drobne do −1 g zerowane –
artefakt „węglowodany z różnicy”), kcal > 905 (plan mówi 900; czysty tłuszcz – smalec, oleje rybne – ma 900–902),
makro > 100 g, energia niezgodna z makro o > 20% (min. 15 kcal) – sprawdzane w trzech wariantach: bez błonnika,
z błonnikiem 2 kcal/g (UE), z węglowodanami ogółem zawierającymi błonnik (USA); pomijane przy alkoholu lub poliolach
> 0,5 g. kJ → kcal (÷ 4,184), sód → sól (× 2,5). Duplikaty id w źródle – pierwszy wygrywa.

### Wspólny schemat pliku
Tabela `products` ze schematu A (`api/sources/schema.js`) + kolumny B: `pl` (1 = sprzedawany w Polsce / ma polską
nazwę), `nazwa_oryg` (EN/FR dla USDA/CIQUAL), `ilosc`, `kategoria`, `alkohol`; FTS5 `products_fts(name_norm,
brand_norm)` z `unicode61 remove_diacritics 2` i prefiksami 2, 3. **Wiersze są zapisane w kolejności: polskie →
popularne (OFF `unique_scans_n`) → kompletne**, więc `rowid` rośnie wraz ze spadkiem popularności.

## Wyszukiwarka (`api/sources/szukaj.js`, `fts-zrodlo.js`, `normalizuj.js`, `off-cache.js`, `filtry.js`)

1. Zapytanie → normalizacja (`normalizeName` A: małe litery, bez ogonków, ł→l) → tokeny; lekki stemmer: słowo
   ≥ 5 znaków zakończone samogłoską traci ją w części prefiksowej (`pomidory` → `pomidor*`, `jajka` → `jajk*`).
2. Z każdego źródła do 300 kandydatów: `MATCH '"tok1"* "tok2"*' ORDER BY rowid LIMIT 300` – czyli najpopularniejsze
   dopasowania bez liczenia bm25 dla setek tysięcy trafień (dlatego p95 < 100 ms także na pełnym OFF).
3. Ocena: **jakość dopasowania × mnożnik grupy** (szczegóły niżej, „Ranking: grupy”). Jakość = trafność tekstowa
   (dokładne słowo 1,0 > prefiks słowa 0,8 > prefiks rdzenia 0,7; premia, gdy nazwa zaczyna się od pierwszego słowa
   zapytania – dokładnie +0,3, prefiksem +0,25 – więc „Banan” wyraźnie przed „Banane”/„Bananen”; i za zgodną kolejność; kara za długie nazwy) × kompletność × popularność (log) × mały priorytet źródła
   (`wagaPriorytetu` 0,1 – rozstrzyga tylko w obrębie grupy, np. źródło krajowe przed polskim OFF).
4. Deduplikacja w locie: po znormalizowanym EAN (UPC-A 12 → EAN-13, GTIN-14 z zerem → EAN-13) – wygrywa wyższy
   priorytet źródła; bez kodu: (nazwa_norm, marka_norm) + kcal ±5%. Przegrani → `inneZrodla`.
5. Kod kreskowy: indeks `products_ean` w każdym źródle; kilka trafień → kolejność grup (niżej), w grupie priorytet
   źródła (źródło krajowe przed OFF), reszta w `inneZrodla`; brak lokalnie → `off-cache`: najpierw
   pamięć podręczna (`/var/lib/openfit/zrodla/off-cache/cache.sqlite`), potem **jedno** zapytanie
   `GET https://world.openfoodfacts.org/api/v2/product/<kod>.json?fields=…` z nagłówkiem
   własnym `User-Agent` (bez ciasteczek, bez Referer, bez danych użytkownika).
   Równoległe skany tego samego kodu = jedno zapytanie. 404 → wpis negatywny na 7 dni; 429/5xx/timeout → nic nie
   zapisujemy (następny skan spróbuje). Produkt z API przechodzi te same filtry jakości. Brak odpytywania tekstowego.
   Logi: bez kodów i nazw.

### Szybkość i literówki (kontrakt 2.3.0)

- **Pamięć kandydatów** (`fts-zrodlo.js`): wynik `MATCH` (do 300 produktów) jest pamiętany w procesie per źródło
  (LRU 400 wyrażeń). Plik źródła jest niezmienny – po podmianie rejestr otwiera nowy czytnik z pustą pamięcią – a
  kandydaci nie zależą od konta; ocena, premia „używane przez konto” i deduplikacja liczą się dla każdego zapytania
  od nowa na kopiach obiektów. Nic nie trafia na dysk ani do logów.
- **Jednoliterowe słowo** obok dłuższych („chleb p”, „oliwa z oliwek”) nie wchodzi do `MATCH` – indeks ma prefiksy 2
  i 3 znaków, więc prefiks 1-znakowy przechodził po wszystkich słowach na tę literę (100–165 ms na pełnym OFF).
  Słowo nadal liczy się w ocenie trafności. Ranking pozostałych zapytań jest bez zmian (porównanie 286 prefiksów
  zapytań kontrolnych z `main`: 269 identycznych list, 17 różnych – wszystkie z jednoliterowym słowem).
- **Literówki**: gdy zapytanie daje mniej niż 8 wyników, każde słowo ≥ 4 liter jest porównywane ze słownikiem indeksów
  (`fts5vocab`, tabela tymczasowa – pliki zostają tylko do odczytu): kandydaci z tą samą pierwszą parą liter (także
  odwróconą), odległość Damerau–Levenshteina ≤ 1 (od 8 liter ≤ 2), co najmniej 20× częstsi niż słowo wpisane
  (słowa z własnego źródła krajowego ważą ×5, z USDA/CIQUAL ×2 – pełny OFF ma dużo cudzych literówek). Jeśli poprawione zapytanie daje
  więcej wyników, odpowiedź to `{ items, poprawione: "…" }`. Brak polskich znaków to nie literówka (normalizacja).
  Wyłączenie: `ranking.literowki: false` w `priorytety.json`.
- Pomiar pod obciążeniem (`tests/wydajnosc/wyszukiwarka.mjs --profil standard`, prawdziwe bazy, 60 s, 5 wyszukiwań/s +
  10 skanów/s): szukanie p95 **115 → 28 ms**, kod p95 **62 → 10 ms** (skany nie czekają już za wolnym wyszukiwaniem).

### Ranking: grupy „najpierw polskie”

| Grupa | Co | Mnożnik |
|---|---|---|
| 1 | własne produkty konta (źródło `wlasne`; przepisy i własne front dokłada lokalnie nad wynikami serwera) | +100 (zawsze na górze) |
| 2 | źródła z listy `polskieZawsze` (umowne `krajowe`) oraz **polskie OFF**: kolumna `pl` (import: `countries_tags` zawiera `en:poland` ALBO polski sklep w `stores` – Biedronka, Żabka, Dino, Stokrotka, Lewiatan, Polomarket…, albo sieć z dopiskiem „Polska/Poland” ALBO miejsce zakupu w Polsce w `purchase_places` – „Polska”, większe miasta) ALBO EAN z prefiksem GS1 Polska `590` (sprawdzane też w locie) | ×2,5 (z progiem trafności) |
| 3 | pozostałe OFF i źródła nieznane | ×1,0 |
| 4 | generyczne USDA, CIQUAL (tu `pl` = „polska nazwa” → dodatkowo ×1,25 względem nieprzetłumaczonych) | ×0,7 |

- **Próg trafności grupy 2**: pełne ×2,5 od trafności 0,7 (słowo zapytania na początku albo w krótkiej nazwie),
  poniżej 0,4 brak premii (dopasowanie tylko w marce, w środku bardzo długiej nazwy), pomiędzy liniowo. Skutek:
  polski produkt z przyzwoitym dopasowaniem wyprzedza nawet dokładną i popularną nazwę z grupy 3 (przykład: dokładne
  „Ketchup” 1,30 × popularność 1,3 × priorytet 0,95 ≈ 1,6 < polskie „Sos ketchup łagodny” 0,89 × 2,5 × kompletność ≈ 1,9), ale słabo
  dopasowany polski (np. tylko marka „Ketchupowo”) **nie** spada nad dobrze dopasowane z grupy 3. Grupa 4 jest
  ×0,7 – dokładna nazwa generyczna (1,3 × 0,7 × 1,25 ≈ 1,1) i tak spada pod dobre polskie, a nad słabe z grupy 3.
- Produkty używane przez konto (licznik `usage`: ostatnie/ulubione) +10 – nad resztą, pod własnymi.

#### Rynek użytkownika (język) i źródła wielorynkowe

- **Język użytkownika** = nagłówek `Accept-Language` żądania (interfejs wysyła w nim swój język) → ustawienie konta
  `jezyk` (asystent, MCP – bez nagłówka) → `jezykDomyslny` (`pl`). `ranking.grupy.rynkiJezyka[język]` = rynki, których
  produkty trafiają do grupy 2: **pl → `["pl"]`** (najpierw polskie), **en → `[]`** – bez preferencji kraju:
  nikt nie dostaje mnożnika grupy 2, decyduje trafność (dokładne słowo), kompletność i popularność; generyczne nadal ×0,7.
- **Rynek produktu**: kolumna `rynek` pliku źródła (opcjonalna; np. własne źródło z produktami z kilku krajów –
  wtedy warto zapisać wiersze rynku polskiego przed pozostałymi, bo kandydaci FTS to pierwsze 300 wg `rowid`),
  inaczej `pl` dla źródeł `polskieZawsze` i polskiego OFF (kolumna `pl` / EAN 590), inaczej nieznany.
- Produkt ze **znanego innego rynku** (przy niepustej preferencji) → grupa 3 i dodatkowo × `mnoznikObcy` 0,8 – pod
  produktami o nieznanym kraju. Nie jest ukrywany: zapytanie w jego języku („banane”) i skaner po EAN nadal go znajdują.
- Kontrola: `node tools/import/ranking-kontrola.mjs --jezyk pl|en --zapytania banan,jablko,…` (grupa 2 = polskie,
  także wg kolumny `rynek`).
- Duplikaty bez zmian: ten sam EAN w źródle krajowym i OFF → jeden wynik ze źródła krajowego (wyższy priorytet), OFF w `inneZrodla`.
- Ustawienia: `api/config/priorytety.json` → `ranking.grupy` (listy źródeł, prefiksy EAN, mnożniki, progi, premie);
  nadpisanie bez przebudowy obrazu – `/var/lib/openfit/zrodla/priorytety.json`.
- Kontrola: `node tools/import/ranking-kontrola.mjs [--bez-adapterow] [--nazwy-off]` – ile z top 10/20 to grupa 2
  dla zapytań kontrolnych i prefiksów (nazwy produktów tylko z OFF).

## Polskie nazwy (USDA, CIQUAL)
`data/slownik-pl/usda.tsv`, `data/slownik-pl/ciqual.tsv` – kolumny `id, nazwa_oryginalna, nazwa_pl, sprawdzone,
slowa_kluczowe`. Tłumaczenie maszynowe (model językowy, styl polskich tabel: rzeczownik główny, potem doprecyzowania)
+ ręczny przegląd ok. 500 najczęściej jedzonych produktów (`sprawdzone = 1`; te dostają też premię popularności,
żeby „mleko” dawało mleko krowie, a nie owcze). `slowa_kluczowe` trafiają do indeksu (synonimy potoczne), nie do
nazwy. Te pliki wolno trzymać w repo: nazwy z CC0 (USDA) i Licence Ouverte (CIQUAL). `.gitignore` ma `*.tsv` –
pliki słownika dodane wyjątkiem.

## Pomiar i testy
```bash
node tools/import/pomiar.mjs --zrodla /var/lib/openfit/zrodla    # 40 zapytań (tools/import/zapytania-pl.txt), p50/p95, kody, RSS
cd api && node --test test/sources-szukaj.test.js                 # testy jednostkowe (dane syntetyczne)
python3 -I -m unittest discover -s tools/import -p 'test_*.py'    # potok importu + zgodność normalizacji Python↔JS
```

## Własne źródło (adapter)

Poza darmowymi bazami operator instancji może podłączyć własny plik SQLite z produktami, do którego ma prawa:
katalog `<zrodla>/<id>/manifest.json` z `"rodzaj": "adapter"`, `"adapter": "<nazwa>"`, `"plik": "…"` oraz moduł
`api/sources/adapters/<nazwa>.js` (wzór: `adapters/atrapa.js` – funkcje `rows(db)` i `map(row)`). Adapter czyta obcy
plik tylko do odczytu i buduje własny indeks we wspólnym schemacie. Widoczność: `"widocznosc": "owner"` w manifeście
albo zmienna `<ID>_VISIBILITY=owner`; przekazywanie do asystenta AI: `FIT_AI_ADAPTERS` (domyślnie 1). Źródło o id
`krajowe` trafia do grupy 2 rankingu („najpierw polskie”); inne id dopisuje się w `ranking.grupy.polskieZawsze`.
