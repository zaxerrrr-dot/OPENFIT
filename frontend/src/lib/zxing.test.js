// @vitest-environment node
// Dekoder skanera (zxing-wasm) na syntetycznych obrazach kodów: EAN-13 / EAN-8 / UPC-A / UPC-E, różne wielkości,
// obrót, perspektywa, rozmycie, szum, nierówne światło (src/testy/kody-syntetyczne.js). Dla porównania ten sam
// zestaw przez stary własny czytnik (lib/barcode.js) – to on był jedyną ścieżką na iOS.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, it, expect, beforeAll } from 'vitest'
import { setZxingWasmBinaryForTests, zxingDecode, zxingDecodePhoto, productCodeOf, OPTS_VIDEO } from './zxing.js'
import { decodeBarcodeImage } from './barcode.js'
import { normalizeEan } from './scan-web.js'
import { renderCode, przypadki } from '../testy/kody-syntetyczne.js'

const require = createRequire(import.meta.url)
beforeAll(() => { setZxingWasmBinaryForTests(readFileSync(require.resolve('zxing-wasm/reader/zxing_reader.wasm'))) })

const CASES = przypadki()
const legacy = img => { const h = decodeBarcodeImage(img); return h && /^(ean13|ean8|upca)$/.test(h.fmt) ? normalizeEan(h.value) : null }

describe('zxing-wasm – kody produktów', () => {
  it('łatwe obrazy: każdy kod odczytany poprawnie (tryb wideo)', async () => {
    const easy = CASES.filter(c => c.set === 'łatwe')
    for (const c of easy) {
      const hit = await zxingDecode(renderCode(c), OPTS_VIDEO)
      expect(hit?.code, `${c.bcid} ${c.text} moduł ${c.module}`).toBe(c.expect)
    }
  })

  // Skuteczność na zestawach: trudne – progi; skrajne – tylko pomiar (do raportu). Stary czytnik – dla porównania.
  const measure = async set => {
    const list = CASES.filter(c => c.set === set)
    let video = 0, photo = 0, old = 0, wrong = 0, ms = 0
    const misses = []
    for (const c of list) {
      const img = renderCode(c)
      const t0 = performance.now()
      const v = await zxingDecode({ ...img, data: img.data.slice() }, OPTS_VIDEO)
      ms += performance.now() - t0
      const p = v || await zxingDecodePhoto(img)
      const l = legacy(img)
      if (v?.code === c.expect) video++
      if (p?.code === c.expect) photo++; else misses.push(`${c.bcid}:${JSON.stringify({ m: c.module, a: c.angle, b: c.blur, n: c.noise, p: c.persp, l: c.light })}`)
      if (l === c.expect) old++
      for (const x of [v?.code, p?.code, l]) if (x && x !== c.expect) wrong++
    }
    const pct = n => Math.round(100 * n / list.length)
    console.log(`[skaner] ${set}: ${list.length} obrazów 640×480 · zxing klatka ${pct(video)}% (śr. ${(ms / list.length).toFixed(1)} ms) · zxing zdjęcie ${pct(photo)}% · stary czytnik ${pct(old)}% · błędne odczyty ${wrong}`)
    if (misses.length) console.log(`[skaner] ${set} – nieodczytane nawet jako zdjęcie:`, misses.join(' '))
    return { video: video / list.length, photo: photo / list.length, old: old / list.length, wrong }
  }

  it('trudne obrazy: klatka ≥ 90%, zdjęcie ≥ 95%, zero błędnych odczytów', async () => {
    const r = await measure('trudne')
    expect(r.wrong).toBe(0)
    expect(r.video).toBeGreaterThanOrEqual(0.9)
    expect(r.photo).toBeGreaterThanOrEqual(0.95)
    expect(r.video).toBeGreaterThan(r.old)
  }, 120000)

  it('skrajne obrazy: pomiar, zero błędnych odczytów', async () => {
    const r = await measure('skrajne')
    expect(r.wrong).toBe(0)
    expect(r.photo).toBeGreaterThanOrEqual(r.video)
  }, 120000)

  it('duża klatka 1280×720 z małym kodem z boku kadru', async () => {
    const hit = await zxingDecode(renderCode({ bcid: 'ean13', text: '5901234123457', width: 1280, height: 720, module: 2.2, cx: 900, cy: 300, noise: 8, blur: 1 }))
    expect(hit?.code).toBe('5901234123457')
  })

  it('pusty obraz / sam szum → null', async () => {
    const w = 320, h = 240, data = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < data.length; i++) data[i] = (i % 4 === 3) ? 255 : (i * 7919) % 251
    expect(await zxingDecode({ width: w, height: h, data })).toBeNull()
  })

  it('productCodeOf: suma kontrolna, UPC-A → EAN-13, UPC-E → EAN-13, inne formaty odrzucone', () => {
    expect(productCodeOf({ format: 'EAN-13', text: '5901234123457', isValid: true })).toBe('5901234123457')
    expect(productCodeOf({ format: 'EAN-13', text: '5901234123458', isValid: true })).toBeNull()
    expect(productCodeOf({ format: 'UPC-A', text: '036000291452', isValid: true })).toBe('0036000291452')
    expect(productCodeOf({ format: 'UPC-E', text: '01234565', isValid: true })).toBe('0012345000065')
    expect(productCodeOf({ format: 'UPCE', text: '0012345000065', isValid: true })).toBe('0012345000065')
    expect(productCodeOf({ format: 'EAN-8', text: '96385074', isValid: true })).toBe('96385074')
    expect(productCodeOf({ format: 'QRCode', text: '5901234123457', isValid: true })).toBeNull()
    expect(productCodeOf({ format: 'EAN-13', text: '5901234123457', isValid: false })).toBeNull()
  })
})
