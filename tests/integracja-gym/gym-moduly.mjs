// Ładuje NIEZMIENIONY kod Habcore Gym (plan 10.2) do testów w Node:
//   - frontend/src/lib/sister-nutrition.js (cleanDay, cleanSummary, link, refresh, readSummary …)
//   - api/sources/nutrition.js (cleanDay, openNutritionSource – źródło trenera)
// Pliki są kopiowane bajt w bajt do katalogu tymczasowego (repo Gym tylko do odczytu); jedynie ich
// importy z Gym (capacitor-fetch, coach-secrets, build-caps) dostają atrapy. Suma SHA-256 skopiowanego pliku
// jest porównywana z oryginałem, więc test zawsze działa na kodzie identycznym z Gym.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { K } from '../lib/konfig.mjs'

const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')

const ATRAPY = {
  'capacitor-fetch.js': 'export const nativeFetch = (u, i) => globalThis.__gymFetch ? globalThis.__gymFetch(u, i) : fetch(u, i)\n',
  'coach-secrets.js': 'const m = globalThis.__gymSecrets ||= new Map()\nexport const secureGet = async k => m.get(k) ?? null\nexport const secureSet = async (k, v) => { m.set(k, v) }\nexport const secureRemove = async k => { m.delete(k) }\n',
  'build-caps.js': 'export const offlineBuild = () => false\n',
}

/** { front, serwer, sumy: { front, serwer }, katalog } – moduły z danego drzewa Gym (domyślnie K.gym). */
export async function zaladujGym(korzen = K.gym) {
  const zrFront = path.join(korzen, 'frontend/src/lib/sister-nutrition.js')
  const zrSerwer = path.join(korzen, 'api/sources/nutrition.js')
  const kat = fs.mkdtempSync(path.join(os.tmpdir(), 'hfit-gym-'))
  fs.mkdirSync(path.join(kat, 'lib')); fs.mkdirSync(path.join(kat, 'sources'))
  fs.copyFileSync(zrFront, path.join(kat, 'lib/sister-nutrition.js'))
  for (const [n, t] of Object.entries(ATRAPY)) fs.writeFileSync(path.join(kat, 'lib', n), t)
  fs.copyFileSync(zrSerwer, path.join(kat, 'sources/nutrition.js'))
  fs.writeFileSync(path.join(kat, 'package.json'), '{"type":"module"}')
  // Importy serwerowego nutrition.js (jeśli są) – kopiowane z Gym bez zmian.
  for (const m of fs.readFileSync(zrSerwer, 'utf8').matchAll(/from '(\.\/[^']+)'/g)) fs.copyFileSync(path.join(korzen, 'api/sources', m[1]), path.join(kat, 'sources', m[1]))
  const sumy = { front: sha(zrFront), serwer: sha(zrSerwer) }
  if (sha(path.join(kat, 'lib/sister-nutrition.js')) !== sumy.front || sha(path.join(kat, 'sources/nutrition.js')) !== sumy.serwer) throw new Error('kopia kodu Gym różni się od oryginału')
  // localStorage dla saveLink/loadLink (Node nie ma go domyślnie albo wymaga flagi).
  if (typeof globalThis.localStorage === 'undefined' || !globalThis.localStorage?.setItem) {
    const m = new Map()
    globalThis.localStorage = { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear() }
  }
  const front = await import(pathToFileURL(path.join(kat, 'lib/sister-nutrition.js')).href)
  const serwer = await import(pathToFileURL(path.join(kat, 'sources/nutrition.js')).href)
  return { front, serwer, sumy, katalog: kat, sprzataj: () => fs.rmSync(kat, { recursive: true, force: true }) }
}
