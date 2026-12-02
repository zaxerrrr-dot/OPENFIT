import Foundation

/**
 * OpenFIT: what may go into Apple Health, decided before HealthKit sees it (HealthKit raises an
 * Objective-C exception, which Swift cannot catch, for a value it will not take). Foundation only,
 * so it builds and is tested on Linux too (scripts/ios/sprawdz-swift.sh). Its JS twin is
 * frontend/src/lib/health-fit-core.js: the same meal names, limits and sync identifiers.
 *
 * The one rule that matters most: a meal goes into Apple Health under the meal's NAME ONLY
 * ("Obiad"), from a fixed list. Product names never leave the app (other apps can read Apple
 * Health), so anything outside the list becomes "Posiłek".
 */
enum HealthFitCore {
    /// The prefix of every sync identifier this app writes; reading back skips them (isOwnRecord).
    static let syncPrefix = "habcorefit-m-"

    /// Meal keys the page sends, and the only names Apple Health ever gets.
    static let mealNames: [String: String] = [
        "sniadanie": "Śniadanie",
        "drugie_sniadanie": "Drugie śniadanie",
        "obiad": "Obiad",
        "podwieczorek": "Podwieczorek",
        "kolacja": "Kolacja",
        "przekaska": "Przekąska",
    ]
    static let fallbackMealName = "Posiłek"

    enum Nutrient: String, CaseIterable {
        case kcal, protein, carbs, fat, fiber, sugar, satFat, sodium

        /// Per meal, above this it is a typo (or a whole package logged as grams), not a meal.
        var max: Double {
            switch self {
            case .kcal: return 20000
            case .sodium: return 50000   // mg
            default: return 3000         // g
            }
        }
    }

    struct Meal: Equatable {
        let id: String
        let name: String
        let at: Double          // ms since 1970
        let version: Int64
        let values: [Nutrient: Double]
    }

    enum Rejection: String { case id, time, empty }

    /// HealthKit's epoch: nothing before 2001-01-01.
    static let minTimeMs = 978_307_200_000.0
    static let maxIdLength = 120

    static func validId(_ id: String?) -> Bool {
        guard let id = id, !id.isEmpty, id.count <= maxIdLength else { return false }
        return id.unicodeScalars.allSatisfy {
            ($0.isASCII && CharacterSet.alphanumerics.contains($0)) || "-_.:".unicodeScalars.contains($0)
        }
    }

    static func mealName(_ key: String?) -> String {
        guard let key = key, let name = mealNames[key] else { return fallbackMealName }
        return name
    }

    /// A value Apple Health takes for this nutrient, or nil (missing, zero, negative, not a number,
    /// or over the limit). Rounded: kcal to 1, grams to 0.1, sodium (mg) to 1.
    static func value(_ raw: Any?, _ n: Nutrient) -> Double? {
        let v: Double
        if let d = raw as? Double { v = d }
        else if let i = raw as? Int { v = Double(i) }
        else if let num = raw as? NSNumber { v = num.doubleValue }
        else { return nil }
        guard v.isFinite, v > 0, v <= n.max else { return nil }
        let r: Double
        switch n {
        case .kcal, .sodium: r = v.rounded()
        default: r = (v * 10).rounded() / 10
        }
        return r > 0 ? r : nil
    }

    /// One meal from the page: { id, meal, at, version?, kcal, protein, carbs, fat, fiber?, sugar?, satFat?, sodium? }.
    static func meal(_ d: [String: Any], now: Double) -> Result<Meal, RejectionError> {
        let id = d["id"] as? String
        guard validId(id), let id = id else { return .failure(RejectionError(.id)) }
        let at = (d["at"] as? NSNumber)?.doubleValue ?? (d["at"] as? Double) ?? .nan
        guard at.isFinite, at >= minTimeMs, at <= now + 86_400_000 else { return .failure(RejectionError(.time)) }
        var values: [Nutrient: Double] = [:]
        for n in Nutrient.allCases {
            if let v = value(d[n.rawValue], n) { values[n] = v }
        }
        guard !values.isEmpty else { return .failure(RejectionError(.empty)) }
        let given = (d["version"] as? NSNumber)?.int64Value ?? 0
        let version = given > 0 ? given : Int64(now)
        return .success(Meal(id: id, name: mealName(d["meal"] as? String), at: at, version: version, values: values))
    }

    struct RejectionError: Error, Equatable {
        let reason: Rejection
        init(_ r: Rejection) { reason = r }
    }

    static func syncId(_ mealId: String) -> String { syncPrefix + mealId }
    static func syncId(_ mealId: String, _ n: Nutrient) -> String { syncPrefix + mealId + "-" + n.rawValue }

    /// Every sync identifier one meal may have in Apple Health (the meal and each of its nutrients).
    static func allSyncIds(_ mealId: String) -> [String] {
        [syncId(mealId)] + Nutrient.allCases.map { syncId(mealId, $0) }
    }

    /// Whether a sample read from Apple Health is this app's own (never read back as new).
    static func isOwn(syncId: String?, source: String?, bundle: String?) -> Bool {
        if let s = syncId, s.hasPrefix(syncPrefix) { return true }
        if let src = source, let b = bundle, !b.isEmpty, src == b || src.hasPrefix(b + ".") { return true }
        return false
    }

    /// 'YYYY-MM-DD' days from `from` to `to` (inclusive), at most `limit` of them; nil when not valid.
    static let maxDays = 92
    static func dayRange(from: String?, to: String?, calendar: Calendar = .current) -> (Date, Date)? {
        let fmt = DateFormatter()
        fmt.calendar = Calendar(identifier: .gregorian)
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.timeZone = calendar.timeZone
        fmt.dateFormat = "yyyy-MM-dd"
        guard let f = from, f.count == 10, let start = fmt.date(from: f) else { return nil }
        var end = Date()
        if let t = to {
            guard t.count == 10, let e = fmt.date(from: t) else { return nil }
            end = e
        }
        let s = calendar.startOfDay(for: start)
        let e = calendar.startOfDay(for: end)
        guard e >= s else { return nil }
        let days = calendar.dateComponents([.day], from: s, to: e).day ?? 0
        guard days < maxDays else { return nil }
        // the end is exclusive: the day after `to`
        return (s, calendar.date(byAdding: .day, value: 1, to: e) ?? e)
    }
}
