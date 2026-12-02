import Capacitor
import Foundation
import HealthKit
import UIKit

/**
 * OpenFIT and Apple Health (plan 3.8), patterned on Habcore Gym's AppleHealthPlugin.swift.
 * JS side: frontend/src/lib/health-apple.js (calls) and health-fit-core.js (the rules' twin).
 *
 * Writing (behind the page's switch): each meal is one food correlation (HKCorrelationType .food)
 * holding its energy and macros as dietary samples. The meal and each sample carry a sync
 * identifier of their own (habcorefit-m-<id>, habcorefit-m-<id>-<nutrient>) and a sync version, so
 * a meal written again replaces itself and removing finds exactly what this app wrote. The name in
 * HKMetadataKeyFoodType is the meal's name from a fixed list ("Obiad"), never a product
 * (HealthFitCore.mealName): Apple Health can be read by other apps.
 *
 * Reading (behind its own switch): body weight, active and resting energy, steps per day, and
 * workouts. That is how Habcore Gym (and the Apple Watch) reach OpenFIT: they save these into
 * Apple Health. This app's own records are never read back (only dietary types are written, and
 * HealthFitCore.isOwn skips them anyway). Apple Health never says whether reading was allowed: a
 * refusal simply reads nothing.
 */
@objc(HabcoreHealthPlugin)
public class HabcoreHealthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HabcoreHealthPlugin"
    public let jsName = "HabcoreHealth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "writeMeals", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeMeals", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readDaily", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readWeights", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readWorkouts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise),
    ]

    private let store = HKHealthStore()
    private static let maxSamples = 5000
    private var bundleId: String { Bundle.main.bundleIdentifier ?? "" }

    // MARK: types

    static func quantityId(_ n: HealthFitCore.Nutrient) -> HKQuantityTypeIdentifier {
        switch n {
        case .kcal: return .dietaryEnergyConsumed
        case .protein: return .dietaryProtein
        case .carbs: return .dietaryCarbohydrates
        case .fat: return .dietaryFatTotal
        case .fiber: return .dietaryFiber
        case .sugar: return .dietarySugar
        case .satFat: return .dietaryFatSaturated
        case .sodium: return .dietarySodium
        }
    }

    static func unit(_ n: HealthFitCore.Nutrient) -> HKUnit {
        switch n {
        case .kcal: return .kilocalorie()
        case .sodium: return .gramUnit(with: .milli)
        default: return .gram()
        }
    }

    private func type(_ n: HealthFitCore.Nutrient) -> HKQuantityType? {
        HKQuantityType.quantityType(forIdentifier: HabcoreHealthPlugin.quantityId(n))
    }

    private var foodType: HKCorrelationType? { HKCorrelationType.correlationType(forIdentifier: .food) }

    private var shareTypes: Set<HKSampleType> {
        Set(HealthFitCore.Nutrient.allCases.compactMap { type($0) })
    }

    private var readTypes: Set<HKObjectType> {
        var t: Set<HKObjectType> = [HKObjectType.workoutType()]
        for id in [HKQuantityTypeIdentifier.bodyMass, .activeEnergyBurned, .basalEnergyBurned, .stepCount] {
            if let q = HKObjectType.quantityType(forIdentifier: id) { t.insert(q) }
        }
        return t
    }

    private func writable(_ n: HealthFitCore.Nutrient) -> Bool {
        guard let t = type(n) else { return false }
        return store.authorizationStatus(for: t) == .sharingAuthorized
    }

    // MARK: status and permissions

    /// { status: 'available' | 'unsupported', write: { kcal: Bool, protein: Bool, ... }, canWrite: Bool,
    ///   asked: Bool } – asked: the system sheet was shown already for everything this app asks for.
    @objc func status(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else {
            call.resolve(["status": "unsupported", "canWrite": false, "asked": false, "write": [String: Bool]()])
            return
        }
        var write: [String: Bool] = [:]
        for n in HealthFitCore.Nutrient.allCases { write[n.rawValue] = writable(n) }
        store.getRequestStatusForAuthorization(toShare: shareTypes, read: readTypes) { st, _ in
            call.resolve([
                "status": "available",
                "write": write,
                "canWrite": write["kcal"] ?? false,
                "asked": st == .unnecessary,
            ])
        }
    }

    /// { write: Bool, read: Bool } – which part to ask for (both when neither is given).
    @objc override public func requestPermissions(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else { call.resolve(["status": "unsupported", "canWrite": false]); return }
        let wantWrite = call.getBool("write"), wantRead = call.getBool("read")
        let both = wantWrite == nil && wantRead == nil
        let share: Set<HKSampleType> = (both || wantWrite == true) ? shareTypes : []
        let read: Set<HKObjectType> = (both || wantRead == true) ? readTypes : []
        store.requestAuthorization(toShare: share, read: read) { _, error in
            if let error = error { self.fail(call, error); return }
            call.resolve(["status": "available", "canWrite": self.writable(.kcal)])
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: "x-apple-health://") { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    // MARK: writing meals

    /// { meals: [{ id, meal, at, version?, kcal, protein, carbs, fat, fiber?, sugar?, satFat?, sodium? }] }
    /// → { written: [id], skipped: [{ id, reason }], failed: [id] }. Each meal on its own: one that
    /// Apple Health refuses never stops the others. A meal written before is removed first, so a
    /// nutrient taken out of it in the app goes out of Apple Health too.
    @objc func writeMeals(_ call: CAPPluginCall) {
        let input = (call.getArray("meals") as? [[String: Any]]) ?? []
        guard HKHealthStore.isHealthDataAvailable() else { call.reject("Apple Health is not available", "unavailable"); return }
        guard let food = foodType else { call.reject("No food correlation type", "unavailable"); return }
        Task {
            guard self.writable(.kcal) else { call.reject("Apple Health permission not granted", "permission"); return }
            let now = Date().timeIntervalSince1970 * 1000
            var written: [String] = [], failed: [String] = [], skipped: [[String: String]] = []
            for d in input {
                let rawId = (d["id"] as? String) ?? ""
                switch HealthFitCore.meal(d, now: now) {
                case .failure(let e):
                    skipped.append(["id": rawId, "reason": e.reason.rawValue])
                case .success(let meal):
                    do {
                        if try await self.save(meal, food) { written.append(meal.id) } else { skipped.append(["id": meal.id, "reason": "permission"]) }
                    } catch {
                        if let hk = error as? HKError, hk.code == .errorAuthorizationDenied || hk.code == .errorAuthorizationNotDetermined {
                            self.fail(call, error); return
                        }
                        failed.append(meal.id)
                    }
                }
            }
            call.resolve(["written": written, "skipped": skipped, "failed": failed])
        }
    }

    /// False when none of its nutrients may be written (each type is a switch of its own in Apple Health).
    private func save(_ meal: HealthFitCore.Meal, _ food: HKCorrelationType) async throws -> Bool {
        let at = Date(timeIntervalSince1970: meal.at / 1000)
        var samples: Set<HKSample> = []
        for (n, v) in meal.values {
            guard writable(n), let t = type(n) else { continue }
            let meta: [String: Any] = [
                HKMetadataKeySyncIdentifier: HealthFitCore.syncId(meal.id, n),
                HKMetadataKeySyncVersion: NSNumber(value: meal.version),
                HKMetadataKeyFoodType: meal.name,
            ]
            samples.insert(HKQuantitySample(type: t, quantity: HKQuantity(unit: HabcoreHealthPlugin.unit(n), doubleValue: v),
                                            start: at, end: at, metadata: meta))
        }
        guard !samples.isEmpty else { return false }
        _ = try await remove([meal.id])
        let correlation = HKCorrelation(type: food, start: at, end: at, objects: samples, metadata: [
            HKMetadataKeySyncIdentifier: HealthFitCore.syncId(meal.id),
            HKMetadataKeySyncVersion: NSNumber(value: meal.version),
            HKMetadataKeyFoodType: meal.name,
        ])
        try await store.save(correlation)
        return true
    }

    /// { ids: [mealId] } → { left: [mealId] }: the ones Apple Health still holds afterwards (tried
    /// again by the next sync instead of being forgotten).
    @objc func removeMeals(_ call: CAPPluginCall) {
        let ids = ((call.getArray("ids") as? [String]) ?? []).filter { HealthFitCore.validId($0) }
        guard HKHealthStore.isHealthDataAvailable() else { call.reject("Apple Health is not available", "unavailable"); return }
        Task {
            do { call.resolve(["left": try await self.remove(ids)]) } catch { self.fail(call, error) }
        }
    }

    /// Deletes the meals' correlations and every nutrient sample with their sync identifiers.
    private func remove(_ ids: [String]) async throws -> [String] {
        guard !ids.isEmpty else { return [] }
        let syncIds = ids.flatMap { HealthFitCore.allSyncIds($0) }
        let predicate = HKQuery.predicateForObjects(withMetadataKey: HKMetadataKeySyncIdentifier, allowedValues: syncIds)
        // The correlation first; Apple Health may refuse it on its own (no authorization of its
        // own for correlation types), which never stops the nutrients, the part that counts.
        if let food = foodType {
            await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
                store.deleteObjects(of: food, predicate: predicate) { _, _, _ in cont.resume() }
            }
        }
        var types: [HKObjectType] = []
        for n in HealthFitCore.Nutrient.allCases where writable(n) { if let t = type(n) { types.append(t) } }
        for t in types {
            try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
                store.deleteObjects(of: t, predicate: predicate) { _, _, error in
                    // Nothing of that type: not an error for us.
                    if let error = error, (error as? HKError)?.code != .errorNoData { cont.resume(throwing: error) } else { cont.resume() }
                }
            }
        }
        // What is still there (only checkable with read access to energy; otherwise trust the delete).
        guard let kcal = type(.kcal) else { return [] }
        let still = await samples(kcal, predicate)
        let prefix = HealthFitCore.syncPrefix
        let left = Set(still.compactMap { s -> String? in
            guard let sid = s.metadata?[HKMetadataKeySyncIdentifier] as? String, sid.hasPrefix(prefix) else { return nil }
            let rest = String(sid.dropFirst(prefix.count))
            return ids.first { rest == $0 || rest.hasPrefix($0 + "-") }
        })
        return Array(left)
    }

    // MARK: reading (Habcore Gym and the watch → OpenFIT)

    /// { from: 'YYYY-MM-DD', to?: 'YYYY-MM-DD' } (at most 92 days) → { days: [{ d, active?, basal?, steps? }] }
    /// Apple Health's own daily totals (HKStatisticsCollectionQuery), which count a moment measured
    /// by both the iPhone and the watch once.
    @objc func readDaily(_ call: CAPPluginCall) {
        guard HKHealthStore.isHealthDataAvailable() else { call.reject("Apple Health is not available", "unavailable"); return }
        guard let range = HealthFitCore.dayRange(from: call.getString("from"), to: call.getString("to")) else {
            call.reject("from (YYYY-MM-DD, at most 92 days back) is needed", "failed"); return
        }
        let (start, end) = range
        Task {
            var days: [String: [String: Any]] = [:]
            let parts: [(String, HKQuantityTypeIdentifier, HKUnit)] = [
                ("active", .activeEnergyBurned, .kilocalorie()), ("basal", .basalEnergyBurned, .kilocalorie()), ("steps", .stepCount, .count()),
            ]
            for (key, id, unit) in parts {
                for (d, v) in await self.daily(id, unit, start, end) {
                    var row = days[d] ?? ["d": d]
                    row[key] = v
                    days[d] = row
                }
            }
            call.resolve(["days": days.keys.sorted().compactMap { days[$0] }])
        }
    }

    /// { since: ms } → { records: [{ t, kg, id, origin, clientId? }] }, other apps' weigh-ins (Habcore Gym's included).
    @objc func readWeights(_ call: CAPPluginCall) {
        guard let since = call.getDouble("since"), since.isFinite else { call.reject("since is needed", "failed"); return }
        guard let mass = HKQuantityType.quantityType(forIdentifier: .bodyMass) else { call.resolve(["records": [[String: Any]]()]); return }
        let predicate = HKQuery.predicateForSamples(withStart: Date(timeIntervalSince1970: since / 1000), end: nil)
        Task {
            let rows: [[String: Any]] = await self.samples(mass, predicate).compactMap { $0 as? HKQuantitySample }.compactMap { s in
                let sync = s.metadata?[HKMetadataKeySyncIdentifier] as? String
                let origin = s.sourceRevision.source.bundleIdentifier
                if HealthFitCore.isOwn(syncId: sync, source: origin, bundle: self.bundleId) { return nil }
                var r: [String: Any] = ["t": s.startDate.timeIntervalSince1970 * 1000,
                                        "kg": s.quantity.doubleValue(for: .gramUnit(with: .kilo)),
                                        "id": s.uuid.uuidString, "origin": origin]
                if let sync = sync { r["clientId"] = sync }
                return r
            }
            call.resolve(["records": rows])
        }
    }

    /// { since: ms } → { records: [{ id, sport, type, start, end, kcal?, origin, clientId? }] }
    @objc func readWorkouts(_ call: CAPPluginCall) {
        guard let since = call.getDouble("since"), since.isFinite else { call.reject("since is needed", "failed"); return }
        let predicate = HKQuery.predicateForSamples(withStart: Date(timeIntervalSince1970: since / 1000), end: nil)
        Task {
            let rows: [[String: Any]] = await self.samples(HKObjectType.workoutType(), predicate).compactMap { $0 as? HKWorkout }.compactMap { w in
                let sync = w.metadata?[HKMetadataKeySyncIdentifier] as? String
                let origin = w.sourceRevision.source.bundleIdentifier
                if HealthFitCore.isOwn(syncId: sync, source: origin, bundle: self.bundleId) { return nil }
                var r: [String: Any] = ["id": w.uuid.uuidString, "type": Int(w.workoutActivityType.rawValue),
                                        "sport": HabcoreHealthPlugin.sportName(w.workoutActivityType),
                                        "start": w.startDate.timeIntervalSince1970 * 1000, "end": w.endDate.timeIntervalSince1970 * 1000,
                                        "origin": origin]
                if let kcal = HabcoreHealthPlugin.activeKcal(w), kcal > 0, kcal.isFinite { r["kcal"] = kcal.rounded() }
                if let sync = sync { r["clientId"] = sync }
                return r
            }
            call.resolve(["records": rows])
        }
    }

    static func activeKcal(_ w: HKWorkout) -> Double? {
        if #available(iOS 16.0, *) {
            if let t = HKQuantityType.quantityType(forIdentifier: .activeEnergyBurned),
               let v = w.statistics(for: t)?.sumQuantity()?.doubleValue(for: .kilocalorie()) { return v }
        }
        return w.totalEnergyBurned?.doubleValue(for: .kilocalorie())
    }

    static func sportName(_ type: HKWorkoutActivityType) -> String {
        switch type {
        case .traditionalStrengthTraining, .functionalStrengthTraining, .coreTraining: return "strength"
        case .running: return "run"
        case .walking, .hiking: return "walk"
        case .cycling: return "ride"
        case .swimming: return "swim"
        case .highIntensityIntervalTraining, .mixedCardio, .crossTraining, .elliptical, .stairClimbing, .rowing, .jumpRope: return "cardio"
        case .yoga, .pilates, .flexibility, .mindAndBody: return "yoga"
        default: return "other"
        }
    }

    // MARK: helpers

    private func samples(_ type: HKSampleType, _ predicate: NSPredicate) async -> [HKSample] {
        await withCheckedContinuation { cont in
            let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)
            let q = HKSampleQuery(sampleType: type, predicate: predicate, limit: HabcoreHealthPlugin.maxSamples, sortDescriptors: [sort]) { _, found, _ in
                cont.resume(returning: found ?? [])
            }
            store.execute(q)
        }
    }

    private func daily(_ id: HKQuantityTypeIdentifier, _ unit: HKUnit, _ start: Date, _ end: Date) async -> [(String, Double)] {
        guard let type = HKObjectType.quantityType(forIdentifier: id) else { return [] }
        let fmt = DateFormatter()
        fmt.calendar = Calendar(identifier: .gregorian)
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.timeZone = TimeZone.current
        fmt.dateFormat = "yyyy-MM-dd"
        return await withCheckedContinuation { cont in
            let q = HKStatisticsCollectionQuery(quantityType: type,
                                                quantitySamplePredicate: HKQuery.predicateForSamples(withStart: start, end: end),
                                                options: .cumulativeSum, anchorDate: start, intervalComponents: DateComponents(day: 1))
            q.initialResultsHandler = { _, results, _ in
                var rows: [(String, Double)] = []
                results?.enumerateStatistics(from: start, to: end) { stat, _ in
                    let v = stat.sumQuantity()?.doubleValue(for: unit) ?? 0
                    if v > 0, v.isFinite { rows.append((fmt.string(from: stat.startDate), v.rounded())) }
                }
                cont.resume(returning: rows)
            }
            store.execute(q)
        }
    }

    private func fail(_ call: CAPPluginCall, _ error: Error) {
        if let hk = error as? HKError, hk.code == .errorAuthorizationDenied || hk.code == .errorAuthorizationNotDetermined {
            call.reject("Apple Health permission not granted", "permission")
        } else if !HKHealthStore.isHealthDataAvailable() {
            call.reject("Apple Health is not available", "unavailable")
        } else {
            call.reject(error.localizedDescription, "failed")
        }
    }
}
