// IndexedDB: lokalna kopia kolekcji właściciela (plan 3.9). Jedna baza, jeden magazyn na kolekcję
// (klucz = id rekordu) + „meta” (znaczniki synchronizacji, kolejka zmian). Pełnej bazy produktów
// tu nie ma – tylko dziennik z migawkami, własne produkty, przepisy, cele, odczyty, ustawienia.
export const COLLECTIONS = ['diary', 'custom', 'recipes', 'targets', 'readings', 'settings']
const NAME = 'openfit', VERSION = 1
let _db = null

function open() {
  if (_db) return _db
  _db = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('brak IndexedDB'))
    const rq = indexedDB.open(NAME, VERSION)
    rq.onupgradeneeded = () => {
      const db = rq.result
      for (const c of COLLECTIONS) if (!db.objectStoreNames.contains(c)) db.createObjectStore(c, { keyPath: 'id' })
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta')
    }
    rq.onsuccess = () => resolve(rq.result)
    rq.onerror = () => reject(rq.error)
  })
  _db.catch(() => { _db = null })
  return _db
}
const done = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error) })
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })

export async function all(coll) { const db = await open(); return req(db.transaction(coll).objectStore(coll).getAll()) }
export async function putMany(coll, items) {
  if (!items.length) return
  const db = await open(), tx = db.transaction(coll, 'readwrite'), st = tx.objectStore(coll)
  for (const it of items) st.put(it)
  return done(tx)
}
export async function removeMany(coll, ids) {
  if (!ids.length) return
  const db = await open(), tx = db.transaction(coll, 'readwrite'), st = tx.objectStore(coll)
  for (const id of ids) st.delete(id)
  return done(tx)
}
export async function metaGet(key) { const db = await open(); return req(db.transaction('meta').objectStore('meta').get(key)) }
export async function metaSet(key, value) {
  const db = await open(), tx = db.transaction('meta', 'readwrite')
  tx.objectStore('meta').put(value, key)
  return done(tx)
}
// Wylogowanie: usuwa całą bazę (plan 9.2 C – „po wylogowaniu lokalne dane są czyszczone”).
export async function wipe() {
  try { const db = await open(); db.close() } catch { /* nie było bazy */ }
  _db = null
  if (typeof indexedDB === 'undefined') return
  await new Promise(res => { const r = indexedDB.deleteDatabase(NAME); r.onsuccess = r.onerror = r.onblocked = () => res() })
}
