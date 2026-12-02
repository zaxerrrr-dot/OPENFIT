// Scalanie „ostatni zapis wygrywa” per rekord (plan 3.9; wzór lib/sync-merge.js w Habcore Gym).
// Rekord: { id, _ts, deleted? }. Usunięcie to nagrobek (deleted: true) z własnym _ts – dzięki temu
// usunięcie na telefonie wygrywa ze starszą edycją w przeglądarce i odwrotnie.
export function newer(a, b) {
  if (!a) return b
  if (!b) return a
  const ta = a._ts || 0, tb = b._ts || 0
  if (ta !== tb) return ta > tb ? a : b
  // remis: nagrobek wygrywa (bezpieczniej usunąć raz niż wskrzesić), potem stała kolejność
  if (!!a.deleted !== !!b.deleted) return a.deleted ? a : b
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b
}
export function mergeLists(local, remote) {
  const map = new Map()
  for (const r of local || []) if (r && r.id != null) map.set(r.id, r)
  const changed = []
  for (const r of remote || []) {
    if (!r || r.id == null) continue
    const cur = map.get(r.id)
    const win = newer(cur, r)
    if (win !== cur) { map.set(r.id, win); changed.push(win) }
  }
  return { items: [...map.values()], changed }
}
// rekordy, które trzeba wysłać: zmienione lokalnie po ostatniej udanej wysyłce
export const pending = (items, sentTs) => (items || []).filter(r => (r._ts || 0) > (sentTs || 0))
// nagrobki starsze niż 90 dni można wyrzucić z urządzenia (serwer trzyma własne)
export const prune = (items, now = Date.now(), keepMs = 90 * 864e5) =>
  (items || []).filter(r => !r.deleted || now - (r._ts || 0) < keepMs)
let _last = 0
// znacznik czasu rosnący także przy dwóch zmianach w tej samej milisekundzie
export function stamp(now = Date.now()) { _last = Math.max(now, _last + 1); return _last }
// id zaczyna się od czasu utworzenia (base36, stała długość) – sortowanie po id = kolejność dodania
export function newId(prefix = 'e') {
  const a = new Uint8Array(6)
  if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(a)
  else for (let i = 0; i < a.length; i++) a[i] = Math.random() * 256
  return prefix + '-' + stamp().toString(36).padStart(9, '0') + Array.from(a, b => (b % 36).toString(36)).join('')
}
