// TYLKO TESTY (vitest + E2E skanera) – nie trafia do budowy aplikacji. Syntetyczne „zdjęcia” kodów produktów:
// wzór kresek z bwip-js (MIT, devDependency), a rysowanie własne, żeby sterować tym, co psuje odczyt z aparatu:
// wielkość modułu, obrót, perspektywa, rozmycie (nieostrość), szum, nierówne światło, tło.
import bwipjs from 'bwip-js'

const QUIET = 11   // strefa ciszy w modułach

/** Szerokości kresek / przerw (pierwsza – kreska) i liczba modułów. bcid: ean13 | ean8 | upca | upce. */
export function pattern(bcid, text) {
  const sbs = bwipjs.raw({ bcid, text })[0].sbs
  const edges = [0]
  for (const w of sbs) edges.push(edges[edges.length - 1] + w)
  return { sbs, edges, modules: edges[edges.length - 1] }
}

// Homografia: 4 punkty src → 4 punkty dst (macierz 3×3 jako tablica 9 liczb), rozwiązanie układu 8×8.
function homography(src, dst) {
  const A = [], b = []
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i]
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u)
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v)
  }
  for (let c = 0; c < 8; c++) {
    let p = c
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r
    ;[A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]]
    for (let r = 0; r < 8; r++) {
      if (r === c) continue
      const f = A[r][c] / A[c][c]
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]
      b[r] -= f * b[c]
    }
  }
  return [...b.map((v, i) => v / A[i][i]), 1]
}

// prosty, powtarzalny generator liczb (testy mają dawać zawsze ten sam obraz)
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296) }
function gauss(r) { return Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r()) }

function boxBlur(g, w, h, rad) {
  if (rad <= 0) return g
  const R = Math.round(rad), tmp = new Float32Array(g.length), out = new Float32Array(g.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0
    for (let k = -R; k <= R; k++) { const xx = x + k; if (xx >= 0 && xx < w) { s += g[y * w + xx]; n++ } }
    tmp[y * w + x] = s / n
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0, n = 0
    for (let k = -R; k <= R; k++) { const yy = y + k; if (yy >= 0 && yy < h) { s += tmp[yy * w + x]; n++ } }
    out[y * w + x] = s / n
  }
  return out
}

/**
 * Obraz z kodem → { width, height, data: Uint8ClampedArray RGBA } (kształt ImageData).
 * o: { bcid, text, width, height, module (px na moduł), angle (°), persp (0..0.5 – skrót jednego boku),
 *      blur (promień px, dwa przebiegi), noise (σ w poziomach jasności), light (0..1 – spadek światła), cx, cy, seed }
 */
