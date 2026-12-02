# Algorytm celu kcal i makro (OpenFIT)

Kod: `frontend/src/lib/algorytm-celow.js` (czyste funkcje, bez interfejsu), testy: `frontend/src/lib/algorytm-celow.test.js`
(`cd frontend && npm test`). Interfejs: `frontend/src/views/Profile.jsx` (ankieta na start, „Profil i cel”, propozycja po
zmianie wagi). Wynik jest **zawsze propozycją** – cel zmienia się dopiero po „Zatwierdź”; ręczna edycja celu (`#/cele`,
z „makro z kcal” i proporcjonalnym „Wyrównaj”) działa jak dotąd. To szacunek ze wzorów populacyjnych dla dorosłych,
nie porada medyczna – tak też mówi interfejs.

## 1. Dane wejściowe (profil konta)

Rekord `profil` w kolekcji `settings` konta (kontrakt 2.3.0, `contract/schemas/profile.schema.json`; serwer sprawdza
kształt i zakresy; dane o zdrowiu – tylko w koncie, nie idą do asystenta, łącznika MCP ani integracji).

| Pole | Wartości | Do czego |
|---|---|---|
| `plec` | `k` / `m` | wariant wzoru BMR, minimum kcal, udział i minimum tłuszczu |
| `rokUrodzenia` | rok | wiek = bieżący rok − rok urodzenia (13–100 lat) |
| `wzrost` | cm (120–230) | BMR, BMI |
| `waga` | kg (30–300) | waga początkowa; do obliczeń brany jest **ostatni pomiar wagi**, a gdy go nie ma – ta |
| `praca` | `siedzaca` / `stojaca` / `fizyczna` | współczynnik aktywności |
| `treningi` | liczba w tygodniu (0, 2, 4, 6, 7 = „0”, „1–2”, „3–4”, „5–6”, „7+”) | współczynnik aktywności, białko |
| `cel` | `schudnac` / `utrzymac` / `przytyc` | deficyt / nadwyżka |
| `tempo` | 0,25 / 0,5 / 0,75 kg na tydzień | wielkość deficytu / nadwyżki |
| `wagaDocelowa` | kg, opcjonalnie | masa odniesienia przy dużej nadwadze, uwagi |
| `wagaObliczen`, `odlozonoPrzy` | kg (ustawia aplikacja) | propozycja przeliczenia po zmianie wagi |

## 2. Wzory

**BMR (Mifflin–St Jeor):** `10 × waga + 6,25 × wzrost − 5 × wiek + s`, gdzie `s = +5` (M) albo `−161` (K).

**Współczynnik aktywności (PAL), 1,2–1,9:** praca siedząca 1,2 · stojąca / w ruchu 1,35 · fizyczna 1,5, plus treningi:
0 → +0 · 1–2 → +0,1 · 3–4 → +0,2 · 5–6 → +0,3 · 7+ → +0,4. Siatka jest celowo ostrożniejsza od tabel „1,375 / 1,55 /
1,725” – te zwykle zawyżają wydatek osób z pracą siedzącą.

**TDEE** = BMR × PAL.

**Cel kcal** (1 kg masy ciała ≈ 7700 kcal → tempo × 7700 / 7 kcal dziennie: 0,25 → 275, 0,5 → 550, 0,75 → 825):

- schudnąć: `TDEE − deficyt`, gdzie deficyt ≤ **25% TDEE**; wynik nie niżej niż **BMR**;
- przytyć: `TDEE + nadwyżka`, gdzie nadwyżka ≤ **15% TDEE**;
- utrzymać: `TDEE`;
- przy każdym celu nie mniej niż **1200 kcal (K) / 1500 kcal (M)**; wynik zaokrąglony do 10 kcal.

Gdy zadziała granica, interfejs mówi która (jedno zdanie) i pokazuje rzeczywiste tempo po ograniczeniu.

**Makro** (4 / 9 / 4 kcal na gram):

- **Białko** g na kg masy odniesienia: utrzymanie 1,6 · redukcja 1,8 · masa 1,8; +0,2 od 3 treningów w tygodniu;
  +0,2 przy redukcji w tempie ≥ 0,75 kg/tydz.; zakres **1,6–2,2**; nie więcej niż 40% energii.
- **Masa odniesienia:** aktualna waga, a przy **BMI ≥ 30** – waga docelowa (jeśli podana i niższa od aktualnej, ale nie
  niżej niż masa przy BMI 25) albo masa skorygowana `m25 + 0,25 × (waga − m25)`, `m25 = 25 × (wzrost/100)²`.
- **Tłuszcz:** udział energii 30% (K) / 27% (M), nie mniej niż **0,9 g/kg (K) / 0,8 g/kg (M)** masy odniesienia
  i nie mniej niż 20% energii, nie więcej niż **35% energii** (górna granica wygrywa z minimum g/kg).
- **Węglowodany:** reszta energii `(kcal − 4·B − 9·T) / 4` (nie mniej niż 0) – suma makro = cel ±5 kcal.
- **Błonnik:** 14 g na każde 1000 kcal.

## 3. Skrajne dane – łagodne uwagi zamiast porad

