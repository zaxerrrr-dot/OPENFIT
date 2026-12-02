// Zaślepki API Apple/Capacitora – TYLKO do sprawdzenia typów kodu Swift aplikacji na Linuksie
// (scripts/ios/sprawdz-swift.sh). Sygnatury przepisane z SDK iOS / Capacitor 8 dla wywołań, których
// używa HabcoreHealthPlugin.swift i MainViewController.swift. Nie są budowane w Xcode.
import Foundation

// MARK: UIKit
final class UIApplication { static let shared = UIApplication(); struct OpenExternalURLOptionsKey: Hashable { let rawValue: String }
    func open(_ url: URL, options: [OpenExternalURLOptionsKey: Any] = [:], completionHandler: ((Bool) -> Void)? = nil) {} }

// MARK: Capacitor
typealias PluginCallResultData = [String: Any]
let CAPPluginReturnPromise = "promise"
final class CAPPluginMethod { init(name: String, returnType: String) {} }
protocol CAPBridgedPlugin { var identifier: String { get }; var jsName: String { get }; var pluginMethods: [CAPPluginMethod] { get } }
class CAPPluginCall {
    func getArray(_ key: String) -> [Any]? { nil }
    func getBool(_ key: String) -> Bool? { nil }
    func getDouble(_ key: String) -> Double? { nil }
    func getString(_ key: String) -> String? { nil }
    func resolve() {}
    func resolve(_ data: PluginCallResultData) {}
    func reject(_ message: String, _ code: String? = nil, _ error: Error? = nil, _ data: PluginCallResultData? = nil) {}
}
class CAPPlugin: NSObject { func requestPermissions(_ call: CAPPluginCall) {} }
protocol CAPBridgeProtocol: AnyObject { func registerPluginInstance(_ pluginInstance: CAPPlugin) }
class CAPBridgeViewController { var bridge: CAPBridgeProtocol? { nil }; func capacitorDidLoad() {} }

// MARK: HealthKit
let HKMetadataKeySyncIdentifier = "HKMetadataKeySyncIdentifier"
let HKMetadataKeySyncVersion = "HKMetadataKeySyncVersion"
let HKMetadataKeyFoodType = "HKFoodType"
let HKSampleSortIdentifierStartDate = "startDate"
let HKObjectQueryNoLimit = 0
struct HKQuantityTypeIdentifier: Hashable { let rawValue: String
    static let dietaryEnergyConsumed = Self(rawValue: "a"), dietaryProtein = Self(rawValue: "b"), dietaryCarbohydrates = Self(rawValue: "c"),
               dietaryFatTotal = Self(rawValue: "d"), dietaryFiber = Self(rawValue: "e"), dietarySugar = Self(rawValue: "f"),
               dietaryFatSaturated = Self(rawValue: "g"), dietarySodium = Self(rawValue: "h"), bodyMass = Self(rawValue: "i"),
               activeEnergyBurned = Self(rawValue: "j"), basalEnergyBurned = Self(rawValue: "k"), stepCount = Self(rawValue: "l") }
struct HKCorrelationTypeIdentifier: Hashable { let rawValue: String; static let food = Self(rawValue: "food") }
enum HKAuthorizationStatus: Int { case notDetermined, sharingDenied, sharingAuthorized }
enum HKAuthorizationRequestStatus: Int { case unknown, shouldRequest, unnecessary }
struct HKError: Error { enum Code: Int { case errorHealthDataUnavailable, errorAuthorizationDenied, errorAuthorizationNotDetermined, errorNoData }
    let code: Code; init(_ c: Code) { code = c } }
enum HKMetricPrefix { case milli, kilo }
final class HKUnit { static func kilocalorie() -> HKUnit { HKUnit() }; static func gram() -> HKUnit { HKUnit() }
    static func gramUnit(with p: HKMetricPrefix) -> HKUnit { HKUnit() }; static func count() -> HKUnit { HKUnit() } }
