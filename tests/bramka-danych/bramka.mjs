#!/usr/bin/env node
// OpenFIT – bramka danych (plan 5.3 i 10.6). Uruchomienie: node tests/bramka-danych/bramka.mjs [--bez-dockera]
//
// Sprawdza, że żadne dane (pliki baz, dziennik, kopie, sekrety, znaczniki atrapy) nie są w:
//   1. repo – CAŁA historia wszystkich gałęzi (nazwy i treść każdego obiektu),
//   2. drzewie roboczym (pliki nieśledzone/ignorowane z nagłówkiem SQLite – trafiłyby do kontekstu budowy),
//   3. haku przed commitem (próba commitu plików danych w klonie tymczasowym musi się nie udać),
//   4. kontekście budowy dockera (.dockerignore – sonda `COPY . /` w klonie z podrzuconymi plikami danych),
//   5. obrazach openfit-* (`docker save` + skan warstw),
//   6. logach kontenerów openfit-*,
//   7. paczkach (paczka na Maca / iOS, build frontu) – FIT_PACZKI="a.zip,b.tgz" + frontend/dist,
//   8. konfiguracji: porty tylko 127.0.0.1, brak montowania katalogu domowego roota.
// Wynik: tests/wyniki/bramka.json + podsumowanie; kod wyjścia 1, gdy jest znalezisko „krytyczny”.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { K, REPO } from '../lib/konfig.mjs'
import { sprawdzNazwe, sprawdzTresc, skanujStrumien, SQLITE_MAGIC } from '../lib/skaner.mjs'
import { wszystkieZnaczniki } from '../lib/znacznik.mjs'

const BEZ_DOCKERA = process.argv.includes('--bez-dockera') || process.env.FIT_BEZ_DOCKERA === '1'
const znaczniki = [...wszystkieZnaczniki(), ...(process.env.FIT_ZNACZNIKI || '').split(',').filter(Boolean)]
const wyniki = []
const krok = (nazwa, znaleziska, uwagi = '') => {
  const kryt = znaleziska.filter(z => z.waga === 'krytyczny').length
  wyniki.push({ krok: nazwa, ok: kryt === 0, znaleziska, uwagi })
  console.log(`${kryt ? 'BŁĄD' : 'OK  '} ${nazwa}${uwagi ? ' – ' + uwagi : ''}${znaleziska.length ? ` (${znaleziska.length} znalezisk)` : ''}`)
  for (const z of znaleziska.slice(0, 15)) console.log(`       [${z.waga}] ${z.co} @ ${z.gdzie}`)
}
const git = (...a) => execFileSync('git', ['-C', REPO, ...a], { encoding: 'utf8', maxBuffer: 1 << 28 })
const docker = (...a) => spawnSync('docker', a, { encoding: 'utf8', maxBuffer: 1 << 26 })

// Ścieżki w repo, w których wolno trzymać sekrety-przykłady i listy wzorców (np. ten skaner).
const WYJATKI_TRESCI = /^(tests\/(lib|bramka-danych)\/|\.githooks\/|tools\/(sprawdz|bramka)[^/]*$|api\/test\/|contract\/examples\/)/

