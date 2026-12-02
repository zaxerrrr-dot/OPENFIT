// Skaner kodów w przeglądarce (PWA): EAN-13 / EAN-8 / UPC-A / UPC-E z klatki wideo albo zdjęcia.
// Kolejność: 1) BarcodeDetector przeglądarki (Chrome/Edge na Androidzie, Chrome na macOS), 2) zxing-cpp
// w WebAssembly (lib/zxing.js) w wątku roboczym – to jest ścieżka Safari / PWA na iOS, gdzie BarcodeDetector
// nie istnieje, 3) gdy WebAssembly / Worker zawiodą (albo plik .wasm jeszcze się wczytuje) – własny czytnik 1D
// z Habcore Gym (lib/barcode.js). Aplikacja iOS używa skanera natywnego (lib/scan.js).
import { decodeBarcodeImage } from './barcode.js'
import { normalizeProductCode } from './scan.js'

// kod z klawiatury lub skanera → znormalizowany kod produktu (EAN-13 / EAN-8; UPC-A i UPC-E → EAN-13) albo null
export function normalizeEan(raw) {
  return normalizeProductCode(String(raw ?? '').replace(/\D/g, ''))
}

// ------------------------------------------------------------------ silniki --

let _detector = null
function nativeDetector() {
  if (_detector !== null) return _detector
  try { _detector = typeof BarcodeDetector === 'function' ? new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] }) : false } catch { _detector = false }
  return _detector
}

// zxing: najpierw wątek roboczy; gdy się nie uruchomi – ten sam dekoder w wątku głównym; gdy i to zawiedzie – null.
let _engine = null   // Promise<{ decode(image, photo) → Promise<{code,format}|null>, kind }>
let _engineNow = null
const WARM_MS = 20000
function workerEngine() {
  return new Promise((resolve, reject) => {
    let w
    try { w = new Worker(new URL('./scan-worker.js', import.meta.url), { type: 'module' }) } catch (e) { return reject(e) }
    let seq = 0
    const waiting = new Map()
    w.onmessage = e => { const p = waiting.get(e.data?.id); if (p) { waiting.delete(e.data.id); e.data.error ? p.reject(new Error(e.data.error)) : p.resolve(e.data.hit) } }
    w.onerror = e => { e.preventDefault?.(); for (const p of waiting.values()) p.reject(new Error('worker')); waiting.clear() }
    const call = (msg, transfer) => new Promise((res, rej) => { const id = ++seq; waiting.set(id, { resolve: res, reject: rej }); w.postMessage({ ...msg, id }, transfer || []) })
    const t = setTimeout(() => { w.terminate(); reject(new Error('worker timeout')) }, WARM_MS)
    call({ warm: true }).then(() => {
      clearTimeout(t)
      resolve({
        kind: 'worker',
        decode: (image, photo) => call({ image, photo }, image && image.data ? [image.data.buffer] : [])
      })
    }, e => { clearTimeout(t); w.terminate(); reject(e) })
  })
}
async function mainEngine() {
  const z = await import('./zxing.js')
  await z.loadZxing()
  return { kind: 'main', decode: (image, photo) => (photo ? z.zxingDecodePhoto(image) : z.zxingDecode(image, z.OPTS_VIDEO)) }
}
export function zxingEngine() {
  if (!_engine) {
    _engine = (typeof Worker === 'function' ? workerEngine() : Promise.reject(new Error('no worker')))
      .catch(() => mainEngine())
      .then(e => (_engineNow = e), () => { _engine = null; _engineNow = false; return null })
  }
  return _engine
}
/** Tylko testy: podstawienie silnika ({ decode, kind }) albo reset (null). */
export function setEngineForTests(e) { _engineNow = e || null; _engine = e ? Promise.resolve(e) : null; _detector = null }
export const engineKind = () => (_engineNow ? _engineNow.kind : _engineNow === false ? 'legacy' : 'loading')

// ------------------------------------------------------------------ klatki --

// Widoczny fragment klatki: <video> ma object-fit: cover w ramce o innych proporcjach (np. 4:3 przy
// pionowym 9:16 z iPhone'a), więc liczymy, co użytkownik widzi, i z tego bierzemy środek przy celowniku.
export function visibleRect(vw, vh, cw, ch) {
  if (!cw || !ch) return { x: 0, y: 0, w: vw, h: vh }
  const s = Math.max(cw / vw, ch / vh)
  const w = Math.min(vw, cw / s), h = Math.min(vh, ch / s)
  return { x: (vw - w) / 2, y: (vh - h) / 2, w, h }
}
// mode 'frame': okolice celownika (ramka .cam-frame ma 78% × 42% – bierzemy z zapasem 94% × 64%), 'full': cały widok
export function regionOf(vis, mode) {
  if (mode !== 'frame') return vis
  const w = vis.w * 0.94, h = vis.h * 0.64
  return { x: vis.x + (vis.w - w) / 2, y: vis.y + (vis.h - h) / 2, w, h }
}

