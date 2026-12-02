# OpenFIT na iPhone'a – budowa

Aplikacja iOS to front PWA w Capacitorze 8 z natywną warstwą: skaner kodów kreskowych (Google ML Kit),
Apple Zdrowie (własna wtyczka `HabcoreHealthPlugin.swift`) i token sesji w pęku kluczy iOS. Aplikację buduje
się na Macu, w Xcode – wystarczy darmowe Apple ID (Personal Team).

| | |
|---|---|
| Identyfikator | `pl.openfit` (zmiana: `scripts/ustaw-identyfikator.command`) |
| Targety | 1 (`App`, tylko iPhone) – zużywa **1 App ID** z limitu 10 na 7 dni |
| iOS | 15.5+ (wymóg Google ML Kit) |
| Uprawnienia | HealthKit (`App/App.entitlements`), aparat (skaner) |
| Wtyczki npm | `@capacitor-mlkit/barcode-scanning`, `@aparajita/capacitor-secure-storage` (+ Capacitor 8) |
| Wtyczki w aplikacji | `HabcoreHealthPlugin` (rejestrowana w `MainViewController.swift`) |

## Budowa z kodu na Macu

Potrzebne: Mac z Xcode, Homebrew, Node, CocoaPods (Ruby z Homebrew + gem `xcodeproj` tylko do odtwarzania projektu).

```bash
git clone https://github.com/zaxerrrr-dot/OPENFIT.git ~/openfit
cd ~/openfit && ./scripts/zbuduj-lokalnie.command      # npm ci, build, cap sync ios (z pod install), Xcode
```

`zbuduj-lokalnie.command` sprawdza Homebrew/Node/CocoaPods/Xcode, robi `npm ci`, budowę strony,
ikonę, `npx cap sync ios` (z `pod install`) i otwiera `App.xcworkspace`. `BUNDLE_ID=… ./scripts/zbuduj-lokalnie.command`
od razu ustawia inny identyfikator. Projekt Xcode jest w repo gotowy (pliki Swift, HealthKit,
identyfikator); `frontend/ios/ci/przygotuj-projekt.rb` (gem `xcodeproj`) odtwarza te ustawienia
idempotentnie, gdyby projekt trzeba było wygenerować od nowa z szablonu Capacitora
(`MARKETING_VERSION=… BUILD_NUMBER=… BUNDLE_ID=…` zmieniają wersję/identyfikator):
`/opt/homebrew/opt/ruby/bin/ruby frontend/ios/ci/przygotuj-projekt.rb`.

## Xcode, Personal Team, co 7 dni

Xcode > Settings > Accounts
(Apple ID) → TARGETS: App > Signing & Capabilities: Automatically manage signing, Team = Personal
Team, HealthKit na liście → Product > Clean Build Folder → Run na iPhonie. Podpis darmowego konta
wygasa po 7 dniach: podłączyć iPhone'a, otworzyć ten sam `App.xcworkspace`, Run (dane zostają).
Limity darmowego konta: 3 aplikacje z Xcode naraz, 10 nowych App ID na 7 dni.

## Interfejs JS dla frontu

Front nie importuje wtyczek – przy starcie w aplikacji iOS woła:

```js
if (isNative()) import('./lib/native-ios.js').then(m => m.bootNative({
  registerNative, setTransport,                      // platform.js, api.js
  getEntries: (from, to) => db.entriesBetween(from, to),   // wpisy dziennika z nagrobkami
  pushReadings: items => api.push('readings', items)
}))
```

`registerNative` dostaje:

| Klucz | Co |
|---|---|
| `scan()` | `{ value, format }` (EAN-13/EAN-8; UPC-A → EAN-13 z wiodącym 0) albo `null` (anulowano); błędy `.code`: `unsupported`, `permission-denied`, `invalid` |
| `scanner.supported()`, `scanner.permission()` → `granted\|denied\|prompt\|unsupported`, `scanner.openSettings()` | stany do ekranu skanera |
| `health.status()` | `{ available, canWrite, asked, nutrients, write, read, lastSync, lastError }` |
| `health.setWrite(on)`, `health.setRead(on)` | przełączniki (włączenie pokazuje systemowe okno Zdrowia przy pierwszym razie) |
| `health.request()`, `health.syncNow()` → `{ written, removed, failed, skipped, read }`, `health.removeAll()`, `health.openHealthApp()` | |
| `session.server`, `session.loggedIn`, `session.setServer(url)`, `session.login(hasło)`, `session.logout()`, `session.forget()` | adres serwera i token `hfs_…` w pęku kluczy; transport API dostaje `Authorization: Bearer` |

Synchronizacja ze Zdrowiem: przy starcie i przy każdym powrocie aplikacji na wierzch.
Zapis: posiłki z ostatnich 14 dni, tylko zmienione (odcisk w `localStorage` urządzenia), jako
korelacja „food” z identyfikatorem `habcorefit-m-<dzień>-<posiłek>`; nazwa w Zdrowiu = nazwa
posiłku z zamkniętej listy, **nigdy produkty** (pilnuje tego też strona Swift). Odczyt: waga,
energia aktywna/spoczynkowa i kroki (sumy dzienne Zdrowia), treningi → `PUT /api/readings`
(`id` `ah-…`, `zrodlo: apple_health`), tylko zmienione; własnych zapisów nie czyta.

## Sprawdzenie na Linuksie (bez Maca)

```bash
scripts/ios/sprawdz-swift.sh   # docker swift:6.1: testy HealthFitCore.swift + sprawdzenie typów wtyczki na zaślepkach SDK
cd frontend && npx vitest run src/lib/health-fit-core.test.js src/lib/health-sync.test.js src/lib/scan.test.js src/lib/native-ios.test.js
```

Zaślepki (`scripts/ios/swift-test/stubs/AppleStubs.swift`) to przepisany podzbiór SDK – łapią
literówki i błędy typów w naszym kodzie, ale **nie zastępują budowy w Xcode**. Kompilacja Swift z prawdziwym SDK – dopiero na Macu.

## Pliki warstwy iOS

`frontend/ios/**` (projekt, `App/App/HabcoreHealthPlugin.swift`, `HealthFitCore.swift`,
`MainViewController.swift`, `Info.plist`, `App.entitlements`, `PrivacyInfo.xcprivacy`, `Podfile`,
`ci/przygotuj-projekt.rb`), `frontend/capacitor.config.json`, `frontend/src/lib/health-*.js`,
`frontend/src/lib/scan.js`, `frontend/src/lib/native-ios.js` (+ testy), `scripts/*.command`,
`scripts/ios/**`, `docs/BUDOWA-IOS.md`.
