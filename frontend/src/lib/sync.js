// Synchronizacja jednej kolekcji (plan 3.9): wyślij zmienione lokalnie, pobierz zmiany, scal
// „ostatni zapis wygrywa” per rekord. Czysta funkcja nad podanym API – testowana w sync.test.js
// na dwóch „urządzeniach” i wspólnym serwerze w pamięci.
import { mergeLists } from './merge.js'

const CHUNK = 500
export async function syncCollection(coll, { api, local, dirtyIds, since }) {
  const byId = new Map(local.map(r => [r.id, r]))
  const send = [...dirtyIds].map(id => byId.get(id)).filter(Boolean)
  for (let i = 0; i < send.length; i += CHUNK) await api.push(coll, send.slice(i, i + CHUNK))
  const res = await api.pull(coll, since)
  const { items, changed } = mergeLists(local, (res && res.items) || [])
  // wysłane rekordy: tylko te, których nikt nie zmienił w trakcie (porównanie po _ts)
  return { items, changed, sent: send.map(r => ({ id: r.id, _ts: r._ts })), ts: (res && res.ts) || Date.now() }
}
