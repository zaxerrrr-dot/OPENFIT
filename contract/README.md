# Kontrakt OpenFIT

Wersja: zob. `VERSION` (semver). Każda zmiana kontraktu podnosi wersję –
„Zmiany kontraktu”. Zmiany zgodne wstecz (nowe pola opcjonalne, nowe trasy) = minor; inne = major.

- `../api/openapi.yaml` – trasy (OpenAPI 3.1); `x-agent` = kto implementuje; `x-public: true` = bez sesji.
- `schemas/*.schema.json` – JSON Schema 2020-12, jedno źródło prawdy dla rekordów.
- `examples/*.json` – przykłady (dane zmyślone); test `api/test/contract.test.js` waliduje je schematami.

Najważniejsze ustalenia:
- Nazwy pól odżywczych (po polsku, w g, energia w kcal): `kcal, bialko, tluszcz, wegle, blonnik, cukry, nasycone, sol`
  (`nutrients.schema.json`). Produkt ze źródła ma je w `na100`; wpis dziennika ma migawkę `na100` + `wartosci` (dla `grams`).
- Kolekcje synchronizowane (`diary`, `custom`, `recipes`, `targets`, `readings`, `settings`): `id` z urządzenia,
  `_ts` (ms), nagrobek `deleted: true`; `PUT {items}` scala „ostatni zapis wygrywa” per rekord; `GET ?since=` zwraca też nagrobki.
- `summary.v1.schema.json` – odpowiedź dla Habcore Gym (`opennutrition.summary.v1`), `additionalProperties: false`
  na każdym poziomie: wyłącznie dzienne liczby.
- Sesja: ciasteczko `hf_sess` (web) albo `Authorization: Bearer hfs_…` (iOS, po logowaniu z `klient: natywny`).
  Token integracji `on_…` działa WYŁĄCZNIE na `/api/v1/integration/summary`.
