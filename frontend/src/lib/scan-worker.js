// Wątek roboczy skanera: dekodowanie klatek (zxing-wasm) poza wątkiem interfejsu.
// Wiadomość: { id, image: ImageData | Blob, photo: bool } → { id, hit: { code, format } | null, error?: string }
import { zxingDecode, zxingDecodePhoto, loadZxing, OPTS_VIDEO } from './zxing.js'

self.onmessage = async e => {
  const { id, image, photo, warm } = e.data || {}
  try {
    if (warm) { await loadZxing(); self.postMessage({ id, hit: null }); return }
    self.postMessage({ id, hit: photo ? await zxingDecodePhoto(image) : await zxingDecode(image, OPTS_VIDEO) })
  } catch (err) {
    self.postMessage({ id, hit: null, error: String(err?.message || err) })
  }
}
