#!/usr/bin/env node
// Plan 10.5 – wydajność wyszukiwarki. Uruchomienie: node tests/wydajnosc/wyszukiwarka.mjs [--profil standard|maly] [--czas 600]
//
// - podpowiedzi: 5 zapytań/s (symulacja pisania: prefiksy 40 polskich zapytań), skany: 10 kodów/s – równolegle,
// - p50/p95/p99 i błędy; RSS procesu co 5 s (stabilność), zimny start po restarcie i po podmianie pliku bazy,
// - profil standard: limit 512 MB (systemd-run --scope MemoryMax=512M), progi: p95 szukania < 100 ms, kodu < 20 ms,
// - profil maly: 200 MB + 1 rdzeń (CPUQuota=100%) – pomiar kontrolny, bez progów (tylko raport).
// Domyślny czas 60 s (szybki przebieg); pełny pomiar z planu: --czas 600 (10 min) i --rss 1800 (30 min RSS).
// Źródła: atrapy A albo prawdziwe bazy B, gdy FIT_ZRODLA wskazuje katalog (np. /var/lib/openfit/zrodla – tylko odczyt).
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { uruchom, klient } from '../lib/serwer.mjs'
import { K, REPO } from '../lib/konfig.mjs'

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d }
const PROFIL = arg('profil', 'standard')
const CZAS = Number(arg('czas', process.env.FIT_DLUGIE ? 600 : 60)) * 1000
const LIMIT = PROFIL === 'maly' ? { mem: '200M', cpu: '100%' } : { mem: '512M', cpu: '' }

// 40 typowych polskich zapytań (plan 9.2 B) – B trzyma własną listę w repo; jeśli jest, bierzemy ją.
let ZAPYTANIA = ['ser żółty', 'jogurt naturalny', 'kurczak pierś', 'bulka', 'zurek', 'chleb razowy', 'mleko 2%', 'jajko', 'banan', 'jabłko',
  'masło', 'twarog poltlusty', 'ryż biały', 'makaron', 'płatki owsiane', 'kasza gryczana', 'ziemniaki', 'pomidor', 'ogórek', 'szynka',
  'kefir', 'serek wiejski', 'łosoś', 'tuńczyk', 'oliwa', 'czekolada gorzka', 'baton proteinowy', 'kabanosy', 'pierogi ruskie', 'barszcz',
  'granola', 'orzechy włoskie', 'awokado', 'mozzarella', 'parówki', 'schab', 'woda', 'sok pomarańczowy', 'kawa z mlekiem', 'pizza']
for (const f of ['tools/import/zapytania-pl.txt', 'data/zapytania-pl.txt', 'tools/import/test/zapytania.txt', 'data/slownik-pl/zapytania.txt']) {
  const p = path.join(REPO, f); if (fs.existsSync(p)) { ZAPYTANIA = fs.readFileSync(p, 'utf8').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#')); break }
}
const prefiksy = ZAPYTANIA.flatMap(z => { const out = []; for (let i = 2; i <= z.length; i += 2) out.push(z.slice(0, i)); out.push(z); return out })

const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))] * 10) / 10 }
const stat = xs => ({ n: xs.length, p50: pct(xs, 50), p95: pct(xs, 95), p99: pct(xs, 99), max: pct(xs, 100) })
const rssMB = pid => { try { return Math.round(Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024) } catch { return null } }

const owijka = K.url ? [] : ['systemd-run', '--scope', '--quiet', '--collect', '-p', `MemoryMax=${LIMIT.mem}`, ...(LIMIT.cpu ? ['-p', `CPUQuota=${LIMIT.cpu}`] : [])]
const zrodla = process.env.FIT_ZRODLA
const S = await uruchom({ owijka, atrapy: !zrodla, env: zrodla ? { FIT_SOURCES_DIR: zrodla } : {} })
const W = klient(S.url); await W.zaloguj(S.haslo)
const pid = () => { const r = spawnSync('pgrep', ['-f', `${K.serwer}`, '-n'], { encoding: 'utf8' }); return Number(r.stdout.trim()) || null }

// Kody: z pierwszych wyników (prawdziwe EAN-y ze źródeł) + kilka nieznanych.
const kody = new Set()
for (const z of ZAPYTANIA.slice(0, 20)) { const r = await W.req('GET', '/api/search?q=' + encodeURIComponent(z)); for (const p of r.json?.items || []) if (p.ean) kody.add(p.ean) }
const KODY = [...kody].slice(0, 50); if (!KODY.length) KODY.push('5900000000017')

async function zmierz(sciezka) {
  const t = performance.now()
  try { const r = await W.req('GET', sciezka); return { ms: performance.now() - t, ok: r.status === 200 || r.status === 404 } } catch { return { ms: performance.now() - t, ok: false } }
}