final class HKQuantity { init(unit: HKUnit, doubleValue: Double) {}; func doubleValue(for unit: HKUnit) -> Double { 0 } }
class HKObjectType: NSObject {
    static func workoutType() -> HKWorkoutType { HKWorkoutType() }
    static func quantityType(forIdentifier id: HKQuantityTypeIdentifier) -> HKQuantityType? { nil }
}
class HKSampleType: HKObjectType {}
class HKQuantityType: HKSampleType {}
class HKWorkoutType: HKSampleType {}
class HKCorrelationType: HKSampleType { static func correlationType(forIdentifier id: HKCorrelationTypeIdentifier) -> HKCorrelationType? { nil } }
final class HKSource { var bundleIdentifier: String { "" } }
final class HKSourceRevision { var source: HKSource { HKSource() } }
class HKObject: NSObject { var uuid: UUID { UUID() }; var metadata: [String: Any]? { nil }; var sourceRevision: HKSourceRevision { HKSourceRevision() } }
class HKSample: HKObject { var startDate: Date { Date() }; var endDate: Date { Date() } }
final class HKQuantitySample: HKSample { var quantity: HKQuantity { HKQuantity(unit: .count(), doubleValue: 0) }
    init(type: HKQuantityType, quantity: HKQuantity, start: Date, end: Date, metadata: [String: Any]?) {} }
final class HKCorrelation: HKSample { init(type: HKCorrelationType, start: Date, end: Date, objects: Set<HKSample>, metadata: [String: Any]?) {} }
enum HKWorkoutActivityType: UInt { case other, traditionalStrengthTraining, functionalStrengthTraining, coreTraining, running, walking, hiking,
    cycling, swimming, highIntensityIntervalTraining, mixedCardio, crossTraining, elliptical, stairClimbing, rowing, jumpRope, yoga, pilates,
    flexibility, mindAndBody }
final class HKStatistics { var startDate: Date { Date() }; func sumQuantity() -> HKQuantity? { nil } }
final class HKWorkout: HKSample { var workoutActivityType: HKWorkoutActivityType { .other }; var totalEnergyBurned: HKQuantity? { nil }
    func statistics(for type: HKQuantityType) -> HKStatistics? { nil } }
struct HKQueryOptions: OptionSet { let rawValue: UInt }
struct HKStatisticsOptions: OptionSet { let rawValue: UInt; static let cumulativeSum = HKStatisticsOptions(rawValue: 16) }
class HKQuery: NSObject {
    static func predicateForSamples(withStart s: Date?, end: Date?, options: HKQueryOptions = []) -> NSPredicate { NSPredicate(value: true) }
    static func predicateForObjects(withMetadataKey key: String, allowedValues: [Any]) -> NSPredicate { NSPredicate(value: true) }
}
final class HKSampleQuery: HKQuery { init(sampleType: HKSampleType, predicate: NSPredicate?, limit: Int, sortDescriptors: [NSSortDescriptor]?,
                                          resultsHandler: @escaping (HKSampleQuery, [HKSample]?, Error?) -> Void) {} }
final class HKStatisticsCollection { func enumerateStatistics(from: Date, to: Date, with block: @escaping (HKStatistics, UnsafeMutablePointer<ObjCBool>) -> Void) {} }
final class HKStatisticsCollectionQuery: HKQuery {
    var initialResultsHandler: ((HKStatisticsCollectionQuery, HKStatisticsCollection?, Error?) -> Void)?
    init(quantityType: HKQuantityType, quantitySamplePredicate: NSPredicate?, options: HKStatisticsOptions, anchorDate: Date, intervalComponents: DateComponents) {}
}
final class HKHealthStore {
    static func isHealthDataAvailable() -> Bool { false }
    func authorizationStatus(for type: HKObjectType) -> HKAuthorizationStatus { .notDetermined }
    func getRequestStatusForAuthorization(toShare: Set<HKSampleType>, read: Set<HKObjectType>, completion: @escaping (HKAuthorizationRequestStatus, Error?) -> Void) {}
    func requestAuthorization(toShare: Set<HKSampleType>?, read: Set<HKObjectType>?, completion: @escaping (Bool, Error?) -> Void) {}
    func save(_ object: HKObject) async throws {}
    func deleteObjects(of type: HKObjectType, predicate: NSPredicate, withCompletion: @escaping (Bool, Int, Error?) -> Void) {}
    func execute(_ query: HKQuery) {}
}

// Foundation na Linuksie nie ma NSSortDescriptor(key:ascending:) (brak KVC); linux.sed podmienia wywołanie.
func linuxSortDescriptor(key: String, ascending: Bool) -> NSSortDescriptor { fatalError("tylko sprawdzenie typów") }
