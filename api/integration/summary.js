// Habcore FIT → Habcore Gym: dzienne sumy w schemacie `opennutrition.summary.v1` (plan 6.1, kontrakt
// contract/schemas/summary.v1.schema.json, odbiór w Gym: frontend/src/lib/sister-nutrition.js cleanDay).
//
// Zasada nadrzędna (twardy warunek 4): z tej funkcji wychodzą WYŁĄCZNIE liczby na dzień. Żadnych posiłków,
// nazw produktów, identyfikatorów źródeł ani wpisów. Zapytania SQL czytają tylko kolumny liczbowe i datę;
// wynik budowany jest od zera z białej listy pól (nigdy przez kopiowanie rekordu), a test schematu
// (additionalProperties: false) pilnuje, żeby nic nie dopisało się po cichu.
// Bez zależności od api/lib (moduł działa i testuje się sam; serwer A podłącza go przez api/lib/modules.js).
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const SCHEMA = 'opennutrition.summary.v1';
export const MAX_DAYS = 400;
// Posiłek „białkowy” (jak kropki w openNutrition): co najmniej 0,4 g białka na kg masy ciała.
export const PROTEIN_MEAL_G_PER_KG = 0.4;

const DAY = 86400000;
const r1 = v => (v === null || v === undefined || !Number.isFinite(+v) ? null : Math.round(+v * 10) / 10);
const dayMs = iso => Date.parse(iso + 'T12:00:00Z');
const isoOf = ms => new Date(ms).toISOString().slice(0, 10);
const weekday = iso => new Date(dayMs(iso)).getUTCDay(); // 0 = niedziela, jak target.dniTygodnia

/** Zakres z zapytania: oba końce ISO, from ≤ to; dłuższy niż MAX_DAYS przycinany do ostatnich MAX_DAYS dni. Null = zły. */
export function cleanRange(from, to) {
  if (!ISO_DATE.test(String(from || '')) || !ISO_DATE.test(String(to || ''))) return null;
  if (!Number.isFinite(dayMs(from)) || !Number.isFinite(dayMs(to)) || from > to) return null;
  if ((dayMs(to) - dayMs(from)) / DAY + 1 > MAX_DAYS) from = isoOf(dayMs(to) - (MAX_DAYS - 1) * DAY);
  return { from, to };
}

const parse = s => { try { return JSON.parse(s); } catch { return null; } };

/** Cele (tabela targets): aktywne rekordy, posortowane po `od` (null = od zawsze). */
function loadTargets(db, uid) {
  return db.prepare('SELECT data FROM targets WHERE user_id = ? AND deleted = 0').all(uid)
    .map(r => parse(r.data)).filter(t => t && t.deleted !== true)
    .sort((a, b) => String(a.od || '').localeCompare(String(b.od || '')));
}

/**
 * Cel na dzień: rodzaj „trening” w dniu treningowym (wzorzec dniTygodnia albo trening w odczytach z Apple
 * Health), inaczej „domyslny”. W obrębie rodzaju wygrywa najnowszy `od` ≤ data. Wynik: { energy, protein } | null.
 */
export function targetFor(targets, date, trainingDay) {
  const pick = kind => {
    let best = null;
    for (const t of targets) {
      const k = t.rodzaj || (t.id === 'trening' ? 'trening' : 'domyslny');
      if (k !== kind) continue;
      if (t.od && t.od > date) continue;
      best = t; // posortowane rosnąco po od → ostatni pasujący jest najnowszy
    }
    return best;
  };
  const training = pick('trening');
  const isTraining = trainingDay || (training && Array.isArray(training.dniTygodnia) && training.dniTygodnia.includes(weekday(date)));
  const t = (isTraining && training) || pick('domyslny');
  if (!t) return null;
  const energy = r1(t.kcal), protein = r1(t.bialko);
  if (energy == null && protein == null) return null;
  return { energy, protein };
}

/** Ostatnia znana masa ciała ≤ data: odczyt „waga”, inaczej waga z kalkulatora celu. */
function weightFinder(db, uid, targets) {
  const rows = db.prepare("SELECT date, data FROM readings WHERE user_id = ? AND deleted = 0 AND date IS NOT NULL ORDER BY date").all(uid)
    .map(r => ({ date: r.date, v: parse(r.data) })).filter(r => r.v && r.v.rodzaj === 'waga' && +r.v.wartosc > 20 && +r.v.wartosc < 400)
    .map(r => ({ date: r.date, kg: +r.v.wartosc }));
  const calc = [...targets].reverse().map(t => +t?.kalkulator?.waga).find(w => w > 20 && w < 400) || null;
  return date => {
    let kg = null;
    for (const r of rows) { if (r.date > date) break; kg = r.kg; }
    return kg ?? calc;
  };
}

