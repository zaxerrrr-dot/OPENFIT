#!/bin/bash
# OpenFIT: sprawdzenie kodu Swift aplikacji na Linuksie (bez Maca), w dockerze swift:6.1.
#  1) HealthFitCore.swift + testy (scripts/ios/swift-test/main.swift) – kompilacja i uruchomienie;
#  2) HabcoreHealthPlugin.swift i MainViewController.swift – sprawdzenie typów na zaślepkach
#     API Apple/Capacitora (scripts/ios/swift-test/stubs); @objc i importy usunięte w kopii.
# Nie zastępuje budowy w Xcode: zaślepki to tylko podzbiór SDK.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
APP=frontend/ios/App/App
IMG=${SWIFT_IMAGE:-swift:6.1}
docker run --rm -v "$ROOT":/w:ro -w /w "$IMG" bash -euc "
  swiftc -swift-version 5 -o /tmp/core-test $APP/HealthFitCore.swift scripts/ios/swift-test/main.swift
  /tmp/core-test
  mkdir -p /tmp/tc
  for f in HabcoreHealthPlugin MainViewController; do
    sed -E -f scripts/ios/swift-test/linux.sed $APP/\$f.swift > /tmp/tc/\$f.swift
  done
  swiftc -swift-version 5 -typecheck $APP/HealthFitCore.swift scripts/ios/swift-test/stubs/AppleStubs.swift /tmp/tc/*.swift
  echo 'Typy HabcoreHealthPlugin/MainViewController: OK (na zaślepkach)'
"
