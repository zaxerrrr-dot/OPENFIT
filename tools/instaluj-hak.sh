#!/usr/bin/env bash
# Włącza hak przed commitem (dla repo i wszystkich worktree – core.hooksPath jest wspólne).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
git config core.hooksPath .githooks
chmod +x .githooks/* tools/*.sh
echo "Hak włączony: $(git config core.hooksPath)"