/** Dni treningowe w zakresie: odczyt „trening” z Apple Health albo ręczny. */
function trainingDays(db, uid, from, to) {
  const out = new Set();
  for (const r of db.prepare('SELECT date, data FROM readings WHERE user_id = ? AND deleted = 0 AND date >= ? AND date <= ?').all(uid, from, to)) {
    const v = parse(r.data);
    if (v && v.rodzaj === 'trening') out.add(r.date);
  }
  return out;
}

/**
 * Post (opcjonalne pole addytywne v1): z ustawienia `post`, tylko gdy ma pełny kształt. Biała lista pól.
 * Kształt ustawienia (dla agenta C): { enabled, goalHours, startedAt: ISO|null, last: { start, end } | null,
 * window: { opensAt, closesAt } | null }. Bez ustawienia → pole pominięte.
 */
export function fastingFrom(value) {
  if (!value || typeof value !== 'object') return undefined;
  if (value.enabled !== true) return { enabled: false };
  const goal = +value.goalHours;
  if (!(goal >= 8 && goal <= 72)) return { enabled: false };
  const iso = v => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);
  const out = { enabled: true, goalHours: goal, startedAt: iso(value.startedAt) };
  if (value.last && iso(value.last.start) && iso(value.last.end)) out.last = { start: iso(value.last.start), end: iso(value.last.end) };
  if (value.window && iso(value.window.opensAt) && iso(value.window.closesAt)) out.window = { opensAt: iso(value.window.opensAt), closesAt: iso(value.window.closesAt) };
  return out;
}

/**
 * Odpowiedź dla Habcore Gym na [from, to]. Dzień bez wpisów jest pomijany (dzień niezapisany to nie dzień
 * zerowy – tak czyta go Gym). `complete: false`, gdy któryś wpis dnia nie ma kcal albo makro (suma zaniżona).
 */
export function buildSummary(db, userId, from, to) {
  if (!userId) throw new Error('brak konta');
  const uid = String(userId);
  // Tylko kolumny liczbowe, data i posiłek (do zliczenia posiłków białkowych – sam posiłek nie wychodzi).
  const rows = db.prepare(
    'SELECT date, meal, kcal, bialko, tluszcz, wegle, blonnik FROM entries WHERE user_id = ? AND deleted = 0 AND date >= ? AND date <= ? ORDER BY date'
  ).all(uid, from, to);
  const targets = loadTargets(db, uid);
  const weightOn = weightFinder(db, uid, targets);
  const training = trainingDays(db, uid, from, to);
  const byDay = new Map();
  for (const r of rows) {
    let d = byDay.get(r.date);
    if (!d) byDay.set(r.date, d = { kcal: 0, p: 0, f: 0, c: 0, fib: 0, fibAny: false, complete: true, meals: new Map() });
    const n = v => (v === null || v === undefined || !Number.isFinite(+v) ? null : +v);
    const k = n(r.kcal), p = n(r.bialko), f = n(r.tluszcz), c = n(r.wegle), fib = n(r.blonnik);
    if (k == null || p == null || f == null || c == null) d.complete = false;
    d.kcal += k || 0; d.p += p || 0; d.f += f || 0; d.c += c || 0;
    if (fib != null) { d.fib += fib; d.fibAny = true; }
    const m = r.meal || '?';
    d.meals.set(m, (d.meals.get(m) || 0) + (p || 0));
  }
  const days = [];
  for (const [date, d] of [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const day = { date, energy: r1(d.kcal), protein: r1(d.p), carbohydrate: r1(d.c), fat: r1(d.f), complete: d.complete };
    const t = targetFor(targets, date, training.has(date));
    if (t) day.targets = t;
    const kg = weightOn(date);
    if (kg) {
      const thr = kg * PROTEIN_MEAL_G_PER_KG;
      const pm = [...d.meals.values()].filter(g => g >= thr).length;
      day.proteinMeals = Math.min(12, pm);
    }
    if (d.fibAny) day.fibre = r1(d.fib);
    days.push(day);
  }
  const out = { schema: SCHEMA, days: days.slice(-MAX_DAYS) };
  const post = db.prepare("SELECT data FROM settings WHERE user_id = ? AND id = 'post' AND deleted = 0").get(uid);
  const fasting = post ? fastingFrom(parse(post.data)?.value) : undefined;
  if (fasting) out.fasting = fasting;
  return out;
}