export function renderCode(o) {
  const { bcid = 'ean13', text, width = 640, height = 480, module = 3, angle = 0, persp = 0, blur = 0, noise = 0, light = 0, seed = 1 } = o
  const { edges, modules } = pattern(bcid, text)
  const W = modules + 2 * QUIET, H = Math.max(20, modules * 0.55)
  const cx = o.cx ?? width / 2, cy = o.cy ?? height / 2
  const a = angle * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a)
  // narożniki prostokąta kodu (moduły) → obraz: skala, obrót, perspektywa (prawa krawędź krótsza)
  const corners = [[0, 0], [W, 0], [W, H], [0, H]].map(([u, v], i) => {
    let x = (u - W / 2) * module, y = (v - H / 2) * module
    if (persp && (i === 1 || i === 2)) y *= 1 - persp
    if (persp) x *= 1 - persp * 0.3
    return [cx + x * ca - y * sa, cy + x * sa + y * ca]
  })
  const Hm = homography(corners, [[0, 0], [W, 0], [W, H], [0, H]])   // obraz → moduły
  const isBar = u => {
    const m = u - QUIET
    if (m < 0 || m >= modules) return false
    let lo = 0, hi = edges.length - 1
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (edges[mid] <= m) lo = mid; else hi = mid }
    return lo % 2 === 0
  }
  const r = rng(seed)
  let g = new Float32Array(width * height)
  const SS = 3   // nadpróbkowanie – krawędzie kresek jak z prawdziwej matrycy
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let acc = 0
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const px = x + (sx + 0.5) / SS, py = y + (sy + 0.5) / SS
      const d = Hm[6] * px + Hm[7] * py + 1
      const u = (Hm[0] * px + Hm[1] * py + Hm[2]) / d, v = (Hm[3] * px + Hm[4] * py + Hm[5]) / d
      // tło poza etykietą: szare opakowanie z delikatnym wzorem
      acc += u >= 0 && u <= W && v >= 0 && v <= H ? (isBar(u) ? 28 : 236) : 120 + 40 * Math.sin(px / 23) * Math.cos(py / 31)
    }
    g[y * width + x] = acc / (SS * SS)
  }
  if (blur) g = boxBlur(boxBlur(g, width, height, blur), width, height, blur)
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0, y = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    const l = 1 - light * (x / width) * 0.8 - light * (y / height) * 0.2
    const val = g[i] * l + (noise ? gauss(r) * noise : 0)
    data[i * 4] = val; data[i * 4 + 1] = val; data[i * 4 + 2] = val * 0.97; data[i * 4 + 3] = 255
  }
  return { width, height, data }
}

/** Zestaw przypadków: łatwe (muszą się czytać zawsze), trudne (progi skuteczności), skrajne (tylko pomiar). */
export const KODY = [
  ['ean13', '5901234123457', '5901234123457'], ['ean13', '4006381333931', '4006381333931'], ['ean13', '5900512320519', '5900512320519'],
  ['ean8', '96385074', '96385074'], ['ean8', '55123457', '55123457'],
  ['upca', '036000291452', '0036000291452'], ['upca', '012345678905', '0012345678905'],
  ['upce', '01234565', '0012345000065'], ['upce', '04252614', '0042100005264']
]
export function przypadki() {
  const out = []
  let seed = 7
  for (const [bcid, text, expect] of KODY) {
    // łatwe: wyraźny kod w kadrze, różne wielkości
    for (const module of [2, 3, 5]) out.push({ set: 'łatwe', bcid, text, expect, module, seed: seed++ })
    // trudne: to, co zwykle psuje zdjęcie z ręki – kod mały, przekrzywiony, nieostry, zaszumiony, pod kątem
    const hard = [
      { module: 2 }, { module: 3, angle: 12 }, { module: 3, angle: -20 }, { module: 3, angle: 90 }, { module: 3, angle: 180 },
      { module: 3, blur: 1 }, { module: 5, blur: 2 }, { module: 3, noise: 18 }, { module: 3, noise: 25, blur: 1 },
      { module: 3, persp: 0.15 }, { module: 4, persp: 0.25, angle: 8 }, { module: 3, light: 0.7, noise: 10 },
      { module: 4, angle: -10, blur: 1, noise: 12, persp: 0.12, light: 0.4 }
    ]
    for (const h of hard) out.push({ set: 'trudne', bcid, text, expect, ...h, seed: seed++ })
    // skrajne: na granicy – tylko mierzymy (kod bardzo mały, mocno skośny, mocna perspektywa)
    const extreme = [
      { module: 1.6 }, { module: 3, angle: 35 }, { module: 3, angle: -50 }, { module: 3, persp: 0.4, angle: 8 },
      { module: 2.5, angle: -20, blur: 1, noise: 12, persp: 0.2, light: 0.4 }, { module: 3, noise: 30, blur: 1 },
      { module: 3, angle: -10, blur: 1, noise: 12, persp: 0.12, light: 0.4 }
    ]
    for (const h of extreme) out.push({ set: 'skrajne', bcid, text, expect, ...h, seed: seed++ })
  }
  return out
}
