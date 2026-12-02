// Styk z aplikacją natywną (agent D). Front nie importuje wtyczek Capacitora – aplikacja iOS
// rejestruje tu swoje możliwości przy starcie (lib/scan.js, lib/health-*.js agenta D):
//
//   registerNative({
//     scan:   async () => ({ value: '5900000000017' }) | null,      // natywny skaner (ML Kit / VisionKit)
//     health: { status: async () => ({ available, write, read }),    // Apple Zdrowie
//               request: async () => ({ write, read }),
//               setWrite: async on => {}, syncNow: async () => ({ written, read }) }
//   })
//
// Gdy nic nie zarejestrowano (PWA), skaner działa w przeglądarce (components/Scanner.jsx),
// a ekran Apple Zdrowie pokazuje stan „tylko w aplikacji na iPhonie”.
let native = {}
const listeners = new Set()
export function registerNative(caps) { native = { ...native, ...caps }; listeners.forEach(fn => fn()) }
export const nativeScan = () => native.scan || null
export const nativeHealth = () => native.health || null
export const isNative = () => !!(globalThis.Capacitor && globalThis.Capacitor.isNativePlatform && globalThis.Capacitor.isNativePlatform())
export const onNativeChange = fn => { listeners.add(fn); return () => listeners.delete(fn) }
if (typeof window !== 'undefined') window.HabcoreFit = { registerNative }