// Zimny start: restart i pierwsze zapytanie.
const zimny = {}
if (!S.zewnetrzny) {
  zimny.startMs = await S.restart()
  const W2 = klient(S.url); await W2.zaloguj(S.haslo)
  const t = performance.now(); await W2.req('GET', '/api/search?q=ser'); zimny.pierwszeSzukanieMs = Math.round(performance.now() - t)
  Object.assign(W.jar, W2.jar); W.jar.clear(); for (const [k, v] of W2.jar) W.jar.set(k, v)
}

const szukanie = [], skany = [], rss = []
let bledy = 0
const koniec = Date.now() + CZAS
const petla = async (co, nas, lista, cel) => {
  let i = 0; const odstep = 1000 / nas; const proby = []
  while (Date.now() < koniec) {
    const t0 = Date.now()
    proby.push(zmierz(co(lista[i++ % lista.length])).then(r => { cel.push(r.ms); if (!r.ok) bledy++ }))
    await new Promise(r => setTimeout(r, Math.max(0, odstep - (Date.now() - t0))))
  }
  await Promise.all(proby)
}
const probkiRss = setInterval(() => { const p = pid(); if (p) rss.push(rssMB(p)) }, 5000)
await Promise.all([
  petla(q => '/api/search?q=' + encodeURIComponent(q) + '&limit=20', 5, prefiksy, szukanie),
  petla(e => '/api/barcode/' + e, 10, KODY, skany),
])
clearInterval(probkiRss)

// Podmiana pliku bazy: nowa wersja manifestu atrapy → pierwsze zapytanie po przebudowie.
let podmiana = null
if (!S.zewnetrzny && !zrodla) {
  const man = path.join(S.dirs.zrodla, 'atrapa-zbudowana/manifest.json')
  const m = JSON.parse(fs.readFileSync(man, 'utf8')); m.wersja = 'atrapa-2'; m.zbudowano = new Date().toISOString(); fs.writeFileSync(man, JSON.stringify(m))
  const t = performance.now(); let r; for (let i = 0; i < 50; i++) { r = await W.req('GET', '/api/sources'); if (r.tekst.includes('atrapa-2')) break; await new Promise(x => setTimeout(x, 200)) }
  podmiana = { widocznaPoMs: Math.round(performance.now() - t), zauwazona: r.tekst.includes('atrapa-2') }
  const t2 = performance.now(); await W.req('GET', '/api/search?q=jogurt'); podmiana.pierwszeSzukanieMs = Math.round(performance.now() - t2)
}
const zyje = (await fetch(S.url + '/health').then(r => r.ok).catch(() => false))
await S.stop()

const wynik = {
  kiedy: new Date().toISOString(), profil: PROFIL, limit: LIMIT, czasS: CZAS / 1000, zrodla: zrodla || 'atrapy A',
  zapytan: ZAPYTANIA.length, kodow: KODY.length, szukanie: stat(szukanie), kod: stat(skany), bledy, zyjePoTescie: zyje,
  rssMB: { min: Math.min(...rss.filter(Boolean)), max: Math.max(...rss.filter(Boolean)), probek: rss.length, przebieg: rss },
  zimny, podmiana,
}
const progi = PROFIL === 'standard' ? [
  ['p95 wyszukiwania < 100 ms', wynik.szukanie.p95 != null && wynik.szukanie.p95 < 100],
  ['p95 kodu < 20 ms', wynik.kod.p95 != null && wynik.kod.p95 < 20],
  ['usługa żyje po teście (brak zabicia przez limit)', zyje],
  ['brak błędów', bledy === 0],
  ['RSS < 512 MB', wynik.rssMB.max < 512],
] : []
wynik.progi = progi.map(([n, ok]) => ({ n, ok }))
fs.mkdirSync(K.wyniki, { recursive: true })
fs.writeFileSync(path.join(K.wyniki, `wydajnosc-${PROFIL}.json`), JSON.stringify(wynik, null, 1))
console.log(`Profil ${PROFIL} (${LIMIT.mem}${LIMIT.cpu ? ', 1 rdzeń' : ''}), ${CZAS / 1000} s, źródła: ${wynik.zrodla}`)
console.log(`  szukanie: n=${wynik.szukanie.n} p50=${wynik.szukanie.p50} p95=${wynik.szukanie.p95} p99=${wynik.szukanie.p99} ms`)
console.log(`  kod:      n=${wynik.kod.n} p50=${wynik.kod.p50} p95=${wynik.kod.p95} p99=${wynik.kod.p99} ms`)
console.log(`  RSS: ${wynik.rssMB.min}–${wynik.rssMB.max} MB; błędy: ${bledy}; zimny start: ${JSON.stringify(zimny)}; podmiana: ${JSON.stringify(podmiana)}`)
for (const p of wynik.progi) console.log(`  ${p.ok ? 'OK  ' : 'BŁĄD'} ${p.n}`)
process.exit(wynik.progi.every(p => p.ok) ? 0 : 1)
