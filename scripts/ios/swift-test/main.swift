// main.swift: testy HealthFitCore.swift na Linuksie (bez HealthKit): scripts/ios/sprawdz-swift.sh
import Foundation

var failures = 0
func check(_ ok: Bool, _ what: String, line: Int = #line) {
    if !ok { failures += 1; print("BŁĄD (linia \(line)): \(what)") }
}

let now = 1_796_000_000_000.0 // 2026-11
let base: [String: Any] = ["id": "e-123", "meal": "obiad", "at": NSNumber(value: now - 3_600_000),
                           "kcal": NSNumber(value: 612.4), "protein": NSNumber(value: 41.26), "carbs": 55, "fat": 20.04]

// poprawny posiłek
if case .success(let m) = HealthFitCore.meal(base, now: now) {
    check(m.name == "Obiad", "nazwa posiłku z listy")
    check(m.values[.kcal] == 612, "kcal zaokrąglone do 1")
    check(m.values[.protein] == 41.3, "białko do 0,1 g")
    check(m.values[.carbs] == 55, "Int przyjęty")
    check(m.values[.fiber] == nil, "brak błonnika = brak próbki")
    check(m.version == Int64(now), "wersja domyślnie = teraz")
} else { check(false, "poprawny posiłek odrzucony") }

// nazwa produktu nigdy nie trafia do Zdrowia
var withProduct = base; withProduct["meal"] = "Pierś z kurczaka Biedronka"
if case .success(let m) = HealthFitCore.meal(withProduct, now: now) { check(m.name == "Posiłek", "obca nazwa → Posiłek") }
var noMeal = base; noMeal.removeValue(forKey: "meal")
if case .success(let m) = HealthFitCore.meal(noMeal, now: now) { check(m.name == "Posiłek", "brak nazwy → Posiłek") }

// odrzucenia
func reason(_ d: [String: Any]) -> HealthFitCore.Rejection? {
    if case .failure(let e) = HealthFitCore.meal(d, now: now) { return e.reason }
    return nil
}
var d = base; d["id"] = ""; check(reason(d) == .id, "pusty id")
d = base; d["id"] = "a b"; check(reason(d) == .id, "spacja w id")
d = base; d["id"] = "ż"; check(reason(d) == .id, "nie-ASCII w id")
d = base; d["id"] = String(repeating: "a", count: 121); check(reason(d) == .id, "za długi id")
d = base; d["at"] = NSNumber(value: 900_000_000_000.0); check(reason(d) == .time, "przed 2001")
d = base; d["at"] = NSNumber(value: now + 2 * 86_400_000); check(reason(d) == .time, "w przyszłości")
d = base; d["at"] = NSNumber(value: Double.nan); check(reason(d) == .time, "NaN")
d = ["id": "x", "at": NSNumber(value: now), "kcal": 0, "protein": -5]; check(reason(d) == .empty, "same zera/ujemne")
d = base; d["kcal"] = NSNumber(value: 25000); if case .success(let m) = HealthFitCore.meal(d, now: now) { check(m.values[.kcal] == nil, "kcal ponad limit pominięte") }
d = base; d["kcal"] = NSNumber(value: Double.infinity); if case .success(let m) = HealthFitCore.meal(d, now: now) { check(m.values[.kcal] == nil, "nieskończoność pominięta") }
d = base; d["sodium"] = NSNumber(value: 812.6); if case .success(let m) = HealthFitCore.meal(d, now: now) { check(m.values[.sodium] == 813, "sód w mg") }
d = base; d["version"] = NSNumber(value: 42); if case .success(let m) = HealthFitCore.meal(d, now: now) { check(m.version == 42, "wersja z wejścia") }

// identyfikatory synchronizacji
check(HealthFitCore.syncId("e-1") == "habcorefit-m-e-1", "syncId posiłku")
check(HealthFitCore.syncId("e-1", .satFat) == "habcorefit-m-e-1-satFat", "syncId składnika")
check(HealthFitCore.allSyncIds("e-1").count == 9, "9 identyfikatorów na posiłek")

// własne rekordy
check(HealthFitCore.isOwn(syncId: "habcorefit-m-1", source: "x", bundle: "pl.openfit"), "własny po syncId")
check(HealthFitCore.isOwn(syncId: nil, source: "pl.openfit", bundle: "pl.openfit"), "własny po źródle")
check(!HealthFitCore.isOwn(syncId: "opengym-bw-2026-12-01", source: "pl.habcore.gym", bundle: "pl.openfit"), "Habcore Gym to nie my")
check(!HealthFitCore.isOwn(syncId: nil, source: "pl.openfitness", bundle: "pl.openfit"), "podobny prefiks to nie my")

// zakres dni
var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "Europe/Warsaw")!
if let (s, e) = HealthFitCore.dayRange(from: "2026-11-01", to: "2026-11-03", calendar: cal) {
    check(e.timeIntervalSince(s) == 3 * 86400, "3 dni włącznie")
} else { check(false, "poprawny zakres odrzucony") }
check(HealthFitCore.dayRange(from: "2026-11-03", to: "2026-11-01", calendar: cal) == nil, "odwrócony zakres")
check(HealthFitCore.dayRange(from: "2026-01-01", to: "2026-12-01", calendar: cal) == nil, "ponad 92 dni")
check(HealthFitCore.dayRange(from: "1.11.2026", to: nil, calendar: cal) == nil, "zły format")
check(HealthFitCore.dayRange(from: nil, to: nil, calendar: cal) == nil, "brak from")

if failures == 0 { print("HealthFitCore: wszystkie testy OK") } else { print("HealthFitCore: \(failures) błędów"); exit(1) }
