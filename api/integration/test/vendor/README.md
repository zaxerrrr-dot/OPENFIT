`gym/sister-nutrition.js` – kopia 1:1 pliku `frontend/src/lib/sister-nutrition.js` z Habcore Gym
(GYMFORHABORE, gałąź `next`, commit b1ef0b46e; AGPL-3.0 jak to repo). Test kontraktowy uruchamia na nim
**niezmienione** `cleanDay` / `cleanSummary` i sam proces parowania Gym (`link`, `refresh`). Pozostałe pliki
w `gym/` to zaślepki trzech importów (sieć natywna, bezpieczny magazyn, wersja offline).
Gdy dostępny jest worktree Gym (`GYM_SRC`, domyślnie `../openGym`), test sprawdza,
że funkcje odczytu w kopii są identyczne z Gym. Tylko kod – żadnych danych.
