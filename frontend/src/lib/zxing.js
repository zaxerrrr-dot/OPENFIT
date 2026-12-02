// Dekoder kodów produktów: zxing-cpp w WebAssembly (pakiet zxing-wasm, MIT; silnik zxing-cpp, Apache-2.0 – NOTICE).
// Działa wszędzie, gdzie jest WebAssembly – także w Safari / PWA na iOS, które nie ma BarcodeDetector.
// Plik .wasm jest częścią budowy aplikacji (assets/, ten sam adres co reszta, bez CDN – domyślny locateFile
// zxing-wasm wskazuje jsDelivr, dlatego zawsze go podmieniamy). Używany w wątku roboczym (scan-worker.js)
// i – gdy Worker się nie uruchomi – w wątku głównym (scan-web.js).
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'
import { normalizeProductCode, upcEtoA } from './scan.js'

export const ZXING_WASM_URL = wasmUrl
export const PRODUCT_FORMATS = ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E']
// zxing-wasm 3 zgłasza nazwy bez myślnika (EAN13, UPCA…), starsze – z myślnikiem; przyjmujemy obie
const FMT = { EAN13: 'ean13', EAN8: 'ean8', UPCA: 'upca', UPCE: 'upce' }
const fmtKey = f => String(f || '').replace(/[-\s]/g, '').toUpperCase()

let ready = null
/** Tylko testy (node): bajty pliku .wasm zamiast pobierania go z adresu. */
export function setZxingWasmBinaryForTests(bytes) { ready = Promise.resolve(prepareZXingModule({ overrides: { wasmBinary: bytes }, fireImmediately: true })) }

export function loadZxing() {
  if (!ready) {
    ready = Promise.resolve(prepareZXingModule({
      overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? new URL(wasmUrl, self.location.href).href : prefix + path) },
      fireImmediately: true
    }))
    ready.catch(() => { ready = null })   // następna próba pobierze plik ponownie (np. po powrocie sieci)
  }
  return ready
}

// Wynik zxing → kod produktu (EAN-13 / EAN-8; UPC-A i UPC-E rozwinięte do EAN-13) z poprawną sumą kontrolną.
export function productCodeOf(r) {
  const f = fmtKey(r?.format)
  if (!r || r.isValid === false || !FMT[f]) return null
  const text = String(r.text || '').replace(/\D/g, '')
  // UPC-E: zxing-wasm 3 podaje już rozwinięty kod (13 cyfr); 8 cyfr (postać skrócona) rozwijamy sami
  if (f === 'UPCE' && text.length <= 8) { const a = upcEtoA(text.padStart(8, '0')); return a ? normalizeProductCode(a) : null }
  return normalizeProductCode(text)
}

// Opcje: wideo – szybko (klatek jest dużo), zdjęcie – dokładnie (obrót, odwrócone kolory, odszumianie).
export const OPTS_VIDEO = { formats: PRODUCT_FORMATS, tryHarder: true, tryRotate: true, tryInvert: false, tryDownscale: true, tryDenoise: false, maxNumberOfSymbols: 1, minLineCount: 2 }
export const OPTS_PHOTO = { formats: PRODUCT_FORMATS, tryHarder: true, tryRotate: true, tryInvert: true, tryDownscale: true, tryDenoise: true, maxNumberOfSymbols: 4, minLineCount: 1 }

/** ImageData | Blob → { code, format } | null. */
export async function zxingDecode(input, opts = OPTS_VIDEO) {
  await loadZxing()
  const results = await readBarcodes(input, opts)
  for (const r of results || []) { const code = productCodeOf(r); if (code) return { code, format: FMT[fmtKey(r.format)] } }
  return null
}

// Obrót obrazu (ImageData) o kąt w stopniach, bez canvasa (działa w wątku roboczym i w testach); rozmiar bez zmian,
// rogi poza kadrem – białe. Linie skanowania czytnika 1D są poziome/pionowe, więc kod przekrzywiony o ~45° trzeba
// obrócić; ±45° razem z obrotem o 90° w samym zxing pokrywa każdy kąt z zapasem ±22°.
export function rotateImage(img, deg) {
  const { width: w, height: h, data } = img
  const out = new Uint8ClampedArray(w * h * 4).fill(255)
  const a = -deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), cx = w / 2, cy = h / 2
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = Math.round(cx + (x - cx) * c - (y - cy) * s), sy = Math.round(cy + (x - cx) * s + (y - cy) * c)
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue
      const i = (y * w + x) * 4, j = (sy * w + sx) * 4
      out[i] = data[j]; out[i + 1] = data[j + 1]; out[i + 2] = data[j + 2]
    }
  }
  return { width: w, height: h, data: out }
}

/** Zdjęcie: dokładne opcje, a gdy nic – próby z obrotem o ±45°. */
export async function zxingDecodePhoto(img) {
  const copy = () => ({ width: img.width, height: img.height, data: img.data.slice() })
  const first = await zxingDecode(img.data ? copy() : img, OPTS_PHOTO)
  if (first || !img.data) return first
  for (const deg of [45, -45]) { const hit = await zxingDecode(rotateImage(img, deg), OPTS_PHOTO); if (hit) return hit }
  return null
}
