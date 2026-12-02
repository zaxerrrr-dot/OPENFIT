// Znaczniki atrapy (plan 10.6): losowe na każde uruchomienie, więc nigdy nie istnieją w repo jako tekst –
// jeśli skaner znajdzie je w repo/obrazie/logach/ładunku AI/odpowiedzi integracji, to znaczy, że dane
// „wyciekły” w trakcie testu. Zapisywane do tests/wyniki/znaczniki.json (katalog ignorowany przez git),
// żeby bramka danych mogła ich szukać po testach.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { K } from './konfig.mjs'

export function nowyZnacznik(rodzaj = 'X') {
  const z = `HFZ${rodzaj}${crypto.randomBytes(5).toString('hex').toUpperCase()}`
  try {
    fs.mkdirSync(K.wyniki, { recursive: true })
    const f = path.join(K.wyniki, 'znaczniki.json')
    let lista = []; try { lista = JSON.parse(fs.readFileSync(f, 'utf8')) } catch { /* nowy */ }
    lista.push(z); fs.writeFileSync(f, JSON.stringify(lista.slice(-200)))
  } catch { /* bez zapisu */ }
  return z
}

export function wszystkieZnaczniki() {
  try { return JSON.parse(fs.readFileSync(path.join(K.wyniki, 'znaczniki.json'), 'utf8')) } catch { return [] }
}

/** Syntetyczny wpis dziennika z migawką (nazwa niesie znacznik). */
export function wpis({ id, date, meal = 'obiad', name, grams = 100, na100 = { kcal: 200, bialko: 20, tluszcz: 10, wegle: 8, blonnik: 2 }, ts = Date.now(), src = 'atrapa-adapter', productId = 'a-1' }) {
  const w = {}
  for (const [k, v] of Object.entries(na100)) w[k] = v == null ? null : Math.round(v * grams / 100 * 100) / 100
  return { id, _ts: ts, date, meal, src, productId, name, qty: grams, unit: 'g', grams, na100, wartosci: w }
}