let _canvas = null
function canvas(w, h) {
  if (!_canvas) _canvas = document.createElement('canvas')
  if (_canvas.width !== w) _canvas.width = w
  if (_canvas.height !== h) _canvas.height = h
  return _canvas
}
/** Fragment źródła (wideo / obraz) → canvas o dłuższym boku ≤ max (bez powiększania). */
export function grab(source, { region, max = 1280 } = {}) {
  const sw = source.videoWidth || source.naturalWidth || source.width || 0
  const sh = source.videoHeight || source.naturalHeight || source.height || 0
  if (!sw || !sh) return null
  const r = region || { x: 0, y: 0, w: sw, h: sh }
  const k = Math.min(1, max / Math.max(r.w, r.h))
  const w = Math.max(1, Math.round(r.w * k)), h = Math.max(1, Math.round(r.h * k))
  const c = canvas(w, h)
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, w, h)
  return { canvas: c, ctx, w, h }
}

async function decodeGrabbed(g, photo) {
  const det = nativeDetector()
  if (det) {
    try {
      const found = await det.detect(g.canvas)
      for (const b of found || []) { const code = normalizeEan(b.rawValue); if (code) return code }
      if (!photo) return null   // klatki: BarcodeDetector jest dobry i szybki – nie dokładamy drugiego dekodera
    } catch { /* dalej zxing */ }
  }
  const image = g.ctx.getImageData(0, 0, g.w, g.h)
  const eng = _engineNow || (photo ? await zxingEngine() : null)
  if (eng) {
    try { const hit = await eng.decode(image, photo); return hit ? hit.code : null } catch { /* stary czytnik niżej */ }
  }
  const hit = decodeBarcodeImage(eng ? g.ctx.getImageData(0, 0, g.w, g.h) : image)   // bufor mógł pójść do wątku
  return hit && /^(ean13|ean8|upca)$/.test(hit.fmt) ? normalizeEan(hit.value) : null
}

/** Jedna próba odczytu ze źródła (klatka wideo, obraz). opts: { mode: 'frame'|'full', box: {w,h}, max } */
export async function decodeSource(source, { mode = 'full', box, max } = {}) {
  const sw = source.videoWidth || source.naturalWidth || source.width || 0
  const sh = source.videoHeight || source.naturalHeight || source.height || 0
  if (!sw || !sh) return null
  const region = regionOf(visibleRect(sw, sh, box?.w, box?.h), mode)
  const g = grab(source, { region, max: max || (mode === 'frame' ? 1280 : 960) })
  return g ? decodeGrabbed(g, false) : null
}

/** Zdjęcie kodu (plik z aparatu / galerii) → kod albo null. Dokładniej niż klatki (obrót, odszumianie). */
export async function decodeFile(file) {
  zxingEngine()
  const bmp = await createImageBitmap(file)
  try {
    for (const max of [1600, 2400, 1000]) {
      const g = grab(bmp, { max })
      if (!g) return null
      const code = await decodeGrabbed(g, true)
      if (code) return code
      if (Math.max(bmp.width, bmp.height) <= max) break
    }
    return null
  } finally { bmp.close?.() }
}

/**
 * Pętla skanowania wideo: ~8 prób/s, na zmianę okolica celownika (ostrzej) i cały widok; dekodowanie w
 * wątku roboczym, więc interfejs nie stoi. onCode(kod) raz, potem pętla się kończy. Zwraca stop().
 */
export function scanVideo(video, onCode, { interval = 120 } = {}) {
  let stopped = false, timer = null, n = 0
  zxingEngine()
  const tick = async () => {
    if (stopped) return
    const t0 = Date.now()
    if (video.readyState >= 2 && video.videoWidth) {
      let code = null
      try { code = await decodeSource(video, { mode: n++ % 3 === 2 ? 'full' : 'frame', box: { w: video.clientWidth, h: video.clientHeight } }) } catch { /* następna klatka */ }
      if (stopped) return
      if (code) { stopped = true; return onCode(code) }
    }
    timer = setTimeout(tick, Math.max(15, interval - (Date.now() - t0)))
  }
  tick()
  return () => { stopped = true; clearTimeout(timer) }
}
