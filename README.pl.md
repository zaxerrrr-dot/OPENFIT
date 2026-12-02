<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg">
    <img src="docs/assets/hero-dark.svg" alt="OpenFIT – Twój dziennik posiłków, Twój serwer, Twoje dane" width="100%">
  </picture>
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Polski</b>
</p>

<p align="center">
  <a href="LICENSE"><img alt="Licencja: AGPL-3.0" src="https://img.shields.io/badge/licencja-AGPL--3.0-c0271f"></a>
  <img alt="PWA" src="https://img.shields.io/badge/PWA-dzia%C5%82a%20offline-5a0fc8">
  <img alt="iOS" src="https://img.shields.io/badge/iOS-15.5%2B-000000?logo=apple&logoColor=white">
  <img alt="Języki: English, Polski" src="https://img.shields.io/badge/j%C4%99zyki-EN%20%C2%B7%20PL-2f81f7">
  <img alt="Własny serwer" src="https://img.shields.io/badge/w%C5%82asny%20serwer-docker%20compose-2496ed?logo=docker&logoColor=white">
  <a href="#działa-z-opengym--plug-and-play"><img alt="Działa z openGym" src="https://img.shields.io/badge/dzia%C5%82a%20z-openGym-e5322d"></a>
</p>

# OpenFIT

