#!/usr/bin/env bash
# Strażnik danych (plan 5.3): odrzuca pliki baz/danych w repo. Używany przez hak przed commitem (--staged)
# i przez lokalne CI (tools/ci.sh – całe drzewo + cała historia).
#   tools/sprawdz-dane.sh --staged   – pliki w indeksie (hak)
#   tools/sprawdz-dane.sh --tree     – wszystkie śledzone pliki
#   tools/sprawdz-dane.sh --history  – każdy plik w całej historii gita
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
MODE="${1:---staged}"
LIMIT_KB="${HF_LIMIT_KB:-512}"           # pliki danych tekstowych większe niż próg → odrzut
# Zawsze zakazane (niezależnie od rozmiaru):
BANNED='\.(sqlite3?|db|sqlite-wal|sqlite-shm|db-wal|db-shm|parquet|dump)$|(^|/)\.env($|\.)|(^|/)(dane|zrodla|kopie|backup[^/]*)/'
# Dane tekstowe – zakazane powyżej progu:
BIG='\.(jsonl|csv|tsv|json|ndjson|xml|xlsx?|gz|zip|7z|xz|zst)$'
ALLOW='^(\.env|compose\.env)\.example$'

case "$MODE" in
  --staged)  FILES=$(git diff --cached --name-only --diff-filter=ACMR) ;;
  --tree)    FILES=$(git ls-files) ;;
  --history) FILES=$(git log --all --pretty=format: --name-only --diff-filter=ACMR | sort -u) ;;
  *) echo "użycie: $0 [--staged|--tree|--history]" >&2; exit 2 ;;
esac

bad=0
while IFS= read -r f; do
  [ -z "$f" ] && continue
  [[ "$f" =~ $ALLOW ]] && continue
  if [[ "$f" =~ $BANNED ]]; then echo "ODRZUCONE (plik danych): $f" >&2; bad=1; continue; fi
  if [[ "$f" =~ $BIG ]]; then
    if [ "$MODE" = "--staged" ]; then size=$(git cat-file -s ":$f" 2>/dev/null || echo 0)
    elif [ "$MODE" = "--tree" ]; then size=$(git cat-file -s "HEAD:$f" 2>/dev/null || stat -c %s "$f" 2>/dev/null || echo 0)
    else size=0; for h in $(git log --all --pretty=%H -- "$f"); do s=$(git cat-file -s "$h:$f" 2>/dev/null || echo 0); [ "$s" -gt "$size" ] && size=$s; done; fi
    if [ "$size" -gt $((LIMIT_KB * 1024)) ]; then echo "ODRZUCONE (plik danych > ${LIMIT_KB} kB): $f" >&2; bad=1; fi
  fi
  # Nagłówek SQLite w dowolnym pliku (np. przemianowana baza)
  if [ "$MODE" = "--staged" ] && git cat-file -p ":$f" 2>/dev/null | head -c 15 | grep -q "SQLite format 3"; then
    echo "ODRZUCONE (zawartość to baza SQLite): $f" >&2; bad=1
  fi
done <<< "$FILES"

# Sekrety w treści (klucze API, klucze prywatne, hasła w adresach SMTP itp.) – nigdy w repo, tylko w /var/lib/openfit/.env.
# Wyjątki: jawnie fałszywe klucze testowe (sk-ant-test-…, „atrapa”, same zera). Wzorce celowo wymagają długiego ciągu po prefiksie, żeby opis „sk-ant-…” w dokumentacji przechodził.
SECRETS='sk-ant-[A-Za-z0-9_-]{20,}|sk-(proj-)?[A-Za-z0-9]{32,}|-----BEGIN ([A-Z]+ )?PRIVATE KEY-----|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abprs]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{35}|smtps?://[^:/@ "]+:[^@ "]{6,}@[A-Za-z0-9.-]+|ANTHROPIC_API_KEY=[A-Za-z0-9_-]{20,}'
case "$MODE" in
  --staged)  HITS=$(git diff --cached -U0 --no-color --diff-filter=ACMR | grep -E '^\+' | grep -v '^+++' | grep -En "$SECRETS" | grep -vE 'example\.com|uzytkownik:haslo|login:haslo|sk-(ant-)?test-|atrapa|-0000000000' || true) ;;
  --tree)    HITS=$(git grep -nIE "$SECRETS" -- . ':!*.example' | grep -vE 'example\.com|uzytkownik:haslo|login:haslo|sk-(ant-)?test-|atrapa|-0000000000' || true) ;;
  --history) HITS=$(git log --all -p --no-color | grep -E '^\+' | grep -E "$SECRETS" | grep -vE 'example\.com|uzytkownik:haslo|login:haslo|sk-(ant-)?test-|atrapa|-0000000000' || true) ;;
esac
if [ -n "${HITS:-}" ]; then
  echo "ODRZUCONE (wygląda na sekret – klucz API/klucz prywatny/hasło w adresie):" >&2
  echo "$HITS" | cut -c1-80 | sed 's/\(sk-ant-\|sk-\|AKIA\|gh[pousr]_\|xox[abprs]-\|AIza\)[A-Za-z0-9_-]*/\1…/g' >&2
  bad=1
fi

if [ $bad -ne 0 ]; then
  echo "Dane nie mogą trafić do repozytorium (docs/ZASADY-DANYCH.md). Usuń je z indeksu: git rm --cached <plik>" >&2
  exit 1
fi
echo "sprawdz-dane: OK ($MODE)"
