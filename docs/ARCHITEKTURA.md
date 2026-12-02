# Architektura – OpenFIT

Samodzielnie hostowany dziennik żywieniowy (wiele kont). Licencja kodu: AGPL-3.0-or-later (fragmenty przeniesione
z openGym – zob. `NOTICE.md`).

```
przeglądarka (PWA) / iPhone (Capacitor)
      │  https://fit.example.com/fit/   (własne proxy TLS → 127.0.0.1:18795/fit/)
      ▼
openfit-web  (nginx: PWA pod /fit/ + proxy /fit/api → /api; noindex, CSP, limit logowania)   mem 64 MB
      │ sieć compose „openfit” (API nie ma portu na hoście)
      ▼
openfit-api  (Node 24, node:http, node:sqlite)   mem 512 MB, read-only rootfs, cap_drop ALL, uid 1000
      ├── /data/dane/dziennik.sqlite      ← <OPENFIT_DIR>/dane   (700; WAL; konta, sesje, dziennik, kolekcje)
      └── /data/zrodla/<id>/manifest.json ← <OPENFIT_DIR>/zrodla (700; pliki źródeł + indeksy adapterów)
openGym ── /api/v1/integration/summary (openNutrition, po sparowaniu kodem; INTEGRATION_ENABLED)
Claude / ChatGPT ── /mcp (łącznik MCP, OAuth; MCP_ENABLED)
```

## API (`api/`)
- `server.js` – router (wzorce `METODA /ścieżka/{param}`), polityka uwierzytelnienia per trasa: `session`
  (domyślna), `public` (tylko `/health`, `/robots.txt`, logowanie, preflight), `self` (integracja – moduł sam daje 401).
  Brak sesji → 401 **zanim** sprawdzimy, czy trasa istnieje (nieznane ścieżki też 401).
- `lib/auth.js` – hasło (scrypt, `password.js` z openGym, min. 12 znaków), passkey (`@simplewebauthn/server`), sesje
  (`hfs_…`, w bazie tylko SHA-256, 90 dni przesuwane; ciasteczko `hf_sess` HttpOnly SameSite=Strict albo
  `Authorization: Bearer` dla iOS), blokada: 10 złych haseł z rzędu → 15 min, dalej ×2 do 24 h (stan w bazie,
  przetrwa restart; passkey działa mimo blokady), limit 20 prób/min z adresu + nginx 10/min.
- `lib/collections.js` – kolekcje synchronizowane (diary, custom, recipes, targets, readings, settings): LWW po `_ts`,
  nagrobki, `GET ?since=`/`?from&to`.
- `lib/modules.js` – moduły bez dotykania `server.js`: `integration/`, `assistant/`, `mcp/`.
- `migrations/NNN_*.sql` – migracje.
- `scripts/konto.mjs` (konto), `scripts/atrapy.mjs` (dwie atrapy źródeł).

## Warstwa źródeł (`api/sources/`)
- `registry.js` – czyta `<zrodla>/<id>/manifest.json`; `rodzaj: "zbudowane"` (plik we wspólnym schemacie) albo
  `"adapter"` (cudzy plik + moduł `adapters/<adapter>.js`). Wbudowane źródło `wlasne` (własne produkty).
  Priorytety: `<zrodla>/priorytety.json` → `api/config/priorytety.json` → manifest. Przeładowanie w locie (≤ 5 s)
  po zmianie manifestu/pliku/priorytetów. Brak pliku = brak źródła, bez błędu.
- `schema.js` – wspólny schemat pliku źródła: `products` + `products_fts` (FTS5, `unicode61 remove_diacritics 2`,
  `prefix='2 3'`, kolumny `name_norm`/`brand_norm`) + `meta`. Pomocniki `createCommonSchema`, `productWriter`,
  `finishIndex`, `rowToProduct` – z nich korzysta potok importu (`tools/import`).
- `normalize.js` – `normalizeName` (małe, bez ogonków, **ł→l**), `ftsQuery` (prefiksy), `normalizeEan` (UPC-A→EAN-13).
- `adapter.js` – adapter otwiera obcy plik `readOnly`, buduje własny indeks `indeks.sqlite` obok manifestu
  (podmiana atomowa), przebudowa przy zmianie rozmiaru/mtime oryginału. Wzór: `adapters/atrapa.js`.
- `searchAll`/`barcodeAll` w `registry.js` – wersja podstawowa (kolejność wg priorytetu, deduplikacja po EAN); pełny ranking: `szukaj.js`
  (opis: `docs/ZRODLA-DANYCH.md`).

### SQLite i FTS5
Wbudowany **`node:sqlite` ma FTS5** (Node 24.21 na hoście: SQLite 3.53.4, `ENABLE_FTS5`; obraz `node:24-alpine`
24.23: SQLite 3.54.1 – sprawdzone `CREATE VIRTUAL TABLE … USING fts5`). `better-sqlite3` niepotrzebny – zero
natywnych zależności. Pliki źródeł otwierane `readOnly: true`.

## Front (`frontend/`)
React 19 + Vite + zustand. Widoki w `src/views/`, słowniki pl/en w `src/i18n/`, dane offline w IndexedDB
(wylogowanie czyści localStorage, IndexedDB i pamięć SW). `public/sw.js` nie trzyma odpowiedzi `/api/`.

## Uruchomienie
```bash
cd openfit
cp .env.example .env && docker compose up -d --build   # http://127.0.0.1:18795/fit/
docker exec openfit-api node scripts/atrapy.mjs /data/zrodla   # atrapy źródeł (do prób; prawdziwe bazy: tools/import)
tools/zaloz-konto.sh                             # pierwsze konto = właściciel (hasło interaktywnie)
cd api && npm ci && npm test                     # testy API
tools/ci.sh                                      # strażnik danych + testy
```
Passkey (WebAuthn) jest związany z `FIT_RP_ID=fit.example.com` – działa na https://fit.example.com/fit/; lokalnie
logowanie hasłem. Podścieżka: `BASE_PATH` (compose → build frontu i `FIT_BASE_PATH` API → `Path` ciasteczka).
