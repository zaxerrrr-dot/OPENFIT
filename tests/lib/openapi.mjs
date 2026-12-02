// OpenFIT – odczyt kontraktu: trasy z api/openapi.yaml i walidator schematów z contract/schemas.
import fs from 'node:fs'
import path from 'node:path'
import yaml from 'js-yaml'
import Ajv2020 from 'ajv/dist/2020.js'
import { REPO } from './konfig.mjs'

export const OPENAPI = path.join(REPO, 'api/openapi.yaml')
export const SCHEMATY = path.join(REPO, 'contract/schemas')
export const PRZYKLADY = path.join(REPO, 'contract/examples')

export let bladYaml = null
/**
 * Kontrakt jako obiekt. Gdy plik nie jest poprawnym YAML-em (zgłoszone A), wiersze z błędem są cytowane
 * w pamięci, żeby pozostałe testy mogły ruszyć; osobny test „poprawny YAML” i tak wtedy pada.
 */
export function wczytajOpenapi() {
  let tekst = fs.readFileSync(OPENAPI, 'utf8')
  try { return yaml.load(tekst) } catch (e) { bladYaml = bladYaml || e.message.split('\n')[0] }
  for (let i = 0; i < 50; i++) {
    try { return yaml.load(tekst) } catch (e) {
      const nr = e.mark?.line; if (nr == null) throw e
      const w = tekst.split('\n')
      w[nr] = w[nr].replace(/^(\s*[\w-]+): (.*)$/, (_, k, v) => `${k}: ${JSON.stringify(v)}`)
      tekst = w.join('\n')
    }
  }
  throw new Error('openapi.yaml: nie da się naprawić w pamięci')
}

const METODY = ['get', 'put', 'post', 'delete', 'patch', 'options', 'head']

/** Wszystkie operacje: [{ metoda, sciezka, klucz: 'GET /x', op }] */
export function trasy(doc = wczytajOpenapi()) {
  const out = []
  for (const [sciezka, item] of Object.entries(doc.paths || {}))
    for (const m of METODY) if (item[m]) out.push({ metoda: m.toUpperCase(), sciezka, klucz: `${m.toUpperCase()} ${sciezka}`, op: item[m] })
  return out
}

/** Ścieżka z podstawionymi parametrami (wartości syntetyczne, zgodne ze wzorcem). */
export function podstaw(sciezka) {
  return sciezka.replace(/\{([^}]+)\}/g, (_, n) => ({ ean: '5900000000017', src: 'atrapa-zbudowana', id: 'h-test-1' }[n] || 'h-test-1'))
}

let ajv = null
/** Walidator AJV (JSON Schema 2020-12) z załadowanymi wszystkimi schematami kontraktu. */
export function walidator() {
  if (ajv) return ajv
  ajv = new Ajv2020({ allErrors: true, strict: false })
  for (const f of fs.readdirSync(SCHEMATY).filter(f => f.endsWith('.json'))) ajv.addSchema(JSON.parse(fs.readFileSync(path.join(SCHEMATY, f), 'utf8')))
  return ajv
}

/** Sprawdza `dane` schematem (np. 'summary.v1.schema.json'); zwraca null albo opis błędów. */
export function sprawdzSchemat(id, dane) {
  const v = walidator().getSchema(id)
  if (!v) throw new Error('brak schematu ' + id)
  return v(dane) ? null : JSON.stringify(v.errors.slice(0, 5))
}
