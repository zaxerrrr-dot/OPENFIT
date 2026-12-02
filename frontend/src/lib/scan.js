// Skaner kodów kreskowych produktów w aplikacji iOS: @capacitor-mlkit/barcode-scanning (Apache-2.0),
// natywny ekran ML Kit (jak w Habcore Gym, lib/scan.js). Tylko EAN-13, EAN-8, UPC-A (i UPC-E,
// które ML Kit czasem zgłasza dla krótkich kodów). W PWA skaner jest przeglądarkowy (agent C,
// components/Scanner.jsx) – tu tylko część natywna i wspólne sprawdzanie kodu.
//
// scanBarcode() → { value: '5900000000017', format: 'ean13' } | null (anulowano / nic nie znaleziono)
// Rzuca Error z .code: 'unsupported' (nie aplikacja iOS / brak aparatu), 'permission-denied'
// (odmowa dostępu do aparatu – pokaż „Ustawienia > OpenFIT > Aparat”, openScanSettings()),
// 'invalid' (odczytany kod nie jest poprawnym EAN/UPC – zła suma kontrolna).

let injected = null
let loading = null
/** Tylko testy: atrapa modułu { BarcodeScanner, BarcodeFormat }. */
export function setScannerForTests(m) { injected = m; loading = null }

function isNativeIOS() {
  const C = globalThis.Capacitor
  try { return !!(C && C.isNativePlatform && C.isNativePlatform() && C.getPlatform && C.getPlatform() === 'ios') } catch { return false }
}

// Moduł w zwykłym obiekcie (Proxy z registerPlugin odpowiada na `then` – patrz health-apple.js).
function scanner() {
  if (injected) return Promise.resolve({ m: injected })
  if (!loading) {
    loading = !isNativeIOS()
      ? Promise.resolve({ m: null })
      : import('@capacitor-mlkit/barcode-scanning').then(m => ({ m })).catch(() => ({ m: null }))
  }
  return loading
}

const err = code => Object.assign(new Error(code), { code })

// ---------------------------------------------------------------- kod: sprawdzanie i postać --

function checkDigit(body) {
  let sum = 0
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = 4 - w) sum += Number(body[i]) * w
  return (10 - (sum % 10)) % 10
}
export const gtinValid = v => /^\d{8}$|^\d{12,14}$/.test(v) && checkDigit(v.slice(0, -1)) === Number(v[v.length - 1])

// UPC-E → UPC-A (12 cyfr), wg reguł GS1 (ostatnia cyfra korpusu wybiera rozwinięcie).
export function upcEtoA(e) {
  if (!/^[01]\d{7}$/.test(e)) return null
  const ns = e[0], d = e.slice(1, 7), cd = e[7]
  let body
  switch (d[5]) {
    case '0': case '1': case '2': body = d.slice(0, 2) + d[5] + '0000' + d.slice(2, 5); break
    case '3': body = d.slice(0, 3) + '00000' + d.slice(3, 5); break
    case '4': body = d.slice(0, 4) + '00000' + d[4]; break
    default: body = d.slice(0, 5) + '0000' + d[5]
  }
  return ns + body + cd
}

/**
 * Surowy odczyt → kod produktu do szukania w bazach: EAN-13 (UPC-A dostaje wiodące 0, jak w Open
 * Food Facts), EAN-8 bez zmian; UPC-E rozwinięte do UPC-A → EAN-13. null, gdy to nie jest poprawny
 * kod produktu.
 */
export function normalizeProductCode(raw) {
  let v = String(raw ?? '').replace(/\s+/g, '')
  if (!/^\d+$/.test(v)) return null
  if (v.length === 8 && !gtinValid(v)) { const a = upcEtoA(v); if (a) v = a }
  if (v.length === 12) v = '0' + v
  if (v.length === 14 && v[0] === '0') v = v.slice(1)
  if (!(v.length === 8 || v.length === 13)) return null
  return gtinValid(v) ? v : null
}

const FORMAT = { EAN_13: 'ean13', EAN_8: 'ean8', UPC_A: 'upca', UPC_E: 'upce' }
const fmtOf = f => FORMAT[String(f || '').toUpperCase()] || String(f || '').toLowerCase() || null

// ---------------------------------------------------------------- natywny skaner --

export async function scanSupported() {
  const { m } = await scanner()
  if (!m) return false
  try { return !!(await m.BarcodeScanner.isSupported()).supported } catch { return false }
}

/** 'granted' | 'denied' | 'prompt' | 'unsupported' – do pokazania stanu przed skanowaniem. */
export async function scanPermission() {
  const { m } = await scanner()
  if (!m) return 'unsupported'
  try {
    const { camera } = await m.BarcodeScanner.checkPermissions()
    return camera === 'granted' || camera === 'limited' ? 'granted' : camera === 'denied' ? 'denied' : 'prompt'
  } catch { return 'unsupported' }
}

export async function scanBarcode() {
  const { m } = await scanner()
  if (!m) throw err('unsupported')
  const { BarcodeScanner, BarcodeFormat = {} } = m
  if (!(await BarcodeScanner.isSupported()).supported) throw err('unsupported')
  let { camera } = await BarcodeScanner.checkPermissions()
  if (camera !== 'granted' && camera !== 'limited') ({ camera } = await BarcodeScanner.requestPermissions())
  if (camera !== 'granted' && camera !== 'limited') throw err('permission-denied')
  const formats = [BarcodeFormat.Ean13, BarcodeFormat.Ean8, BarcodeFormat.UpcA, BarcodeFormat.UpcE].filter(Boolean)
  let barcodes
  try {
    ({ barcodes } = await BarcodeScanner.scan(formats.length ? { formats } : undefined))
  } catch (e) {
    // zamknięcie ekranu skanera = anulowanie, nie błąd
    if (/cancel/i.test(String(e?.message || e?.code || ''))) return null
    throw e
  }
  if (!barcodes || !barcodes.length) return null
  const b = barcodes[0]
  const value = normalizeProductCode(b.rawValue || b.displayValue)
  if (!value) throw err('invalid')
  return { value, format: fmtOf(b.format) }
}

/** Ustawienia aplikacji w iOS (zgoda na aparat po odmowie). */
export async function openScanSettings() {
  const { m } = await scanner()
  if (m && m.BarcodeScanner.openSettings) await m.BarcodeScanner.openSettings()
}
