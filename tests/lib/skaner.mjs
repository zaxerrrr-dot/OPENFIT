// OpenFIT – wspólny skaner zawartości dla bramki danych (plan 10.6).
//
// Szuka w plikach, strumieniach tar (docker save, docker export, paczki) i tekstach:
//   - plików baz danych (po nazwie i po nagłówku „SQLite format 3”),
//   - plików danych po rozszerzeniu (.jsonl/.csv/.parquet powyżej progu, katalogi dane/ i zrodla/),
//   - sekretów (klucz Anthropic, klucze prywatne, tokeny integracji on_…, pliki .env z wartościami),
//   - znaczników atrapy źródła-adaptera (losowe na każde uruchomienie, patrz lib/znacznik.mjs).
//
// Niczego nie zapisuje na dysk; wynik to lista znalezisk { gdzie, co, waga }.
import zlib from 'node:zlib'

export const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'latin1')

// Rozszerzenia, które nigdy nie mogą trafić do repo/obrazu/paczki (niezależnie od rozmiaru).
const ZAKAZANE_ROZSZ = /\.(sqlite3?|db|db3|sqlite-wal|sqlite-shm|db-wal|db-shm|s3db|sl3|mdb|accdb|realm|parquet|p8|p12|pfx|mobileprovision|keystore|jks)$/i
// Rozszerzenia danych dozwolone tylko poniżej progu (np. małe słowniki CC0 w data/slownik-pl/).
const DANE_ROZSZ = /\.(jsonl|ndjson|csv|tsv)$/i
export const PROG_DANYCH = Number(process.env.FIT_PROG_DANYCH || 512 * 1024)
// Katalogi danych z planu 5.3 (w repo, obrazie i paczce – zawsze błąd).
const ZAKAZANE_KAT = /(^|\/)(dane|zrodla|backup|kopie)(\/|$)/i
// Pliki środowiska z sekretami (wzorzec .env.example jest dozwolony).
const PLIK_ENV = /(^|\/)\.env(\.[^/]*)?$/i
const PLIK_ENV_OK = /(^|\/)\.env\.(example|przyklad|sample|template)$/i

