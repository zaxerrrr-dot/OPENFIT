// Przeliczenia wartości odżywczych. Źródła podają wartości na 100 g (lub 100 ml); wpis w dzienniku
// trzyma MIGAWKĘ: wartości na 100 oraz policzone sumy – zmiana produktu w bazie nie zmienia historii.
import { t } from '../i18n/core.js'
export const KEYS = ['kcal', 'bialko', 'tluszcz', 'wegle', 'blonnik', 'cukry', 'nasycone', 'sol']
export const MAIN = ['kcal', 'bialko', 'tluszcz', 'wegle']
// Nazwy czytane w chwili użycia (gettery) – język interfejsu może się zmienić w trakcie działania.
const lazy = (keys, prefix) => Object.defineProperties({}, Object.fromEntries(keys.map(k => [k, { enumerable: true, get: () => t(prefix + k) }])))
export const LABELS = lazy(['kcal', 'bialko', 'tluszcz', 'wegle', 'blonnik', 'cukry', 'nasycone', 'sol'], 'common.nut.')
export const SHORT = lazy(['bialko', 'tluszcz', 'wegle'], 'common.short.')

export const MEALS = [
  { id: 'sniadanie', icon: 'sunrise' },
  { id: 'drugie_sniadanie', icon: 'apple' },
  { id: 'obiad', icon: 'bowl' },
  { id: 'podwieczorek', icon: 'cup' },
  { id: 'kolacja', icon: 'moon' },
  { id: 'przekaska', icon: 'cookie' }
].map(m => Object.defineProperty(m, 'name', { enumerable: true, get: () => t('common.meal.' + m.id) }))
export const mealName = id => (MEALS.find(m => m.id === id) || {}).name || id
// posiłek podpowiadany o danej godzinie (dotknięcie środkowego „+” w dolnej nawigacji)
export function mealForHour(h) {
  if (h < 10) return 'sniadanie'
  if (h < 12) return 'drugie_sniadanie'
  if (h < 15) return 'obiad'
  if (h < 18) return 'podwieczorek'
  if (h < 22) return 'kolacja'
  return 'przekaska'
}

const r1 = v => Math.round(v * 10) / 10
const r2 = v => Math.round(v * 100) / 100
// Jednostka w interfejsie: 'g' / 'ml' albo nazwa porcji produktu („kromka”, „sztuka”).
// W rekordzie wpisu (kontrakt): unit = g | ml | porcja | szt, a nazwa porcji w polu `portion`.
export const isBase = u => u === 'g' || u === 'ml'
export const unitsOf = product => [product.jednostka || 'g', ...(product.porcje || []).map(p => p.nazwa)]
export function toGrams(product, qty, unit) {
  if (!(qty > 0)) return 0
  if (isBase(unit)) return qty
  const p = (product.porcje || []).find(x => x.nazwa === unit)
  return p ? r1(qty * p.g) : 0
}
// wartości dla danej masy; pola, których źródło nie zna, zostają null (nie zero)
export function forGrams(na100, grams) {
  const out = {}
  for (const k of KEYS) {
    const v = na100 ? na100[k] : null
    out[k] = v == null ? null : (k === 'kcal' ? r1(v * grams / 100) : r2(v * grams / 100))
  }
  return out
}
export const zero = () => ({ kcal: 0, bialko: 0, tluszcz: 0, wegle: 0, blonnik: 0, cukry: 0, nasycone: 0, sol: 0 })
// suma wpisów (pomija usunięte); kcal do całości, reszta do 0,1 g
export function sum(entries) {
  const t = zero()
  for (const e of entries) {
    if (!e || e.deleted || !e.wartosci) continue
    for (const k of KEYS) t[k] += Number(e.wartosci[k]) || 0
  }
  for (const k of KEYS) t[k] = k === 'kcal' ? Math.round(t[k]) : r1(t[k])
  return t
}
export function byMeal(entries) {
  const out = {}
  for (const m of MEALS) out[m.id] = []
  for (const e of entries) if (!e.deleted) (out[e.meal] || (out[e.meal] = [])).push(e)
  // id zaczyna się od czasu utworzenia (lib/merge.js newId) – kolejność dodania, stabilna po edycji
  for (const k in out) out[k].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  return out
}
// kcal z makro (4/9/4) – podpowiedź przy własnym produkcie
export const kcalFromMacros = ({ bialko = 0, tluszcz = 0, wegle = 0 }) => Math.round(bialko * 4 + tluszcz * 9 + wegle * 4)
// Domyślna ilość przy dodawaniu: zawsze 100 g (100 ml dla produktu podanego w ml) – decyzja właściciela.
// Porcje produktu zostają do wyboru w przełączniku jednostek. Stała ilość, a nie „ostatnio użyta”, bo listy
// pokazują kcal na 100 g: szybkie „+” dodaje dokładnie tyle, ile widać w wierszu.
export const DEFAULT_QTY = 100
export const baseUnit = product => (product && product.jednostka === 'ml' ? 'ml' : 'g')
export function defaultAmount(product) { return { qty: DEFAULT_QTY, unit: baseUnit(product) } }
const SZT = /^(szt|sztuka|sztuki)\b/i
// pola wpisu dziennika (kontrakt entry.schema.json) z produktu i ilości
export function entryFields(product, qty, unit) {
  const grams = toGrams(product, qty, unit)
  return {
    src: product.src ?? null, productId: product.id ?? null,
    name: product.marka ? `${product.nazwa}, ${product.marka}` : product.nazwa,
    qty, unit: isBase(unit) ? unit : (SZT.test(unit) ? 'szt' : 'porcja'), portion: isBase(unit) ? null : unit,
    grams, na100: { ...product.na100 }, wartosci: forGrams(product.na100, grams)
  }
}
// jednostka interfejsu z wpisu (do edycji i „ostatnio użytej ilości”)
export const entryUnit = e => (isBase(e.unit) ? e.unit : (e.portion || e.unit))
// produkt odtworzony z migawki wpisu – działa offline (ostatnie, edycja wpisu)
export function productFromEntry(e) {
  const porcje = !isBase(e.unit) && e.portion && e.qty > 0 ? [{ nazwa: e.portion, g: r1(e.grams / e.qty) }] : []
  return { src: e.src ?? null, id: e.productId ?? null, nazwa: e.name, marka: null, jednostka: e.unit === 'ml' ? 'ml' : 'g', na100: e.na100 || per100From(e), porcje }
}
function per100From(e) {
  const o = {}
  for (const k of KEYS) o[k] = e.wartosci && e.wartosci[k] != null && e.grams > 0 ? r1(e.wartosci[k] * 100 / e.grams) : null
  return o
}
export const productKey = p => `${p.src || '-'}|${p.id || p.nazwa}`

