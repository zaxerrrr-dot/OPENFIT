#!/usr/bin/env node
// E2E skanera kodów (zgłoszenie: iPhone / PWA – aparat działa, kod się nie czyta). Uruchomienie:
//   node tests/e2e/skaner.mjs                         # Chromium + WebKit, front z FIT_REPO/frontend
//   FIT_FRONT_ZRODLO=../inny-front/frontend …  # front z innego worktree
//   FIT_PRZEGLADARKI=webkit …                          # jedna przeglądarka
// Co robi: buduje front w trybie atrapy (VITE_MOCK=1, bez API) pod /fit/, serwuje go na 127.0.0.1 z TYMI SAMYMI
// nagłówkami CSP co nginx (frontend/nginx.conf) i typem application/wasm, generuje syntetyczne „nagrania” kodów
// (src/testy/kody-syntetyczne.js) i odpala przeglądarki w kontenerze Playwright (skaner-przegladarki.mjs):
//   Chromium – prawdziwa ścieżka kamery: --use-file-for-fake-video-capture=<plik .y4m z kodem>,
//   WebKit   – fałszywej kamery z pliku nie ma: getUserMedia podstawione strumieniem z <canvas> (captureStream)
//              z tymi samymi klatkami; dalej wszystko jak na iPhonie (wideo → canvas → Worker → zxing-wasm).
// Plus ścieżka „zdjęcie kodu” (PNG z aparatu telefonu, obrót 30°, nieostre) i podpowiedź po kilku sekundach.
// Wynik: tests/wyniki/skaner.json + tabela w konsoli (skuteczność, czas do odczytu).
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import zlib from 'node:zlib'
import { K, REPO, TESTY } from '../lib/konfig.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hfit-skaner-'))
fs.chmodSync(tmp, 0o755)
const zr = process.env.FIT_FRONT_ZRODLO || path.join(REPO, 'frontend')
const kopia = path.join(tmp, 'frontend'), dist = path.join(tmp, 'dist'), kat = path.join(tmp, 'k')
fs.mkdirSync(kat)

// ---------------------------------------------------------------- PNG i Y4M (bez zależności) --
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c })
const crc32 = b => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0 }
function png(gray, w, h) {
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]) }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0
  const raw = Buffer.alloc((w + 1) * h)
  for (let y = 0; y < h; y++) gray.copy ? gray.copy(raw, y * (w + 1) + 1, y * w, (y + 1) * w) : raw.set(gray.subarray(y * w, (y + 1) * w), y * (w + 1) + 1)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
const toGray = img => { const g = Buffer.alloc(img.width * img.height); for (let i = 0; i < g.length; i++) g[i] = img.data[i * 4]; return g }
function y4m(frames, w, h, repeat = 3) {
  const uv = Buffer.alloc((w / 2) * (h / 2), 128)
  const parts = [Buffer.from(`YUV4MPEG2 W${w} H${h} F15:1 Ip A1:1 C420jpeg\n`)]
  for (const f of frames) for (let r = 0; r < repeat; r++) parts.push(Buffer.from('FRAME\n'), f, uv, uv)
  return Buffer.concat(parts)
}