const SEKRETY = [
  ['klucz API Anthropic', /sk-ant-[A-Za-z0-9_-]{20,}/g, m => !/^sk-ant-(x+|\.+|EXAMPLE|PRZYKLAD|test-?klucz)/i.test(m)],
  ['klucz prywatny', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/],
  ['token integracji on_', /\bon_[A-Za-z0-9_-]{32,}\b/g, m => /[0-9]/.test(m) && /[A-Z]/.test(m) && /[a-z]/.test(m) && !/_[a-z]+_/.test(m.slice(3))],
  ['klucz AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['token GitHub', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
]

// Ścieżki ignorowane w skanach treści (biblioteki zewnętrzne mają swoje przykłady kluczy itp.).
const POMIJANE_TRESC = /(^|\/)(node_modules|\.git|Pods|DerivedData|ms-playwright|node-compile-cache)(\/|$)/

export function sprawdzNazwe(nazwa, rozmiar, gdzie, { wObrazie = false } = {}) {
  const out = []
  const n = nazwa.replace(/^\.\//, '')
  if (/(^|\/)node_modules\//.test(n) && !/\.(sqlite3?|db)$/i.test(n)) return out
  if (ZAKAZANE_ROZSZ.test(n)) out.push({ gdzie: `${gdzie}:${n}`, co: 'plik bazy/sekretu po rozszerzeniu', waga: 'krytyczny' })
  if (DANE_ROZSZ.test(n) && rozmiar > PROG_DANYCH) out.push({ gdzie: `${gdzie}:${n}`, co: `plik danych ${rozmiar} B > próg ${PROG_DANYCH} B`, waga: 'krytyczny' })
  // W obrazie systemowym katalogi „backup” itp. mogą istnieć w bazie systemu – sprawdzamy tylko /app, /var/lib, /data.
  if (ZAKAZANE_KAT.test(n) && (!wObrazie || /^(app|srv|data|usr\/src\/app|home)\//.test(n))) out.push({ gdzie: `${gdzie}:${n}`, co: 'katalog danych (dane/, zrodla/, backup/)', waga: 'krytyczny' })
  if (PLIK_ENV.test(n) && !PLIK_ENV_OK.test(n)) out.push({ gdzie: `${gdzie}:${n}`, co: 'plik .env', waga: 'krytyczny' })
  return out
}

/** Treść: nagłówek SQLite, sekrety, znaczniki. `znaczniki` – tablica napisów (losowe znaczniki atrapy). */
export function sprawdzTresc(buf, gdzie, opts = {}) {
  const { znaczniki = [], sekrety = true } = opts
  const out = []
  if (!buf || !buf.length) return out
  if (!opts.bezMagii && buf.length >= 16 && buf.subarray(0, 16).equals(SQLITE_MAGIC)) out.push({ gdzie, co: 'plik SQLite (nagłówek)', waga: 'krytyczny' })
  if (POMIJANE_TRESC.test(gdzie)) return out
  // Pliki binarne duże – tekst tylko z pierwszych 8 MB.
  const txt = buf.subarray(0, 8 * 1024 * 1024).toString('latin1')
  for (const z of znaczniki) if (z && txt.includes(z)) out.push({ gdzie, co: `znacznik atrapy „${z}”`, waga: 'krytyczny' })
  if (sekrety) for (const [co, re, ok = () => true] of SEKRETY) {
    const r = new RegExp(re.source, 'g')
    for (const m of txt.matchAll(r)) if (ok(m[0])) { out.push({ gdzie, co: `${co} (${m[0].slice(0, 12)}…)`, waga: 'krytyczny' }); break }
  }
  return out
}

/* --------------------------------------------------------------- tar ---- */

function oct(b) { const s = b.toString('latin1').replace(/\0.*$/s, '').trim(); return s ? parseInt(s, 8) : 0 }
const jestTar = b => b.length >= 512 && b.toString('latin1', 257, 262) === 'ustar'
const jestGzip = b => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b
const jestZstd = b => b.length > 4 && b.readUInt32LE(0) === 0xFD2FB528

/**
 * Skan dużej zawartości strumieniowo: rozpoznaje gzip/tar po pierwszych bajtach, resztę czyta
 * kawałkami (znaczniki i sekrety z zakładką między kawałkami). `zrodlo` – async iterable Bufferów.
 */
export async function skanujStrumien(zrodlo, gdzie, opts = {}, poziom = 0) {
  const it = zrodlo[Symbol.asyncIterator]()
  let pierwszy = Buffer.alloc(0)
  let koniec = false
  while (pierwszy.length < 512) { const { value, done } = await it.next(); if (done) { koniec = true; break } pierwszy = Buffer.concat([pierwszy, value]) }
  async function* reszta() { if (pierwszy.length) yield pierwszy; if (koniec) return; while (true) { const { value, done } = await it.next(); if (done) return; yield value } }
  if (poziom < 4 && jestGzip(pierwszy)) {
    const { Readable } = await import('node:stream')
    const gz = Readable.from(reszta()).pipe(zlib.createGunzip())
    return skanujStrumien(gz, gdzie + '(gz)', opts, poziom + 1)
  }
  if (poziom < 4 && jestZstd(pierwszy)) return [{ gdzie, co: 'warstwa zstd – nie da się przeskanować (pomiń kompresję zstd lub użyj docker export)', waga: 'ostrzeżenie' }]
  if (poziom < 4 && jestTar(pierwszy)) return skanujTar(reszta(), gdzie, opts, poziom + 1)
  const out = sprawdzTresc(pierwszy.subarray(0, 16), gdzie, { ...opts, znaczniki: [], sekrety: false })
  const zakladka = 256
  let ogon = Buffer.alloc(0)
  for await (const c of reszta()) {
    const okno = Buffer.concat([ogon, c])
    for (const f of sprawdzTresc(okno, gdzie, { ...opts, bezMagii: true })) if (!out.some(o => o.co === f.co)) out.push(f)
    ogon = okno.subarray(Math.max(0, okno.length - zakladka))
  }
  return out
}

/**
 * Skanuje strumień tar (np. `docker save`, `docker export`, paczka .tar/.tgz) wpis po wpisie.
 * Wpisy będące tarami (warstwy obrazu) i gzipami są skanowane rekurencyjnie, strumieniowo.
 */
export async function skanujTar(zrodlo, gdzie, opts = {}, poziom = 0) {
  const out = []
  const { PassThrough } = await import('node:stream')
  let bufor = Buffer.alloc(0)
  let h = null // bieżący wpis
  let dlugaNazwa = null
  const MALY = 8 * 1024 * 1024
  const start = (nazwa, rozmiar, typ) => {
    const plik = typ === '0' || typ === '\0' || typ === '7'
    const meta = typ === 'L' || typ === 'x' || typ === 'g'
    h = { nazwa, rozmiar, typ, plik, meta, pozostalo: rozmiar, dopelnienie: (512 - (rozmiar % 512)) % 512, czesci: [], pt: null, wynik: null }
    if (plik) out.push(...sprawdzNazwe(nazwa, rozmiar, gdzie, opts))
    if (plik && rozmiar > MALY) { h.pt = new PassThrough({ highWaterMark: 1 << 20 }); h.wynik = skanujStrumien(h.pt, `${gdzie}:${nazwa}`, opts, poziom + 1) }
  }
  const koniecWpisu = async () => {
    if (h.meta) {
      const b = Buffer.concat(h.czesci)
      if (h.typ === 'L') dlugaNazwa = b.toString('latin1').replace(/\0.*$/s, '')
      if (h.typ === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(b.toString('utf8')); if (m) dlugaNazwa = m[1] }
    } else if (h.pt) { h.pt.end(); out.push(...await h.wynik) } else if (h.plik && h.czesci.length) {
      const { Readable } = await import('node:stream')
      out.push(...await skanujStrumien(Readable.from([Buffer.concat(h.czesci)]), `${gdzie}:${h.nazwa}`, opts, poziom + 1))
    }
    h = null
  }
  for await (const kawalek of zrodlo) {
    bufor = bufor.length ? Buffer.concat([bufor, kawalek]) : Buffer.from(kawalek)
    while (true) {
      if (!h) {
        if (bufor.length < 512) break
        const nag = bufor.subarray(0, 512); bufor = bufor.subarray(512)
        if (nag.every(x => x === 0)) continue
        let nazwa = nag.toString('latin1', 0, 100).replace(/\0.*$/s, '')
        const prefiks = nag.toString('latin1', 345, 500).replace(/\0.*$/s, '')
        if (prefiks && nag.toString('latin1', 257, 262) === 'ustar') nazwa = prefiks + '/' + nazwa
        if (dlugaNazwa) { nazwa = dlugaNazwa; dlugaNazwa = null }
        start(nazwa, oct(nag.subarray(124, 136)), String.fromCharCode(nag[156] || 48))
        if (h.rozmiar === 0) { await koniecWpisu(); continue }
      }
      if (h.pozostalo > 0) {
        if (!bufor.length) break
        const n = Math.min(h.pozostalo, bufor.length)
        const c = Buffer.from(bufor.subarray(0, n)); bufor = bufor.subarray(n); h.pozostalo -= n
        if (h.pt) { if (!h.pt.write(c)) await new Promise(r => h.pt.once('drain', r)) } else if (h.plik || h.meta) h.czesci.push(c)
        if (h.pozostalo > 0) break
      }
      if (bufor.length < h.dopelnienie) break
      bufor = bufor.subarray(h.dopelnienie)
      await koniecWpisu()
    }
  }
  return out
}
