#!/usr/bin/env bash
# Lokalne „CI” (repo nie jest na GitHubie – decyzja 14.3): strażnik danych na całym drzewie i historii,
# testy API, kontrola .dockerignore. Uruchamiać przed każdym scaleniem do main.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
tools/sprawdz-dane.sh --tree
tools/sprawdz-dane.sh --history
for p in '*.sqlite' 'dane' 'zrodla' '.env' 'node_modules'; do grep -qxF "$p" .dockerignore || grep -qF "$p" .dockerignore || { echo "brak w .dockerignore: $p" >&2; exit 1; }; done
[ -d api/node_modules ] || ( cd api && npm ci --no-audit --no-fund >/dev/null )
( cd api && npm test )
if [ -f frontend/package.json ] && grep -q '"test"' frontend/package.json && [ -d frontend/node_modules ]; then ( cd frontend && npm test ); fi
echo "CI: OK"