// Przepis: suma składników; jako „produkt” ma porcję = całość / liczba porcji.
export function recipeTotals(recipe) {
  const items = (recipe.skladniki || []).map(i => ({ wartosci: forGrams(i.na100, i.grams) }))
  const raw = (recipe.skladniki || []).reduce((a, i) => a + (Number(i.grams) || 0), 0)
  return { total: sum(items), grams: recipe.wagaGotowego > 0 ? recipe.wagaGotowego : raw }
}
export function recipeAsProduct(recipe) {
  const { total, grams } = recipeTotals(recipe)
  const w = grams > 0 ? grams : 100
  const na100 = {}
  for (const k of KEYS) na100[k] = r1(total[k] * 100 / w)
  const n = Math.max(1, Number(recipe.porcje) || 1)
  return { src: 'przepis', id: recipe.id, nazwa: recipe.nazwa, marka: null, jednostka: 'g', na100, porcje: [{ nazwa: 'porcja', g: r1(w / n) }] }
}
export const customAsProduct = c => ({ src: 'wlasne', id: c.id, nazwa: c.nazwa, marka: c.marka || null, ean: c.ean || null, jednostka: c.jednostka || 'g', na100: c.na100, porcje: c.porcje || [] })
// postęp wobec celu: ułamek 0..1 dla paska, nadwyżka osobno (pasek nie rośnie ponad 100%)
export function progress(value, target) {
  if (!(target > 0)) return { frac: 0, over: 0, left: null }
  return { frac: Math.min(1, Math.max(0, value / target)), over: Math.max(0, value - target), left: Math.max(0, target - value) }
}
// nazwa źródła przy produkcie („źródło widoczne przy produkcie”)
export const SRC_NAMES = { off: 'Open Food Facts', usda: 'USDA FoodData Central', ciqual: 'Ciqual (ANSES)' }
const SRC_OWN = ['wlasne', 'przepis', 'ai', 'internet']
export const srcName = (src, sources) => {
  const s = (sources || []).find(x => x.id === src)
  return (SRC_OWN.includes(src) && t('common.src.' + src)) || (s && s.nazwa) || SRC_NAMES[src] || (src && src.startsWith('atrapa') ? t('common.src.sample') : src) || t('common.src.unknown')
}
