// Cele kcal/makro: rekordy celu, makro z kcal i „Wyrównaj”. Propozycję z ankiety liczy lib/algorytm-celow.js.
import { policzMakro } from './algorytm-celow.js'
// Cel na dany dzień (kontrakt target.schema.json): rekord „trening” obowiązuje w dni z jego
// `dniTygodnia` (0 = niedziela), w pozostałe „domyslny”. Wyłączony cel treningowy = nagrobek.
export function targetFor(date, targets) {
  const live = (targets || []).filter(t => !t.deleted)
  const base = live.find(t => t.rodzaj === 'domyslny') || null
  const tr = live.find(t => t.rodzaj === 'trening') || null
  if (!tr || !(tr.kcal > 0)) return base
  const [y, m, d] = date.split('-').map(Number)
  return (tr.dniTygodnia || []).includes(new Date(y, m - 1, d).getDay()) ? tr : base
}
export const DEFAULT_TARGET = { id: 'domyslny', rodzaj: 'domyslny', od: null, kcal: 2300, bialko: 160, tluszcz: 70, wegle: 255, blonnik: 30 }

// ---- Makro z celu kcal (ekran Cele) ----
// Domyślny podział energii: białko 25% / tłuszcz 30% / węglowodany 45% (4/9/4 kcal na gram). Jeden prosty,
// przewidywalny wzór – działa też bez znanej wagi; podział „z wagi” (g/kg) daje kalkulator na tym samym ekranie.
export const KCAL_PER_G = { bialko: 4, tluszcz: 9, wegle: 4 }
export const DEFAULT_SPLIT = { bialko: 0.25, tluszcz: 0.30, wegle: 0.45 }
const MACRO_KEYS = ['bialko', 'tluszcz', 'wegle']
export const kcalOfMacros = t => MACRO_KEYS.reduce((a, k) => a + (Number(t && t[k]) || 0) * KCAL_PER_G[k], 0)
// aktualne proporcje energii z gramów (ułamki, suma 1) albo null, gdy makro nie są ustawione
export function splitOf(t) {
  const total = kcalOfMacros(t)
  if (!(total > 0)) return null
  const out = {}
  for (const k of MACRO_KEYS) out[k] = (Number(t[k]) || 0) * KCAL_PER_G[k] / total
  return out
}
// gramy dla celu kcal w zadanych proporcjach: pełne gramy, suma energii w granicach ±5 kcal od celu
// (po zaokrągleniu resztę ≥ 2 kcal wyrównuje gram największego z makro po 4 kcal/g, a gdy takiego nie ma – niczego nie rusza)
export function macrosFromKcal(kcal, split = DEFAULT_SPLIT) {
  const s = split && MACRO_KEYS.some(k => split[k] > 0) ? split : DEFAULT_SPLIT
  const sum = MACRO_KEYS.reduce((a, k) => a + (s[k] > 0 ? s[k] : 0), 0)
  const out = {}
  if (!(kcal > 0)) { for (const k of MACRO_KEYS) out[k] = 0; return out }
  for (const k of MACRO_KEYS) out[k] = Math.max(0, Math.round(kcal * (s[k] > 0 ? s[k] : 0) / sum / KCAL_PER_G[k]))
  const diff = kcal - kcalOfMacros(out)
  const fix = ['wegle', 'bialko'].filter(k => s[k] > 0).sort((a, b) => s[b] - s[a])[0]
  if (fix && Math.abs(diff) >= 2) out[fix] = Math.max(0, out[fix] + Math.round(diff / KCAL_PER_G[fix]))
  return out
}
// „Wyrównaj”: różnica między celem kcal a sumą makro rozłożona na wszystkie trzy makra w ich aktualnych proporcjach
export const balanceMacros = t => macrosFromKcal(t.kcal, splitOf(t) || DEFAULT_SPLIT)

// Makro „z wagi” (gdy jest pomiar): te same zasady co w propozycji z ankiety (lib/algorytm-celow.js) – białko
// 1,6–2,2 g/kg wg celu i treningów, tłuszcz z udziału energii z minimum g/kg, reszta węglowodany. Bez profilu:
// utrzymanie wagi, wariant męski wzoru tłuszczu (niższe minimum).
export function macrosFromWeight(kcal, weight, profil = null) {
  if (!(kcal > 0) || !(weight > 0)) return null
  const p = profil || {}
  const { bialko, tluszcz, wegle } = policzMakro({ kcal, plec: p.plec === 'k' ? 'k' : 'm', waga: weight, wzrost: p.wzrost || null, wagaDocelowa: p.wagaDocelowa || null,
    cel: p.cel || 'utrzymac', tempo: p.tempo || 0, treningi: p.treningi || 0 }).gramy
  return { bialko, tluszcz, wegle }
}