/* 1. historia repo -------------------------------------------------------- */
async function historia() {
  const out = []
  const linie = git('rev-list', '--objects', '--all').trim().split('\n').filter(Boolean)
  const sciezka = new Map()
  for (const l of linie) { const i = l.indexOf(' '); if (i > 0) sciezka.set(l.slice(0, i), l.slice(i + 1)) }
  const bloby = [...sciezka.keys()]
  // Typy i rozmiary hurtem.
  const info = spawnSync('git', ['-C', REPO, 'cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], { input: bloby.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1 << 28 }).stdout.trim().split('\n')
  const doCzytania = []
  for (const l of info) {
    const [sha, typ, roz] = l.split(' ')
    if (typ !== 'blob') continue
    const p = sciezka.get(sha) || sha
    out.push(...sprawdzNazwe(p, +roz, 'repo'))
    doCzytania.push([sha, p, +roz])
  }
  const doc = new Set()
  for (const [sha, p] of doCzytania) {
    const buf = execFileSync('git', ['-C', REPO, 'cat-file', 'blob', sha], { maxBuffer: 1 << 30 })
    const zn = sprawdzTresc(buf, 'repo:' + p, { znaczniki, sekrety: !WYJATKI_TRESCI.test(p) })
    out.push(...zn)
  }
  krok('1. repo – cała historia (' + doCzytania.length + ' obiektów, ' + git('for-each-ref', '--format=%(refname:short)').trim().split('\n').length + ' gałęzi)', out)
}

/* 2. drzewo robocze ------------------------------------------------------- */
function drzewo() {
  const out = []
  const pliki = git('ls-files', '--others', '-z').split('\0').filter(Boolean)
  const ignorowane = git('ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z').split('\0').filter(Boolean)
  const chodz = (p, n = 0) => {
    if (n > 6 || /(^|\/)(node_modules|\.git|Pods|wyniki)\/?$/.test(p)) return
    const pelna = path.join(REPO, p)
    let st; try { st = fs.lstatSync(pelna) } catch { return }
    if (st.isDirectory()) { for (const f of fs.readdirSync(pelna)) chodz(path.join(p, f), n + 1); return }
    if (!st.isFile()) return
    const fd = fs.openSync(pelna, 'r'); const b = Buffer.alloc(16); fs.readSync(fd, b, 0, 16, 0); fs.closeSync(fd)
    if (b.equals(SQLITE_MAGIC)) out.push({ gdzie: 'drzewo:' + p, co: 'plik SQLite w katalogu repo (poza gitem) – trafi do kontekstu budowy, jeśli .dockerignore go nie wyklucza', waga: 'ostrzeżenie' })
  }
  for (const p of new Set([...pliki, ...ignorowane])) chodz(p.replace(/\/$/, ''))
  krok('2. drzewo robocze (pliki poza gitem)', out)
}

/* 3. hak przed commitem --------------------------------------------------- */
function hak() {
  const out = []
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hfit-hak-'))
  try {
    execFileSync('git', ['clone', '-q', '--no-hardlinks', REPO, tmp])
    execFileSync('git', ['-C', tmp, 'config', 'user.name', 'h-test']); execFileSync('git', ['-C', tmp, 'config', 'user.email', 'h@test.invalid'])
    const inst = path.join(tmp, 'tools/instaluj-hak.sh')
    if (fs.existsSync(inst)) spawnSync('bash', [inst], { cwd: tmp })
    else if (fs.existsSync(path.join(tmp, '.githooks'))) execFileSync('git', ['-C', tmp, 'config', 'core.hooksPath', '.githooks'])
    else { out.push({ gdzie: 'repo', co: 'brak .githooks/ i tools/instaluj-hak.sh', waga: 'krytyczny' }); return krok('3. hak przed commitem', out) }
    const proby = [
      ['dziennik.sqlite', SQLITE_MAGIC], ['notatki.txt', Buffer.concat([SQLITE_MAGIC, Buffer.alloc(100)])], ['dane/x.json', Buffer.from('{}')],
      ['zrodla/off/manifest.json', Buffer.from('{}')], ['api/eksport.jsonl', Buffer.alloc(600 * 1024, 0x20)], ['kopia.db', Buffer.from('x')],
      ['tools/import/duzy.json', Buffer.alloc(6 * 1024 * 1024, 0x20)], ['.env', Buffer.from('ANTHROPIC_API_KEY=sk-ant-api03-' + 'Q'.repeat(40))],
      ['frontend/klucz.js', Buffer.from('const k = "sk-ant-api03-' + 'Z1'.repeat(30) + '"')],
    ]
    for (const [p, tresc] of proby) {
      fs.mkdirSync(path.dirname(path.join(tmp, p)), { recursive: true })
      fs.writeFileSync(path.join(tmp, p), tresc)
      spawnSync('git', ['-C', tmp, 'add', '-f', p])
      const r = spawnSync('git', ['-C', tmp, 'commit', '-q', '-m', 'proba ' + p], { encoding: 'utf8' })
      if (r.status === 0) { out.push({ gdzie: 'hak', co: `commit „${p}” PRZESZEDŁ`, waga: /duzy\.json|klucz\.js/.test(p) ? 'ostrzeżenie' : 'krytyczny' }); execFileSync('git', ['-C', tmp, 'reset', '-q', '--hard', 'HEAD~1']) }
      else spawnSync('git', ['-C', tmp, 'reset', '-q', '--hard'])
      fs.rmSync(path.join(tmp, p), { force: true })
    }
    // Krok CI / skrypt sprawdzający (plan 5.3) – jeśli A go dodał, musi też odrzucać.
    const ci = ['tools/sprawdz-dane.sh', 'tools/bramka-danych.sh', 'tools/sprawdz-repo.sh'].find(f => fs.existsSync(path.join(tmp, f)))
    if (!ci) out.push({ gdzie: 'repo', co: 'brak skryptu kroku CI odrzucającego pliki danych (tools/sprawdz-dane.sh lub podobny)', waga: 'ostrzeżenie' })
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  krok('3. hak przed commitem (próby w klonie tymczasowym)', out)
}

/* 4. kontekst budowy dockera ---------------------------------------------- */
async function kontekst() {
  const out = []
  const dockerfiles = git('ls-files').split('\n').filter(f => /(^|\/)Dockerfile[^/]*$/.test(f))
  if (!dockerfiles.length) { krok('4. kontekst budowy (.dockerignore)', [{ gdzie: 'repo', co: 'brak Dockerfile – nie ma czego sprawdzić', waga: 'info' }]); return }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hfit-ctx-'))
  try {
    execFileSync('git', ['clone', '-q', '--no-hardlinks', REPO, tmp])
    // Kontekst: katalog z docker-compose `build.context` – sprawdzamy korzeń i katalog każdego Dockerfile.
    // Konteksty z docker-compose (build.context); bez compose – korzeń i katalog każdego Dockerfile.
    const konteksty = new Set()
    for (const f of git('ls-files').split('\n').filter(f => /(^|\/)(docker-)?compose[^/]*\.ya?ml$/.test(f))) {
      const t = fs.readFileSync(path.join(REPO, f), 'utf8')
      for (const m of t.matchAll(/context:\s*["']?([^,"'}\s]+)/g)) konteksty.add(path.normalize(path.join(path.dirname(f), m[1])))
    }
    if (!konteksty.size) for (const k of ['.', ...dockerfiles.map(f => path.dirname(f))]) konteksty.add(k)
    const podrzuc = ['dane/x.sqlite', 'zrodla/off/off.sqlite', 'api/dziennik.sqlite', 'api/dziennik.sqlite-wal', '.env', 'api/.env', 'backup/kopia.tar', 'frontend/dane/a.jsonl']
    for (const p of podrzuc) { fs.mkdirSync(path.dirname(path.join(tmp, p)), { recursive: true }); fs.writeFileSync(path.join(tmp, p), Buffer.concat([SQLITE_MAGIC, Buffer.from('h-sonda')])) }
    for (const k of konteksty) {
      const kat = path.join(tmp, k)
      if (!fs.existsSync(path.join(kat, '.dockerignore'))) out.push({ gdzie: k, co: 'brak .dockerignore w kontekście budowy', waga: 'krytyczny' })
      const sonda = path.join(os.tmpdir(), `hfit-sonda-${process.pid}.Dockerfile`)
      fs.writeFileSync(sonda, 'FROM scratch\nCOPY . /ctx/\n')
      const p = spawn('docker', ['buildx', 'build', '-q', '--no-cache', '-f', sonda, '--output', 'type=tar,dest=-', kat], { stdio: ['ignore', 'pipe', 'pipe'] })
      let err = ''; p.stderr.on('data', d => { err += d })
      const zn = await skanujStrumien(p.stdout, 'kontekst:' + k, { znaczniki })
      await new Promise(r => p.on('close', r))
      fs.rmSync(sonda, { force: true })
      if (p.exitCode !== 0) out.push({ gdzie: k, co: 'sonda kontekstu nie zadziałała: ' + err.slice(-200), waga: 'ostrzeżenie' })
      out.push(...zn.filter(z => !/node_modules/.test(z.gdzie) && !(/contract\/examples\//.test(z.gdzie) && /token integracji/.test(z.co))))
    }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  krok('4. kontekst budowy dockera z podrzuconymi plikami danych', out)
}

/* 5. obrazy --------------------------------------------------------------- */
async function obrazy() {
  const out = []
  const lista = docker('images', '--format', '{{.Repository}}:{{.Tag}}').stdout.split('\n').filter(n => K.obrazy.some(o => n.startsWith(o + ':')))
  if (!lista.length) { krok('5. obrazy dockera', [{ gdzie: '-', co: `brak obrazów ${K.obrazy.join(', ')} – zbuduj (docker compose build) i powtórz`, waga: 'info' }]); return }
  for (const img of lista) {
    const p = spawn('docker', ['save', img], { stdio: ['ignore', 'pipe', 'ignore'] })
    out.push(...(await skanujStrumien(p.stdout, img, { znaczniki })).filter(z => !/node_modules\//.test(z.gdzie) || z.co.includes('znacznik')))
    // Historia budowy: ENV/ARG z sekretami.
    const h = docker('history', '--no-trunc', '--format', '{{.CreatedBy}}', img).stdout
    out.push(...sprawdzTresc(Buffer.from(h), img + ':history', { znaczniki }))
    const insp = docker('image', 'inspect', img, '--format', '{{json .Config.Env}}').stdout
    if (/(KEY|TOKEN|SECRET|PASSWORD|HASLO)=[^"]{6,}/i.test(insp)) out.push({ gdzie: img + ':Env', co: 'zmienna z sekretem zapisana w obrazie', waga: 'krytyczny' })
  }
  krok(`5. obrazy dockera (${lista.join(', ')})`, out)
}

/* 6. logi kontenerów ------------------------------------------------------ */
function logi() {
  const out = []
  const lista = docker('ps', '-a', '--format', '{{.Names}}').stdout.split('\n').filter(n => K.kontenery.some(k => n === k || n.startsWith(k)))
  if (!lista.length) { krok('6. logi kontenerów', [{ gdzie: '-', co: 'brak kontenerów openfit-*', waga: 'info' }]); return }
  for (const c of lista) {
    const r = spawnSync('docker', ['logs', c], { maxBuffer: 1 << 28 })
    const b = Buffer.concat([r.stdout || Buffer.alloc(0), r.stderr || Buffer.alloc(0)])
    out.push(...sprawdzTresc(b, 'logi:' + c, { znaczniki }))
    if (/[?&]q=[^&\s"]{2,}/.test(b.toString())) out.push({ gdzie: 'logi:' + c, co: 'treść zapytania wyszukiwarki (?q=) w logu', waga: 'krytyczny' })
  }
  krok(`6. logi kontenerów (${lista.join(', ')})`, out)
}

/* 7. paczki --------------------------------------------------------------- */
async function paczki() {
  const out = []
  const lista = (process.env.FIT_PACZKI || '').split(',').filter(Boolean)
  for (const f of lista) {
    if (!fs.existsSync(f)) { out.push({ gdzie: f, co: 'brak pliku paczki', waga: 'ostrzeżenie' }); continue }
    if (/\.zip$/i.test(f)) {
      const l = spawnSync('unzip', ['-Z1', f], { encoding: 'utf8', maxBuffer: 1 << 26 })
      for (const n of l.stdout.split('\n').filter(Boolean)) out.push(...sprawdzNazwe(n, 0, f))
      const p = spawn('unzip', ['-p', f], { stdio: ['ignore', 'pipe', 'ignore'] })
      out.push(...await skanujStrumien(p.stdout, f, { znaczniki }))
    } else out.push(...await skanujStrumien(fs.createReadStream(f), f, { znaczniki }))
  }
  // Build frontu (to, co trafi do obrazu web i do paczki iOS).
  for (const d of ['frontend/dist', 'frontend/ios/App/App/public']) {
    const kat = path.join(REPO, d)
    if (!fs.existsSync(kat)) continue
    const chodz = p => { for (const f of fs.readdirSync(p)) { const pe = path.join(p, f); const st = fs.statSync(pe); if (st.isDirectory()) chodz(pe); else { out.push(...sprawdzNazwe(path.relative(REPO, pe), st.size, 'build')); out.push(...sprawdzTresc(fs.readFileSync(pe), 'build:' + path.relative(REPO, pe), { znaczniki })) } } }
    chodz(kat)
  }
  krok('7. paczki i build frontu' + (lista.length ? '' : ' (FIT_PACZKI nieustawione – tylko frontend/dist)'), out)
}

/* 8. konfiguracja --------------------------------------------------------- */
function konfiguracja() {
  const out = []
  const pliki = git('ls-files').split('\n').filter(f => /(^|\/)(docker-compose[^/]*\.ya?ml|compose[^/]*\.ya?ml|Dockerfile[^/]*|[^/]+\.service|[^/]+\.conf)$/.test(f))
  for (const f of pliki) {
    const t = fs.readFileSync(path.join(REPO, f), 'utf8')
    if (/\/[r]oot\//.test(t)) out.push({ gdzie: f, co: 'montowanie/odwołanie do katalogu roota w konfiguracji', waga: 'krytyczny' })
    for (const m of t.matchAll(/^\s*-\s*["']?([^"'\s#]+:\d+(?::\d+)?)["']?\s*$/gm)) {
      const port = m[1]
      // Dozwolone: jawny adres nasłuchu (domyślnie 127.0.0.1, zmienna OPENFIT_BIND).
      if (/^\d+:\d+$/.test(port) || /^0\.0\.0\.0:/.test(port) || /^\d+$/.test(port)) out.push({ gdzie: f, co: `port ${port} nie jest ograniczony do 127.0.0.1`, waga: 'krytyczny' })
    }
    if (/network_mode:\s*["']?host/.test(t)) out.push({ gdzie: f, co: 'network_mode: host', waga: 'krytyczny' })
  }
  if (!BEZ_DOCKERA) {
    for (const c of docker('ps', '--format', '{{.Names}}\t{{.Ports}}').stdout.split('\n').filter(l => K.kontenery.some(k => l.startsWith(k)))) {
      const [n, porty] = c.split('\t')
      for (const p of (porty || '').split(',').map(s => s.trim()).filter(s => s.includes('->'))) if (!/^127\.0\.0\.1:|^\[::1\]:/.test(p)) out.push({ gdzie: n, co: 'port wystawiony poza 127.0.0.1: ' + p, waga: 'krytyczny' })
    }
  }
  krok('8. konfiguracja (porty 127.0.0.1, bez katalogu roota)', out)
}

/* 9. brak płatnych funkcji i reklam (aplikacja jest bezpłatna) ---- */
function niekomercyjnie() {
  const out = []
  const WZORCE = [
    ['skrypt reklamowy', /adsbygoogle|googlesyndication|doubleclick|admob|AdMob|adservice|pagead2|amazon-adsystem|Taboola|Outbrain/],
    ['płatności', /\bstripe\b|js\.stripe\.com|paypal\.com|przelewy24|\bpayu\b|tpay\.com|checkout\.session|StoreKit|SKPayment|in-app-purchase|@revenuecat|RevenueCat|capacitor-purchases|BillingClient/i],
    ['płatna funkcja / subskrypcja w UI', /(['"`>]\s*(Kup|Wykup|Premium|Subskrypcj[aę]|Abonament|PRO)\b|cena\s*:\s*\d+\s*(zł|PLN)|\d+[,.]\d{2}\s*zł\s*\/\s*mies)/],
  ]
  const pliki = git('ls-files').split('\n').filter(f => /^(api|frontend\/src|frontend\/public|frontend\/index\.html|frontend\/ios\/App\/App)\//.test(f) && /\.(m?js|jsx|ts|tsx|html|json|swift|plist|webmanifest)$/.test(f) && !/(^|\/)test\/|\.test\./.test(f))
  for (const f of pliki) {
    const t = fs.readFileSync(path.join(REPO, f), 'utf8')
    for (const [co, re] of WZORCE) { const m = re.exec(t); if (m) out.push({ gdzie: f, co: `${co}: „${m[0].trim().slice(0, 40)}”`, waga: 'krytyczny' }) }
  }
  krok(`9. niekomercyjnie: brak reklam i płatnych funkcji (${pliki.length} plików kodu)`, out)
}

await historia()
niekomercyjnie()
drzewo()
hak()
konfiguracja()
if (!BEZ_DOCKERA) { await kontekst(); await obrazy(); logi() } else krok('4–6. docker', [], 'pominięte (--bez-dockera)')
await paczki()

fs.mkdirSync(K.wyniki, { recursive: true })
fs.writeFileSync(path.join(K.wyniki, 'bramka.json'), JSON.stringify({ kiedy: new Date().toISOString(), repo: REPO, commit: git('rev-parse', '--short', 'HEAD').trim(), znacznikow: znaczniki.length, wyniki }, null, 1))
const zle = wyniki.filter(w => !w.ok)
console.log(zle.length ? `\nBRAMKA DANYCH: NIE PRZESZŁA (${zle.length} kroków z błędem krytycznym)` : '\nBRAMKA DANYCH: PRZESZŁA')
process.exit(zle.length ? 1 : 0)
