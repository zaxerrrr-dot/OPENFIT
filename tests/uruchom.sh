#!/usr/bin/env bash
# OpenFIT – cały zestaw testów i bramek z planu, rozdz. 10 (agent H), jednym poleceniem:
#
#   tests/uruchom.sh                 # wszystko (≈ 10–15 min; E2E w kontenerze Playwright, skan obrazów dockera)
#   tests/uruchom.sh szybkie         # kontrakt + jednostkowe + bezpieczeństwo + bramka bez dockera (≈ 1–2 min)
#   tests/uruchom.sh e2e bramka      # wybrane etapy
#
# Etapy: kontrakt, jednostkowe, bezpieczenstwo, gym, wydajnosc, e2e, skaner (kamera/zdjęcie, Chromium + WebKit), bramka.
# Zmienne: FIT_GYM_TESTY=1 (włącza testy z Habcore Gym – domyślnie pominięte),
#          FIT_DLUGIE=1 (pełne czasy z planu: 10 min obciążenia, wygasanie kodu),
#          FIT_URL + FIT_HASLO (testy na działającej usłudze zamiast lokalnej), FIT_PACZKI (paczki do skanu),
#          FIT_ZRODLA (prawdziwe bazy do testu wydajności, tylko odczyt).
# Wszystko lokalnie na 127.0.0.1, dane w katalogach tymczasowych (sprzątane), wyniki: tests/wyniki/ (ignorowane przez git).
set -uo pipefail
T="$(cd "$(dirname "$0")" && pwd)"
R="$(dirname "$T")"
export FIT_REPO="${FIT_REPO:-$R}"
cd "$T"

[ -d node_modules ] || npm ci --no-audit --no-fund --silent || npm install --no-audit --no-fund --silent
[ -d "$R/api/node_modules" ] || (cd "$R/api" && npm ci --no-audit --no-fund --silent)
mkdir -p wyniki

case "${1:-wszystko}" in
  wszystko) ETAPY="kontrakt jednostkowe bezpieczenstwo gym wydajnosc e2e skaner bramka" ;;
  szybkie)  ETAPY="kontrakt jednostkowe bezpieczenstwo bramka-szybka" ;;
  *)        ETAPY="$*" ;;
esac

declare -A WYNIK
etap() { # nazwa, polecenie…
  local n="$1"; shift
  echo; echo "════ $n ════"
  local t0=$SECONDS
  if "$@" 2>&1 | tee "wyniki/$n.log"; then WYNIK[$n]="OK ($((SECONDS - t0)) s)"; else WYNIK[$n]="BŁĄD ($((SECONDS - t0)) s) – wyniki/$n.log"; fi
}
nt() { node --test --test-concurrency=1 --test-reporter=spec "$@"; }

for e in $ETAPY; do
  case "$e" in
    kontrakt)       etap kontrakt nt kontrakt/*.test.mjs ;;
    jednostkowe)    etap jednostkowe node jednostkowe/pokrycie.mjs ;;
    bezpieczenstwo) etap bezpieczenstwo nt bezpieczenstwo/*.test.mjs ;;
    gym)            etap gym nt integracja-gym/*.test.mjs ;;
    wydajnosc)      etap wydajnosc bash -c 'node wydajnosc/wyszukiwarka.mjs --profil standard && node wydajnosc/wyszukiwarka.mjs --profil maly --czas 30 || true' ;;
    e2e)            etap e2e node e2e/uruchom-e2e.mjs ;;
    skaner)         etap skaner node e2e/skaner.mjs ;;
    bramka)         etap bramka node bramka-danych/bramka.mjs ;;
    bramka-szybka)  etap bramka node bramka-danych/bramka.mjs --bez-dockera ;;
    *) echo "nieznany etap: $e"; exit 2 ;;
  esac
done

echo; echo "════ PODSUMOWANIE (OpenFIT, $(git -C "$R" rev-parse --short HEAD 2>/dev/null)) ════"
zle=0
for e in "${!WYNIK[@]}"; do printf '  %-15s %s\n' "$e" "${WYNIK[$e]}"; [[ "${WYNIK[$e]}" == BŁĄD* ]] && zle=1; done
exit $zle