let srv = null
try {
  // ---------------------------------------------------------------- budowa frontu (atrapa API) --
  spawnSync('rsync', ['-a', '--exclude', 'node_modules', '--exclude', 'dist', '--exclude', 'dist-mock', '--exclude', 'ios', zr + '/', kopia + '/'])
  fs.symlinkSync(path.join(zr, 'node_modules'), path.join(kopia, 'node_modules'))
  const b = spawnSync('npx', ['vite', 'build', '--outDir', dist], { cwd: kopia, stdio: 'inherit', env: { ...process.env, VITE_MOCK: '1', BASE_PATH: '/fit' } })
  if (b.status) throw new Error('budowa frontu nie powiodła się')

  // ---------------------------------------------------------------- nagrania i zdjęcia kodów --
  const { renderCode } = await import(path.join(kopia, 'src/testy/kody-syntetyczne.js'))
  const W = 1280, H = 720
  // kody spoza bazy atrapy → po odczycie ekran Dodaj pokazuje „Nie znamy tego kodu” z kodem w treści
  const WIDEO = [
    { id: 'ean13-wyrazny', bcid: 'ean13', text: '5901234123457', expect: '5901234123457', module: 3.2 },
    { id: 'ean13-maly-szum', bcid: 'ean13', text: '4006381333931', expect: '4006381333931', module: 2.2, noise: 14, blur: 1 },
    { id: 'ean13-skos-perspektywa', bcid: 'ean13', text: '5900512320519', expect: '5900512320519', module: 3, angle: 14, persp: 0.15, light: 0.4 },
    { id: 'ean8', bcid: 'ean8', text: '96385074', expect: '96385074', module: 3.5, noise: 8 },
    { id: 'upca', bcid: 'upca', text: '036000291452', expect: '0036000291452', module: 3, noise: 8 },
    { id: 'upce-nieostry', bcid: 'upce', text: '04252614', expect: '0042100005264', module: 4, blur: 1, noise: 10 },
    { id: 'ean13-pionowo', bcid: 'ean13', text: '5901234123457', expect: '5901234123457', module: 3, angle: 90 }
  ]
  for (const c of WIDEO) {
    const frames = []
    for (let i = 0; i < 6; i++) frames.push(toGray(renderCode({ ...c, width: W, height: H, cx: W / 2 + (i % 3 - 1) * 14, cy: H / 2 + (i % 2) * 10 - 5, seed: 11 + i, noise: (c.noise || 3) })))
    fs.writeFileSync(path.join(kat, c.id + '.y4m'), y4m(frames, W, H))
    fs.writeFileSync(path.join(kat, c.id + '.bin'), Buffer.concat(frames))
  }
  // pusty kadr (opakowanie bez kodu) – podpowiedź „Zrób zdjęcie kodu”, potem zdjęcie
  {
    const frames = [0, 1, 2].map(i => toGray(renderCode({ bcid: 'ean13', text: '5901234123457', width: W, height: H, cx: -2000, seed: 3 + i, noise: 6 })))
    fs.writeFileSync(path.join(kat, 'pusty.y4m'), y4m(frames, W, H))
    fs.writeFileSync(path.join(kat, 'pusty.bin'), Buffer.concat(frames))
  }
  const ZDJECIA = [
    { id: 'zdjecie-ean13-obrot30', bcid: 'ean13', text: '5901234123457', expect: '5901234123457', width: 2000, height: 1500, module: 6, angle: 30, blur: 1, noise: 10 },
    { id: 'zdjecie-upca-nieostre', bcid: 'upca', text: '012345678905', expect: '0012345678905', width: 1600, height: 1200, module: 5, blur: 2, noise: 8, light: 0.5 }
  ]
  for (const c of ZDJECIA) fs.writeFileSync(path.join(kat, c.id + '.png'), png(toGray(renderCode(c)), c.width, c.height))
  fs.writeFileSync(path.join(kat, 'przypadki.json'), JSON.stringify({ W, H, wideo: WIDEO.map(({ id, expect }) => ({ id, expect })), zdjecia: ZDJECIA.map(({ id, expect }) => ({ id, expect })) }))
  for (const f of fs.readdirSync(kat)) fs.chmodSync(path.join(kat, f), 0o644)
  fs.chmodSync(kat, 0o755)

  // ---------------------------------------------------------------- serwer: /fit/ jak nginx --
  const nginx = fs.readFileSync(path.join(zr, 'nginx.conf'), 'utf8')
  const CSP = process.env.FIT_SKANER_CSP || /Content-Security-Policy "([^"]+)"/.exec(nginx)[1]   // FIT_SKANER_CSP – próba z inną polityką
  const TYPY = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.bin': 'application/octet-stream' }
  const log = []
  srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x')
    let f
    if (u.pathname.startsWith('/__k/')) f = path.join(kat, path.basename(u.pathname))
    else if (u.pathname.startsWith('/fit/')) { f = path.join(dist, decodeURIComponent(u.pathname.slice(5)) || 'index.html'); if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html') }
    else { res.writeHead(404); return res.end() }
    const typ = TYPY[path.extname(f)] || 'application/octet-stream'
    log.push({ p: u.pathname, typ, ua: /AppleWebKit/.test(req.headers['user-agent'] || '') && !/Chrome/.test(req.headers['user-agent'] || '') ? 'webkit' : 'chromium' })
    const h = { 'Content-Type': typ, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }
    if (!u.pathname.startsWith('/fit/assets/') && !u.pathname.startsWith('/__k/')) h['Content-Security-Policy'] = CSP   // jak nginx: assets bez CSP
    if (u.pathname === '/fit/sw.js') h['Service-Worker-Allowed'] = '/fit/'
    res.writeHead(200, h); fs.createReadStream(f).pipe(res)
  })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${srv.address().port}`
  console.log('front (atrapa) pod', url + '/fit/', '· CSP:', CSP)

  const wyniki = K.wyniki; fs.mkdirSync(wyniki, { recursive: true })
  const r = await new Promise(res => {
    const c = spawn('docker', ['run', '--rm', '--network', 'host', '--ipc', 'host', '--init',
      '-v', `${TESTY}:/t:ro`, '-v', `${wyniki}:/w`, '-v', `${kat}:/k:ro`, '-v', `${K.playwright}:/pw/node_modules:ro`,
      '-e', `FIT_WEB_URL=${url}/fit`, '-e', `FIT_K_URL=${url}/__k`, '-e', 'FIT_K=/k', '-e', 'FIT_WYNIKI=/w', '-e', `FIT_SKANER_DEBUG=${process.env.FIT_SKANER_DEBUG || ''}`, '-e', 'FIT_PLAYWRIGHT_MODUL=/pw/node_modules/playwright',
      '-e', `FIT_PRZEGLADARKI=${process.env.FIT_PRZEGLADARKI || 'chromium,webkit'}`,
      '--user', `${process.getuid()}:${process.getgid()}`, '-e', 'HOME=/tmp',
      K.obrazPlaywright, 'node', '/t/e2e/skaner-przegladarki.mjs'], { stdio: 'inherit' })
    const t = setTimeout(() => c.kill(), 20 * 60e3); c.on('close', status => { clearTimeout(t); res({ status }) })
  })
  // serwer widział plik .wasm (typ application/wasm) i wątek roboczy skanera – w każdej przeglądarce
  let zle = r.status ?? 1
  for (const br of (process.env.FIT_PRZEGLADARKI || 'chromium,webkit').split(',')) {
    const w = log.filter(l => l.ua === br)
    const wasm = w.find(l => /zxing_reader-.*\.wasm$/.test(l.p)), worker = w.find(l => /scan-worker-.*\.js$/.test(l.p))
    console.log(`[${br}] serwer: .wasm ${wasm ? wasm.typ : 'NIE POBRANY'} · wątek roboczy ${worker ? 'pobrany' : 'NIE POBRANY'}`)
    if (!wasm || wasm.typ !== 'application/wasm' || !worker) zle = 1
  }
  process.exitCode = zle
} finally {
  if (srv) srv.close()
  fs.rmSync(tmp, { recursive: true, force: true })
}