| Sytuacja | Co robi algorytm | Zdanie w interfejsie |
|---|---|---|
| wiek < 18 | przy „schudnąć” pokazuje utrzymanie | „Te wzory są opracowane dla dorosłych. Potraktuj wynik orientacyjnie.” |
| BMI < 18,5 | przy „schudnąć” pokazuje utrzymanie | „Przy tym wzroście to niska waga, dlatego nie proponuję jedzenia poniżej zapotrzebowania.” |
| TDEE poniżej minimum | proponuje minimum | „Wyliczone zapotrzebowanie jest niższe niż minimum, poniżej którego nie proponuję celu…” |
| BMI ≥ 40 | liczy normalnie (masa skorygowana) | „Przy takiej masie ciała wzory są mniej dokładne – traktuj liczby jako punkt startu.” |
| wiek ≥ 75 | liczy normalnie | „W starszym wieku wzory bywają mniej dokładne…” |
| waga docelowa z BMI < 18,5 | liczy normalnie | „Waga docelowa jest niska jak na ten wzrost – warto wybrać ją ostrożnie.” |
| waga już za wagą docelową | liczy normalnie | „…może czas na »utrzymać wagę«?” |

Poza zakresem (wiek 13–100, wzrost 120–230 cm, waga 30–300 kg) formularz prosi o poprawienie pola i nie liczy.

## 4. Kiedy liczy

1. **Ankieta na start** – konto bez profilu i bez celu widzi 5 krótkich kroków (o tobie → wzrost i waga → aktywność →
   cel → propozycja). „Pomiń” na każdym kroku zapisuje to, co już wpisano; ankietę dokończysz w „Więcej → Profil i cel”.
   Na końcu: „Zatwierdź cel” albo „Ustawię cel ręcznie”.
2. **Profil i cel** (`#/profil`) – każda zmiana pola przelicza propozycję na żywo; „Zatwierdź cel N kcal” zapisuje cel
   i profil, „Zapisz tylko profil” – sam profil.
3. **Zmiana wagi o ≥ 2 kg** względem wagi, z której policzono obowiązujący cel (`wagaObliczen`) – na ekranie „Dziś”
   pojawia się karta „Ważysz X kg mniej/więcej niż przy ustalaniu celu” → arkusz ze starym i nowym celem →
   „Zatwierdź” albo „Nie teraz” (wtedy wraca dopiero po kolejnych 2 kg). Działa tylko dla celu policzonego z profilu –
   cel wpisany ręcznie nie jest ruszany ani podważany.
4. **Cele** (`#/cele`) – ręcznie jak dotąd; przycisk „Policz z profilu” prowadzi do propozycji, „Ustaw makro z wagi”
   używa tych samych zasad makro; błonnik ustawia się sam z kcal (14 g/1000 kcal), dopóki nie wpiszesz własnego.

Zatwierdzony cel to rekord `targets/domyslny` z migawką wejścia w polu `kalkulator` (`wersja: 2`). Osobny cel na dni
treningowe nie jest zmieniany.

## 5. Przykłady (rok 2026; wynik testów jednostkowych)

| Profil | BMR | PAL | TDEE | Cel kcal | B / T / W (g) | Błonnik | Granice / uwagi |
|---|---|---|---|---|---|---|---|
| K, 35 l., 165 cm, 68 kg, siedząca, 3–4 tr., −0,5 | 1375 | 1,4 | 1925 | **1440** | 136 / 56 / 98 | 20 | deficyt 25% (550 > 481), tłuszcz 35% |
| M, 30 l., 180 cm, 80 kg, siedząca, 3–4 tr., −0,5 | 1780 | 1,4 | 2492 | **1940** | 160 / 64 / 181 | 27 | – |
| M, jw., utrzymanie | 1780 | 1,4 | 2492 | **2490** | 144 / 75 / 310 | 35 | – |
| M, 25 l., 185 cm, 72 kg, stojąca, 5–6 tr., +0,25 | 1756 | 1,65 | 2898 | **3170** | 144 / 95 / 435 | 44 | – |
| M, 40 l., 175 cm, 120 kg, siedząca, 1–2 tr., −0,75, docelowa 90 | 2099 | 1,3 | 2728 | **2100** | 180 / 72 / 183 | 29 | deficyt 25%, nie poniżej BMR; białko od 90 kg |
| K, 70 l., 150 cm, 45 kg, siedząca, bez treningów, −0,5 | 877 | 1,2 | 1052 | **1200** | 72 / 41 / 136 | 17 | zapotrzebowanie poniżej minimum → 1200 |
| K, 28 l., 170 cm, 58 kg, fizyczna, 7+ tr., +0,5 | 1342 | 1,9 | 2549 | **2930** | 116 / 98 / 396 | 41 | nadwyżka 15% (550 > 382) |

Pierwszy wiersz krok po kroku: BMR = 10·68 + 6,25·165 − 5·35 − 161 = 1375,25; PAL = 1,2 + 0,2 = 1,4; TDEE = 1925;
deficyt 0,5 kg/tydz. = 550 kcal > 25% TDEE (481) → cel 1925 − 481 = 1444 → **1440 kcal** (ok. 0,45 kg/tydz.);
białko (1,8 + 0,2) × 68 = 136 g; tłuszcz: 0,9 × 68 = 61 g, ale najwyżej 35% energii = 56 g; węglowodany
(1440 − 544 − 504) / 4 = 98 g; błonnik 1440 × 14 / 1000 = 20 g.

## 6. Czego algorytm nie robi

Nie zna składu ciała, chorób, leków, ciąży ani karmienia; nie koryguje celu sam z siebie na podstawie tempa zmian wagi
(adaptacyjne TDEE – odłożone); nie ustawia celu na dni treningowe.
