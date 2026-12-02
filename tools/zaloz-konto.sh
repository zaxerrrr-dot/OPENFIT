#!/usr/bin/env bash
# AWARYJNE konto OpenFIT (od 2.0 konta zakłada się na stronie – rejestracja jak w Habcore Gym).
# Pierwsze konto = właściciel + administrator. Hasło: min. 12 znaków; interaktywnie (dwa razy, bez echa) albo przez
# stdin (np. z menedżera haseł) – nigdy jako argument.
#
#   tools/zaloz-konto.sh [nazwa]                 # pierwsze konto (odmawia, gdy jakiekolwiek konto już istnieje)
#   tools/zaloz-konto.sh --zmien-haslo [nazwa]   # nowe hasło (domyślnie właściciel) + koniec jego sesji
#   tools/zaloz-konto.sh --status | --odblokuj [nazwa] | --wyloguj-wszedzie [nazwa]
#   printf '%s' "$HASLO" | tools/zaloz-konto.sh   # bez pytań (stdin)
#
# Gdzie działa:
#   - FIT_DATA_DIR ustawione JAWNIE → zawsze lokalny node na tym katalogu (testy, worktree agentów) – NIGDY docker exec;
#   - bez FIT_DATA_DIR i z działającym kontenerem openfit-api → docker exec (prawdziwe dane /var/lib/openfit/dane);
#   - bez FIT_DATA_DIR i bez kontenera → lokalny node na /var/lib/openfit/dane (jako root/właściciel katalogu).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CMD=zaloz
NAME=""
case "${1:-}" in
  "") ;;
  --zmien-haslo) CMD=zmien-haslo; NAME="${2:-}" ;;
  --status) CMD=status ;;
  --odblokuj) CMD=odblokuj; NAME="${2:-}" ;;
  --wyloguj-wszedzie) CMD=wyloguj-wszedzie; NAME="${2:-}" ;;
  -*) sed -n '2,16p' "$0"; exit 2 ;;
  *) NAME="$1" ;;
esac

EXPLICIT_DIR="${FIT_DATA_DIR:-}"
run() {
  if [ -n "$EXPLICIT_DIR" ]; then
    FIT_DATA_DIR="$EXPLICIT_DIR" FIT_SOURCES_DIR="${FIT_SOURCES_DIR:-$EXPLICIT_DIR/../zrodla}" node "$ROOT/api/scripts/konto.mjs" "$@"
  elif docker ps --format '{{.Names}}' 2>/dev/null | grep -qx openfit-api; then
    docker exec -i openfit-api node scripts/konto.mjs "$@"
  else
    FIT_DATA_DIR=/var/lib/openfit/dane FIT_SOURCES_DIR=/var/lib/openfit/zrodla \
      node "$ROOT/api/scripts/konto.mjs" "$@"
    # kontener działa jako uid 1000 (node) – pliki dziennika muszą zostać jego
    [ "$(id -u)" = 0 ] && chown -R 1000:1000 /var/lib/openfit/dane 2>/dev/null || true
  fi
}

if [ "$CMD" = zaloz ] || [ "$CMD" = zmien-haslo ]; then
  if [ -t 0 ]; then
    read -r -s -p "Hasło (min. 12 znaków): " P1; echo
    read -r -s -p "Powtórz hasło: " P2; echo
    [ "$P1" = "$P2" ] || { echo "Hasła się różnią." >&2; exit 1; }
    printf '%s' "$P1" | run "$CMD" ${NAME:+"$NAME"}
    unset P1 P2
  else
    run "$CMD" ${NAME:+"$NAME"}     # hasło ze stdin
  fi
else
  run "$CMD" ${NAME:+"$NAME"} </dev/null
fi
