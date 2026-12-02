#!/bin/bash
# OpenFIT: budowa aplikacji iOS na Macu PROSTO Z KODU.
# Wymaga: Xcode, Homebrew, Node (brew install node), CocoaPods (brew install cocoapods),
# Ruby z Homebrew + gem xcodeproj (tylko gdy zmieniasz identyfikator/wersję skryptem .rb).
# Kod na Macu: git clone repozytorium (docs/BUDOWA-IOS.md).
# Dwuklik w Finderze albo w Terminalu:  ./scripts/zbuduj-lokalnie.command
# Robi: npm ci, budowa strony, npx cap sync ios (z pod install), ikona, otwarcie App.xcworkspace.
set -e
cd "$(dirname "$0")/.."
ROOT=$(pwd)
for b in /opt/homebrew/bin /usr/local/bin /opt/homebrew/opt/ruby/bin; do [ -d "$b" ] && PATH="$b:$PATH"; done
export PATH LANG=${LANG:-en_US.UTF-8} LC_ALL=${LC_ALL:-en_US.UTF-8}
need() { command -v "$1" >/dev/null 2>&1 || { echo "Brak: $1 – $2"; read -r -p "Enter zamyka..." _; exit 1; }; }
need brew "zainstaluj Homebrew: https://brew.sh"
need node "brew install node"
need pod "brew install cocoapods"
need xcodebuild "zainstaluj Xcode z App Store i uruchom go raz"
echo "Node $(node -v), CocoaPods $(pod --version), $(xcodebuild -version | head -1)"

cd frontend
echo "== npm ci"; npm ci --no-audit --no-fund
echo "== budowa strony"
export VITE_MOBILE=1; unset VITE_MOCK
if node -e "process.exit(require('./package.json').scripts?.['build:ios'] ? 0 : 1)"; then npm run build:ios; else npx vite build; fi
if [ -f public/habcore-icon-maskable-512.png ]; then python3 ../scripts/ios/ikona-1024.py public/habcore-icon-maskable-512.png ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png || true; fi
echo "== cap sync ios (z pod install)"
npx cap sync ios
if [ -n "${BUNDLE_ID:-}" ]; then ../scripts/ustaw-identyfikator.command "$BUNDLE_ID"; fi
echo "== otwieram Xcode"
open ios/App/App.xcworkspace
echo "Dalej: docs/BUDOWA-IOS.md – Personal Team, Clean Build Folder, Run."
