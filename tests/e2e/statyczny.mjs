// Serwer testowy frontu: pliki z frontend/dist (albo FIT_DIST) + pośrednik /api i /health do usługi API.
// Tylko 127.0.0.1. Używany przez E2E, gdy nie ma działającego openfit-web (FIT_WEB_URL).
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const TYPY = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.txt': 'text/plain' }

export async function serwujFront({ dist, api, port = 0 }) {
  const root = path.resolve(dist)
  // Tylko w teście: GET /__test/nowa-wersja sprawia, że sw.js wraca z innym znacznikiem budowy – jak po wdrożeniu
  // nowej wersji (krok E2E „aktualizacja PWA”). Zwykły serwer aplikacji tej trasy nie ma.
  let wersja = 0
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x')
    if (u.pathname === '/__test/nowa-wersja') { wersja++; res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end(String(wersja)) }
    if (wersja && u.pathname === '/sw.js') {
      const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8').replace(/const BUILD = '([^']*)'/, (_, b) => `const BUILD = '${b}-t${wersja}'`)
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' }); return res.end(sw)
    }
    if (api && (u.pathname.startsWith('/api/') || u.pathname === '/health')) {
      const p = http.request(api + req.url, { method: req.method, headers: { ...req.headers, host: new URL(api).host } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
      p.on('error', () => { res.writeHead(502); res.end() })
      req.pipe(p); return
    }
    let f = path.join(root, decodeURIComponent(u.pathname))
    if (!f.startsWith(root)) { res.writeHead(403); return res.end() }
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(root, 'index.html')
    res.writeHead(200, { 'Content-Type': TYPY[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' })
    fs.createReadStream(f).pipe(res)
  })
  await new Promise(r => srv.listen(port, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${srv.address().port}`, stop: () => new Promise(r => srv.close(r)) }
}
