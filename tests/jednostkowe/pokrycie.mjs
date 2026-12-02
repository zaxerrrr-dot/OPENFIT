#!/usr/bin/env node
// Plan 10.1 – bramka jednostkowa: uruchamia testy pakietów (api/, frontend/, tools/import/) i sprawdza mapę
// pokrycia tematów z planu (po słowach kluczowych w nazwach i treści testów – heurystyka; brak tematu =
// „do uzupełnienia przez autora obszaru”, nie dowód błędu). Wynik: tests/wyniki/jednostkowe.json.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { K, REPO } from '../lib/konfig.mjs'

const BEZ_URUCHAMIANIA = process.argv.includes('--tylko-mapa')

const TEMATY = [
  ['10.1 przeliczenia: porcja ↔ g ↔ ml', /porcj|portion|\bml\b/i, 'C/A'],
  ['10.1 przeliczenia: kJ ↔ kcal', /\bkj\b|kilod[żz]ul|4[.,]184/i, 'B/C'],
  ['10.1 przeliczenia: sól ↔ sód', /s[óo]l.*s[óo]d|sodium|2[.,]5\b/i, 'B/C'],
  ['10.1 sumy posiłku/dnia i zaokrąglenia', /sum[ay]? (dnia|posi[łl]ku)|daySum|sumDay|zaokr|round/i, 'C'],
  ['10.1 cele: BMR/TDEE, dni treningowe', /bmr|tdee|mifflin|harris|dni? trening|training day/i, 'C'],
  ['10.1 przepisy', /przepis|recipe/i, 'C'],
  ['10.1 import: filtry jakości', /filtr|jako[śs]ci|quality/i, 'B'],
  ['10.1 import: normalizacja (ogonki, ł)', /ogonk|normaliz|[łl] ?→ ?l|bez polskich|diacrit/i, 'B'],
  ['10.1 EAN/UPC: cyfra kontrolna, 12→13', /cyfr[aey] kontroln|checksum|check digit|upc|12 ?→ ?13/i, 'B'],
  ['10.1 deduplikacja', /dedup|duplikat|duplicate/i, 'B'],
  ['10.1 ranking i priorytety źródeł', /ranking|\brank|priorytet|priority/i, 'B'],
  ['10.1 rejestr: oba rodzaje (zbudowane/adapter)', /zbudowan|adapter/i, 'A'],
  ['10.1 rejestr: brak pliku = brak źródła bez błędu', /brak pliku|missing file|nie istnieje|bez pliku|ENOENT/i, 'A'],
  ['10.1 rejestr: zmiana priorytetów bez restartu', /bez restartu|reload|prze[łl]adow|hot/i, 'A/B'],
  ['10.1 sync: scalanie per rekord (LWW)', /scal|merge|lww|ostatni zapis/i, 'A/C'],
  ['10.1 sync: nagrobki', /nagrob|tombstone|deleted: ?true/i, 'A/C'],
  ['10.1 sync: dwa urządzenia', /dwa urz|two devices|drugie urz|urz[ąa]dzeni[ea] ?b/i, 'C'],
  ['10.1 sync: przestawiony zegar', /zegar|clock|skew|przestawion/i, 'A/C'],
  ['10.1 AI: lista dozwolonych pól', /dozwolon|allow-?list|whitelist/i, 'F'],
  ['10.1 AI: walidacja/naprawa schematu', /napraw|repair|walidac|schema/i, 'F'],
  ['10.1 AI: limit dzienny', /limit|bud[żz]et|budget/i, 'F'],
  ['10.1 AI: adapter-atrapa', /atrap|mock|fake/i, 'F'],
]

function plikiTestow() {
  const out = []
  const chodz = p => {
    let w; try { w = fs.readdirSync(p, { withFileTypes: true }) } catch { return }
    for (const e of w) {
      const pe = path.join(p, e.name)
      if (e.isDirectory()) { if (!/^(node_modules|\.git|dist|ios|android|wyniki|coverage)$/.test(e.name) && path.relative(REPO, pe) !== 'tests') chodz(pe) }
      else if (/\.(test|spec)\.(m?js|jsx|ts|tsx)$/.test(e.name) || /(^|\/)test\/.+\.(m?js)$/.test(path.relative(REPO, pe))) out.push(pe)
    }
  }
  chodz(REPO)
  return out
}

const pakiety = []
for (const d of ['api', 'frontend', 'tools/import']) {
  const pj = path.join(REPO, d, 'package.json')
  if (!fs.existsSync(pj)) { pakiety.push({ pakiet: d, stan: 'brak package.json' }); continue }
  const j = JSON.parse(fs.readFileSync(pj, 'utf8'))
  if (!j.scripts?.test) { pakiety.push({ pakiet: d, stan: 'brak skryptu test' }); continue }
  if (BEZ_URUCHAMIANIA) { pakiety.push({ pakiet: d, stan: 'nie uruchamiano' }); continue }
  if (!fs.existsSync(path.join(REPO, d, 'node_modules'))) {
    const i = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: path.join(REPO, d), encoding: 'utf8', timeout: 600000 })
    if (i.status !== 0) { pakiety.push({ pakiet: d, stan: 'npm ci nie powiodło się', log: (i.stderr || '').slice(-1500) }); continue }
  }
  const t0 = Date.now()
  const r = spawnSync('npm', ['test', '--silent'], { cwd: path.join(REPO, d), encoding: 'utf8', timeout: 900000, env: { ...process.env, CI: '1' } })
  const log = (r.stdout || '') + (r.stderr || '')
  const liczby = /(?:ℹ |Tests\s+)(?:pass|passed)?\s*(\d+)/.exec(log)
  pakiety.push({ pakiet: d, stan: r.status === 0 ? 'OK' : 'BŁĄD', kod: r.status, ms: Date.now() - t0, podsumowanie: log.split('\n').filter(l => /^(ℹ (tests|pass|fail))|Tests? +\d|Test Files/.test(l.trim())).join(' | '), log: r.status === 0 ? '' : log.slice(-3000) })
}

const pliki = plikiTestow()
const tresc = pliki.map(f => fs.readFileSync(f, 'utf8')).join('\n')
const mapa = TEMATY.map(([temat, re, kto]) => ({ temat, kto, pokryty: re.test(tresc), pliki: pliki.filter(f => re.test(fs.readFileSync(f, 'utf8'))).map(f => path.relative(REPO, f)).slice(0, 4) }))

for (const p of pakiety) console.log(`${p.stan === 'OK' ? 'OK  ' : p.stan === 'BŁĄD' ? 'BŁĄD' : '--  '} testy ${p.pakiet}: ${p.stan}${p.podsumowanie ? ' – ' + p.podsumowanie : ''}`)
console.log(`\nMapa pokrycia 10.1 (${pliki.length} plików testów poza tests/):`)
for (const m of mapa) console.log(`${m.pokryty ? ' ✔' : ' ✖'} ${m.temat} [${m.kto}]${m.pokryty ? '' : '  ← brak testu'}`)
fs.mkdirSync(K.wyniki, { recursive: true })
fs.writeFileSync(path.join(K.wyniki, 'jednostkowe.json'), JSON.stringify({ kiedy: new Date().toISOString(), pakiety, mapa }, null, 1))
process.exit(pakiety.some(p => p.stan === 'BŁĄD') ? 1 : 0)
