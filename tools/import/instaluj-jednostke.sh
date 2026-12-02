#!/bin/sh
# Instaluje jednostkę systemd budowy baz (bez włączania timera). Użycie: sudo tools/import/instaluj-jednostke.sh
set -eu
REPO=$(cd "$(dirname "$0")/../.." && pwd)
for f in openfit-import.service openfit-import.timer; do
  sed "s#@REPO@#$REPO#g" "$REPO/tools/import/systemd/$f" > "/etc/systemd/system/$f"
done
systemctl daemon-reload
echo "Zainstalowane. Budowa teraz: systemctl start openfit-import.service (log: journalctl -u openfit-import)"
echo "Co tydzień: systemctl enable --now openfit-import.timer"
