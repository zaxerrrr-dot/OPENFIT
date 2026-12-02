# Zasady danych – OpenFIT

OpenFIT przechowuje dane o zdrowiu (dziennik posiłków, waga, cele). Te zasady obowiązują każdą zmianę w kodzie.

## Twarde warunki
1. **Bez komercji w aplikacji:** OpenFIT jest bezpłatny – bez płatnych funkcji, subskrypcji, zakupów, reklam,
   sprzedaży danych (pilnuje tego bramka `tests/bramka-danych/bramka.mjs`, krok 9).
2. **Izolacja kont:** każdy rekord danych ma `user_id`; każde zapytanie do dziennika, kolekcji, eksportu, liczników,
   tokenów i ustawień asystenta filtruje po koncie z sesji. Test: `api/test/konta.test.js`. Nowe tabele z danymi
   użytkownika – zawsze z `user_id … REFERENCES users(id) ON DELETE CASCADE` (usunięcie konta usuwa wszystko).
3. **Nic publicznego poza wejściem:** publiczne są tylko `/health`, `/robots.txt`, `GET /api/auth/config` i trasy
   logowania/rejestracji/resetu (lista pilnowana testem `auth-401`). Reszta → 401 bez treści. Brak publicznego API,
   brak indeksowania (noindex), brak udostępniania danych między kontami.
4. **Dane nigdy w repo, obrazach dockera, paczkach, logach.** Kod – tak; pliki baz, dziennik, kopie – nigdy.
5. **Własne źródła danych (adaptery):** jeśli operator instancji podłącza własną bazę produktów, odpowiada za jej
   licencję. Rejestr źródeł ma pole `widocznosc` (`all` – domyślnie; `owner` – tylko konto właściciela), a przełącznik
   `FIT_AI_ADAPTERS=0` wyłącza przekazywanie rekordów takich źródeł do asystenta AI.
6. **Dane o zdrowiu:** operator instancji, która przyjmuje konta innych osób, potrzebuje własnego regulaminu
   i polityki prywatności z wyraźną zgodą (art. 9 RODO). `LEGAL=on` włącza wymaganie akceptacji przy rejestracji.

## Gdzie dane mogą, a gdzie nie mogą się znaleźć

| Miejsce | Wolno? |
|---|---|
| Serwer instancji: pliki baz produktów, indeksy adapterów, dziennik (katalog danych poza repo) | Tak |
| Telefon/przeglądarka użytkownika: jego dziennik, migawki, wyniki wyszukiwania po zalogowaniu | Tak (tylko jego dane) |
| Inne konto | **Nigdy** cudze dane z dziennika; produkty z baz – tak (widoczność `all`) |
| Apple Health użytkownika | Tylko liczby i nazwa posiłku („Obiad”), bez nazw produktów |
| Dostawca AI (Claude; tylko gdy operator ustawi klucz, a konto włączy asystenta) | Tekst użytkownika + wyniki wyszukiwania potrzebne do dopasowania (nazwa, marka, wartości na 100 g) |
| openGym / aplikacje siostrzane | Nic bez parowania; po parowaniu – tylko dzienne sumy (`opennutrition.summary.v1`) |
| Open Food Facts | Tylko sam kod kreskowy przy skanie produktu spoza lokalnej bazy |
| Repozytorium (cała historia), obrazy dockera, artefakty, logi, zrzuty błędów | **Nie** |
| Reklamodawcy, płatne usługi, sprzedaż danych | **Nie** |

## Zabezpieczenia w kodzie
- `.gitignore`, `.dockerignore`, hak przed commitem `.githooks/pre-commit` → `tools/sprawdz-dane.sh --staged`
  (odrzuca `.sqlite/.db/.parquet`, pliki z nagłówkiem SQLite pod dowolną nazwą, katalogi `dane/ zrodla/ kopie/`,
  `.env`, pliki danych > 512 kB, sekrety w treści). Włączenie: `tools/instaluj-hak.sh`. Lokalne CI: `tools/ci.sh`.
- Logi API: tylko metoda + **wzorzec** trasy + status + czas; nginx bez `?q=`. Maile: tylko nazwa konta, kod, link.
- Hasła: scrypt, min. 12 znaków, lista popularnych; kody resetu i tokeny – tylko SHA-256; sesje 90 dni.
- Atrapa źródła-adaptera ma w nazwach znacznik **`QXATRAPA`** – testy wycieku; literał nie trafia do obrazu.
- Sekrety (klucz Anthropic, SMTP) wyłącznie w pliku `.env` instancji (chmod 600), nigdy w repo.
