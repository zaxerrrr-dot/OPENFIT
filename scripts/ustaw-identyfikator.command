#!/bin/bash
# OpenFIT: zmienia identyfikator aplikacji (Bundle Identifier) w projekcie Xcode.
# Potrzebne, gdy Xcode pisze, że pl.openfit jest zajęty ("Failed to register bundle identifier",
# "cannot be registered to your development team") – identyfikatory są globalne dla wszystkich kont Apple.
# Uzycie: dwuklik w Finderze (zapyta o identyfikator) albo w Terminalu:
#   ./ustaw-identyfikator.command pl.openfit.yourname
# Zamknij Xcode przed uruchomieniem. Zostaw początek "pl.openfit." – wtedy aplikacja dalej
# rozpoznaje własne zapisy w Apple Zdrowie także po nazwie pakietu.
set -e
cd "$(dirname "$0")"
# z katalogu paczki (frontend/ios/App) albo z repo (scripts/ -> ../frontend/ios/App)
if [ -d frontend/ios/App ]; then cd frontend/ios/App; elif [ -d ../frontend/ios/App ]; then cd ../frontend/ios/App; else echo "Nie widzę frontend/ios/App obok skryptu."; exit 1; fi
PBX=App.xcodeproj/project.pbxproj
OLD=$(grep -m1 -o 'PRODUCT_BUNDLE_IDENTIFIER = [A-Za-z0-9.-]*;' "$PBX" | sed 's/.*= //; s/;//')
NEW="$1"
if [ -z "$NEW" ]; then
  echo "Obecny identyfikator: $OLD"
  read -r -p "Nowy identyfikator (np. pl.openfit.$(whoami | tr -cd 'a-z0-9')): " NEW
fi
if ! [[ "$NEW" =~ ^[A-Za-z][A-Za-z0-9-]*(\.[A-Za-z0-9-]+)+$ ]]; then echo "To nie jest poprawny identyfikator: $NEW"; exit 1; fi
if [ "$NEW" = "$OLD" ]; then echo "Bez zmian ($NEW)."; exit 0; fi
OLDRE=$(printf '%s' "$OLD" | sed 's/\./\\./g')
if sed --version >/dev/null 2>&1; then SEDI=(sed -i); else SEDI=(sed -i ''); fi
"${SEDI[@]}" -E "s/PRODUCT_BUNDLE_IDENTIFIER = ${OLDRE};/PRODUCT_BUNDLE_IDENTIFIER = ${NEW};/g" "$PBX"
# capacitor.config.json (appId) – żeby kolejne `npx cap sync` nie mieszały
for c in ../../capacitor.config.json App/capacitor.config.json; do
  [ -f "$c" ] && "${SEDI[@]}" -E "s/\"appId\": *\"[^\"]*\"/\"appId\": \"${NEW}\"/" "$c"
done
echo "Gotowe: identyfikator aplikacji = $NEW"
grep -o 'PRODUCT_BUNDLE_IDENTIFIER = [A-Za-z0-9.-]*;' "$PBX" | sort | uniq -c