**OpenFIT to dziennik posiłków na własnym serwerze.** Zapisujesz w gramach, co jesz, widzisz kalorie i makro na tle
celu, który aplikacja tłumaczy krok po kroku, skanujesz kody kreskowe, a wszystko – konta, dziennik, bazy produktów –
leży na serwerze, nad którym masz kontrolę. Instaluje się jako PWA, buduje jako aplikacja na iPhone'a z Apple
Zdrowie, działa po polsku i po angielsku i łączy się wprost z
[openGym](https://github.com/DuarteSantos8/openGym).

Bez reklam, bez subskrypcji, bez śledzenia. Dane o produktach pochodzą z otwartych baz:
Open Food Facts, USDA FoodData Central i CIQUAL.

## Zrzuty ekranu

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/pl-today.webp" width="230" alt="Dziś: pozostałe kcal, makro, woda, waga"><br><sub><b>Dziś</b> – pozostałe kcal, makro, woda</sub></td>
    <td align="center"><img src="docs/screenshots/pl-search.webp" width="230" alt="Wyniki wyszukiwania z kcal na 100 g"><br><sub><b>Wyszukiwarka</b> – kcal i makro na 100 g</sub></td>
    <td align="center"><img src="docs/screenshots/pl-scanner.webp" width="230" alt="Skaner kodów kreskowych"><br><sub><b>Skaner</b> – EAN / UPC</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/pl-product.webp" width="230" alt="Dodawanie produktu w gramach"><br><sub><b>Dodawanie</b> – najpierw gramy, porcje pod ręką</sub></td>
    <td align="center"><img src="docs/screenshots/pl-assistant.webp" width="230" alt="Asystent: napisz, co zjadłeś"><br><sub><b>Asystent</b> – napisz, co zjadłeś</sub></td>
    <td align="center"><img src="docs/screenshots/pl-history.webp" width="230" alt="Historia: kalorie w tygodniu i waga"><br><sub><b>Historia</b> – tydzień, bilans, waga</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/pl-survey.webp" width="230" alt="Ankieta na start"><br><sub><b>Ankieta</b> – minuta, można pominąć</sub></td>
    <td align="center"><img src="docs/screenshots/pl-goal-explained.webp" width="230" alt="Skąd te liczby"><br><sub><b>„Skąd te liczby”</b></sub></td>
    <td align="center"><img src="docs/screenshots/pl-opengym.webp" width="230" alt="Połącz z openGym kodem parowania"><br><sub><b>Połącz z openGym</b> – jeden kod</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/pl-desktop.webp" width="820" alt="OpenFIT na komputerze"><br>
  <sub>Ta sama aplikacja na komputerze.</sub>
</p>

<sub>Zrzuty pokazują konto demonstracyjne; produkty pochodzą z Open Food Facts (ODbL). Wersja angielska:
<a href="README.md#screenshots">README.md</a>.</sub>

## Funkcje

**Dziennik**
- Sześć posiłków w ciągu dnia, od śniadania po przekąski.
- **Gramy domyślnie** – każda lista pokazuje kcal i makro na 100 g; porcje z bazy są o jedno dotknięcie dalej.
- Szybkie kcal, woda, waga, notatka dnia, historia tygodnia z bilansem względem celu.

**Szukanie produktów**
- Szybka wyszukiwarka z poprawianiem literówek w milionach produktów; **najpierw produkty sprzedawane w Polsce**,
  potem reszta Open Food Facts, na końcu produkty generyczne (USDA, CIQUAL) z polskimi nazwami.
- **Skaner kodów kreskowych** (EAN-13, EAN-8, UPC) w przeglądarce i natywnie w aplikacji na iPhone'a.
- Własne produkty i **przepisy** składane ze składników.

**Cele, które da się sprawdzić**
- Minutowa ankieta proponuje kalorie i makro wzorem **Mifflina–St Jeora**, z poziomem aktywności i wybranym tempem –
  i pokazuje każdy krok pod „Skąd te liczby” ([opis algorytmu](docs/ALGORYTM-CELOW.md)). Minimum kcal obowiązuje zawsze.
- Osobny cel na dni treningowe; nowa propozycja, gdy zmieni się waga.

**Wszędzie**
- **PWA**: instaluje się, działa offline, synchronizuje po powrocie sieci.
- **Aplikacja iOS** (Capacitor): natywny skaner i **Apple Zdrowie** – zapisuje posiłki jako dane żywieniowe (liczby
  i nazwa posiłku), czyta wagę, energię aktywną, kroki i treningi.
- **English i Polski** – interfejs idzie za przeglądarką (polski dla przeglądarek po polsku, angielski dla
  wszystkich pozostałych), a każde konto może ustawić własny język.

**Asystent i łącznik** (oba opcjonalne)
- **Asystent tekstowy Claude**: piszesz „2 jajka i kromka chleba z masłem”, dostajesz listę produktów do
  zatwierdzenia. Kalorie i makro zawsze liczy baza, nigdy model. Wymaga własnego klucza Anthropic API.
- **Łącznik MCP dla Claude / ChatGPT**: dodajesz swój OpenFIT jako własny konektor (OAuth) i zapisujesz posiłki
  z rozmowy.

**Dla prowadzącego instancję**
- **Wiele kont** z pełną izolacją danych; rejestracja otwarta / na zaproszenia / zamknięta; passkeye.
- **Panel administratora**: konta, kody resetu, zaproszenia. Eksport i usunięcie konta dla każdego użytkownika.
- Domyślnie utwardzone: kontener API tylko do odczytu, brak publicznego API, `noindex`, ścisłe CSP, limity prób.

## Działa z openGym – plug and play

OpenFIT mówi protokołem **openNutrition** z openGym (`opennutrition.summary.v1`). Każda instancja openGym –
oficjalna, własna, fork – łączy się z nim **bez żadnych zmian w openGym**.

1. **W OpenFIT**: *Więcej → Połącz z openGym → Wygeneruj kod parowania*
   (po angielsku: *More → Connect to openGym → Generate a pairing code*).
   Kod ma 8 znaków, działa raz i wygasa po 10 minutach.
2. **W openGym**: *Settings → Integrations → Sister apps → openNutrition*
   (po polsku: *Ustawienia → Integracje → Aplikacje siostrzane → openNutrition*)
   - **openNutrition address** – adres Twojego OpenFIT, np. `https://fit.example.com/fit`
   - **Code or token** – 8-znakowy kod → **Link**
3. Gotowe. openGym pokazuje „Connected”, a dzienne odżywianie pojawia się obok treningów.

| | |
|---|---|
| **Co dostaje openGym** | Wyłącznie sumy dnia: kcal, białko, węglowodany, tłuszcz, błonnik, cele energii i białka, liczbę posiłków białkowych i okno postu. |
| **Co nigdy nie opuszcza OpenFIT** | Posiłki, nazwy produktów, kody kreskowe, waga, notatki, bazy produktów. openGym nie może ich odczytać i nie zapisuje ich u siebie. |
| **Kto czyta** | Tylko urządzenie, które wpisało kod (zostaje na nim token). Każde konto OpenFIT paruje się osobno i oddaje wyłącznie własne sumy. |
| **Rozłączenie** | W OpenFIT: *Połącz z openGym → Odwołaj* (openGym od razu pokaże „Needs attention”). W openGym: *Unlink*. |

Po stronie serwera integracja to jeden przełącznik, `INTEGRATION_ENABLED=1` (domyślny w `docker-compose.yml`). Dwie
trasy integracji przyjmują dowolny origin, nigdy ciasteczka – uprawnia kod albo token – i mają limity prób;
`INTEGRATION_ORIGINS` zawęża je do wskazanych originów. Kontrakt:
[`contract/schemas/summary.v1.schema.json`](contract/schemas/summary.v1.schema.json), testowany na niezmienionej
kopii klienta openGym.

## Szybki start

Potrzebne: Docker z wtyczką compose, Python ≥ 3.9 (budowa baz produktów) i – poza localhostem – odwrotne proxy z TLS.

```bash
git clone https://github.com/zaxerrrr-dot/OPENFIT.git openfit && cd openfit

# 1. ustawienia
cp .env.example .env && chmod 600 .env        # ustaw FIT_ORIGINS / FIT_RP_ID na swoją domenę

# 2. katalog danych (poza repozytorium; uid 1000 = użytkownik w kontenerze)
sudo mkdir -p /var/lib/openfit/dane /var/lib/openfit/zrodla /var/lib/openfit/tmp
sudo chown -R 1000:1000 /var/lib/openfit

# 3. budowa i start → http://127.0.0.1:18795/fit/
docker compose up -d --build

# 4. pierwsze konto = właściciel + administrator (pyta o hasło, min. 12 znaków)
tools/zaloz-konto.sh twojanazwa

# 5. bazy produktów (USDA i CIQUAL to minuta; Open Food Facts to ponad 1 GB pobierania
#    i 15 GB wolnego dysku na czas budowy). CIQUAL wymaga pakietu Pythona openpyxl.
sudo python3 -I tools/import/zbuduj.py --tylko usda,ciqual
sudo python3 -I tools/import/zbuduj.py --tylko off
```

API wczytuje nowe i przebudowane bazy w locie. Cotygodniowe odświeżanie: timer systemd w `tools/import/systemd/`.

**Odwrotne proxy.** Kontener web słucha na `127.0.0.1:18795` i podaje aplikację pod `/fit/`. Minimalny nginx:

```nginx
server {
  server_name fit.example.com;
  listen 443 ssl;                       # + certyfikaty
  location /fit/ {
    proxy_pass http://127.0.0.1:18795;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
  }
  # tylko przy włączonym łączniku MCP (dokumenty OAuth w korzeniu domeny):
  location /.well-known/ { proxy_pass http://127.0.0.1:18795; proxy_set_header Host $host; }
}
```

**Aplikacja na iPhone'a.** Buduje się na własnym Macu w Xcode (wystarczy darmowe Apple ID):
`./scripts/zbuduj-lokalnie.command` – zob. [docs/BUDOWA-IOS.md](docs/BUDOWA-IOS.md).

## Konfiguracja

Wszystko ustawia się w `.env` obok `docker-compose.yml`; [`.env.example`](.env.example) opisuje każdą zmienną.

| Zmienna | Do czego | Domyślnie |
|---|---|---|
| `BASE_PATH` | Podścieżka aplikacji | `/fit` |
| `OPENFIT_BIND`, `OPENFIT_PORT` | Adres i port kontenera web na hoście | `127.0.0.1`, `18795` |
| `OPENFIT_DIR` | Katalog danych na hoście (`dane/` dziennik, `zrodla/` bazy) | `/var/lib/openfit` |
| `TRUSTED_PROXY` | Proxy, którego `X-Forwarded-For` jest zaufany | `172.16.0.0/12` |
| `FIT_ORIGINS`, `FIT_RP_ID` | Publiczny origin i domena passkeyów | – |
| `FIT_PUBLIC_URL` | Adres publiczny (linki w e-mailach, łącznik MCP) | – |
| `REGISTRATION`, `INVITE_ONLY`, `FIRST_USER_WEB` | Kto może zakładać konta | otwarta |
| `LEGAL`, `LEGAL_VERSION` | Wymóg akceptacji Twojego regulaminu i polityki prywatności przy rejestracji | wył. |
| `SMTP_URL`, `MAIL_FROM` | Reset hasła e-mailem (bez tego: kod od administratora) | wył. |
| `INTEGRATION_ENABLED`, `INTEGRATION_ORIGINS` | Integracja openNutrition dla openGym | wł., dowolny origin |
| `ANTHROPIC_API_KEY` | Włącza asystenta Claude (każde konto i tak włącza go samo i ma limity) | wył. |
| `MCP_ENABLED` (+ limity `MCP_*`) | Łącznik MCP dla Claude / ChatGPT pod `<FIT_PUBLIC_URL>mcp` | wył. |

Nazwa aplikacji jest w jednym miejscu (`frontend/app.config.json`, `api/config/app.json`) – przyda się w forku.

## Architektura

```mermaid
flowchart LR
  subgraph Klienci
    PWA["Przeglądarka / PWA<br/>offline, IndexedDB"]
    IOS["Aplikacja iPhone<br/>Capacitor · skaner · Apple Zdrowie"]
    GYM["openGym<br/>dowolna instancja"]
    AI["Claude / ChatGPT<br/>łącznik MCP"]
  end
  RP["Twoje odwrotne proxy<br/>TLS"]
  subgraph compose["docker compose"]
    WEB["openfit-web<br/>nginx · statyczna PWA · CSP · limity"]
    API["openfit-api<br/>Node 24 · node:sqlite · rootfs tylko do odczytu"]
  end
  DB[("dane/<br/>konta · dziennik")]
  SRC[("zrodla/<br/>OFF · USDA · CIQUAL<br/>SQLite + FTS5")]
  EXT["Usługi opcjonalne<br/>Anthropic API · SMTP · kod kreskowy w OFF"]

  PWA --> RP
  IOS --> RP
  GYM -- "sumy dnia<br/>opennutrition.summary.v1" --> RP
  AI -- "OAuth + /mcp" --> RP
  RP --> WEB --> API
  API --> DB
  API --> SRC
  API -.-> EXT
```

- **`api/`** – Node 24 z wbudowanym SQLite, bez modułów natywnych. Kontrakt: [`api/openapi.yaml`](api/openapi.yaml)
  i schematy JSON w [`contract/`](contract/).
- **`frontend/`** – PWA w React 19 + Vite; `frontend/ios/` to powłoka Capacitora z wtyczką Apple Zdrowie w Swifcie.
- **`tools/import/`** – budowa baz produktów z otwartych zbiorów (Python, strumieniowo, filtry jakości).
- **`tests/`** – zestawy: kontrakt, bezpieczeństwo, izolacja kont, wydajność, E2E (`tests/uruchom.sh`).

Więcej: [architektura](docs/ARCHITEKTURA.md) · [źródła danych i wyszukiwarka](docs/ZRODLA-DANYCH.md) ·
[zasady danych](docs/ZASADY-DANYCH.md) · [algorytm celów](docs/ALGORYTM-CELOW.md) · [budowa iOS](docs/BUDOWA-IOS.md).

## Źródła danych i licencje

OpenFIT **nie zawiera danych o produktach**; instancja buduje własne kopie otwartych baz. Atrybucje muszą być
widoczne dla użytkowników – aplikacja pokazuje je w *Więcej → Źródła danych*.

| Źródło | Co | Licencja | Atrybucja |
|---|---|---|---|
| [Open Food Facts](https://world.openfoodfacts.org) | Produkty paczkowane z kodami kreskowymi | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (baza), [DbCL 1.0](https://opendatacommons.org/licenses/dbcl/1-0/) (zawartość) | Zawiera dane z Open Food Facts, udostępniane na licencji Open Database License (ODbL). |
| [USDA FoodData Central](https://fdc.nal.usda.gov) | Produkty generyczne (Foundation Foods, SR Legacy) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) – domena publiczna | U.S. Department of Agriculture, Agricultural Research Service. FoodData Central. |
| [CIQUAL 2025](https://ciqual.anses.fr) | Europejskie produkty generyczne | [Licence Ouverte / Open Licence 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/) | Anses. 2025. Table de composition nutritionnelle des aliments Ciqual 2025. doi:10.57745/RDMHWY |

Zeskanowany kod, którego nie ma lokalnie, jest sprawdzany w Open Food Facts jednym zapytaniem zawierającym sam kod.
Można też podłączyć własną bazę przez mały adapter ([docs/ZRODLA-DANYCH.md](docs/ZRODLA-DANYCH.md)) – za jej
licencję odpowiadasz wtedy sam.

Kod, czcionki i biblioteki innych autorów: [NOTICE.md](NOTICE.md).

## Prywatność

Dziennik posiłków to **dane o zdrowiu**. OpenFIT jest zbudowany tak, żeby zostawały tam, gdzie je położysz:

- **Własny serwer**: konta, dziennik i bazy to pliki w katalogu na Twoim serwerze. Bez telemetrii, analityki,
  cudzych skryptów i czcionek.
- **Izolacja**: każdy rekord należy do jednego konta; nic nie jest wspólne między kontami i nic nie jest publiczne
  poza stronami logowania.
- **Minimum na zewnątrz, zawsze za zgodą**: openGym dostaje sumy dnia dopiero po sparowaniu; asystent wysyła Twoje
  zdanie i nazwy pasujących produktów do Anthropic tylko wtedy, gdy operator ustawił klucz, a Ty go włączyłeś; do
  Apple Zdrowie trafiają liczby i nazwa posiłku, nigdy nazwy produktów.
- **Twoje dane są Twoje**: eksport wszystkiego i usunięcie konta z danymi – z poziomu aplikacji.
- **Logi** zawierają metodę, wzorzec trasy i status – nigdy zapytań, treści ani nazw produktów.

Otwierając instancję dla innych osób, stajesz się administratorem ich danych o zdrowiu: opublikuj własny regulamin
i politykę prywatności i włącz `LEGAL=on`, żeby rejestracja wymagała wyraźnej zgody. OpenFIT podaje szacunki dla
zdrowych dorosłych; to nie jest porada medyczna.

## Współpraca

Zgłoszenia i pull requesty są mile widziane.

```bash
cd api && npm ci && npm test                 # testy API (Node ≥ 24)
cd frontend && npm ci && npm test            # testy frontu (vitest); npm run dev:mock uruchamia interfejs bez serwera
tests/uruchom.sh szybkie                     # kontrakt + bezpieczeństwo + izolacja
tools/instaluj-hak.sh                        # strażnik przed commitem: żadnych plików danych ani sekretów
```

- Żadnych danych w repo: baz, eksportów, plików `.env`, kluczy (pilnuje tego hak przed commitem).
- Teksty interfejsu są w `frontend/src/i18n/{en,pl}/` – każdy klucz musi istnieć w obu językach (sprawdza to test).
- Komentarze w kodzie i dokumenty wewnętrzne są na razie po polsku; wkład po angielsku jest równie mile widziany.
- Aplikacja zostaje bezpłatna: bez płatnych funkcji, reklam i śledzenia.

## Licencja

OpenFIT to wolne oprogramowanie na licencji **GNU Affero General Public License v3.0** – zob. [LICENSE](LICENSE).
Jeśli udostępniasz innym zmodyfikowaną wersję, AGPL wymaga udostępnienia im jej kodu źródłowego.

OpenFIT zawiera kod przeniesiony z [openGym](https://github.com/DuarteSantos8/openGym) (AGPL-3.0, © Duarte Santos);
dane o produktach i pozostałe materiały innych autorów wymienia [NOTICE.md](NOTICE.md).
