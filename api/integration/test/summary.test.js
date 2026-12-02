// Sumy dnia dla Habcore Gym: tylko liczby, schemat summary.v1 (additionalProperties: false), cele, posiłki białkowe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary, cleanRange, targetFor, fastingFrom, MAX_DAYS } from '../summary.js';
import { testDb, schema, example, validate, addEntry, addRow, U1 } from './helpers.js';

const SECRET_NAME = 'TAJNY_PRODUKT_Ąż_123';
const SECRET_SRC = 'zrodlo-prywatne';
const SECRET_ID = 'pid-998877';
const e = (id, date, meal, kcal, p, f, c, extra = {}) => ({
  id, _ts: 1, date, meal, name: SECRET_NAME, src: SECRET_SRC, productId: SECRET_ID, qty: 100, unit: 'g', grams: 100,
  wartosci: { kcal, bialko: p, tluszcz: f, wegle: c, blonnik: extra.fib ?? null }, ...extra,
});

function seeded() {
  const db = testDb();
  addEntry(db, e('a1', '2026-12-01', 'sniadanie', 500, 40, 20, 50, { fib: 5 }));
  addEntry(db, e('a2', '2026-12-01', 'obiad', 900.04, 60, 30, 80, { fib: 8.25 }));
  addEntry(db, e('a3', '2026-12-01', 'kolacja', 400, 10, 10, 60));
  addEntry(db, e('a4', '2026-12-01', 'obiad', 9999, 999, 999, 999, { deleted: true }));          // nagrobek – nie liczy się
  addEntry(db, e('b1', '2026-12-02', 'sniadanie', 300, 20, null, 30));                              // brak tłuszczu → niekompletny
  addEntry(db, e('c1', '2026-11-30', 'obiad', 700, 35, 20, 70));                                    // poniedziałek
  addRow(db, 'targets', { id: 'domyslny', _ts: 1, rodzaj: 'domyslny', od: null, kcal: 2300, bialko: 160 });
  addRow(db, 'targets', { id: 'domyslny-2', _ts: 1, rodzaj: 'domyslny', od: '2026-12-02', kcal: 2200, bialko: 150 });
  addRow(db, 'targets', { id: 'trening', _ts: 1, rodzaj: 'trening', od: null, kcal: 2600, bialko: 170, dniTygodnia: [1] });
  addRow(db, 'readings', { id: 'ah-w1', _ts: 1, date: '2026-11-01', rodzaj: 'waga', wartosc: 80, zrodlo: 'apple_health' }, { date: '2026-11-01' });
  return db;
}

test('sumy dnia: tylko liczby, zaokrąglone, nagrobki pominięte, dzień bez wpisów pominięty', () => {
  const out = buildSummary(seeded(), U1, '2026-11-29', '2026-12-03');
  assert.equal(out.schema, 'opennutrition.summary.v1');
  assert.deepEqual(out.days.map(d => d.date), ['2026-11-30', '2026-12-01', '2026-12-02']);
  const d1 = out.days[1];
  assert.deepEqual(d1, { date: '2026-12-01', energy: 1800, protein: 110, carbohydrate: 190, fat: 60, complete: true, targets: { energy: 2300, protein: 160 }, proteinMeals: 2, fibre: 13.3 });
  assert.equal(out.days[2].complete, false);
  assert.equal(out.days[2].fibre, undefined);
});

test('cele: dzień treningowy (wzorzec tygodnia albo trening w odczytach), najnowszy „od” wygrywa', () => {
  const db = seeded();
  let out = buildSummary(db, U1, '2026-11-30', '2026-12-02');
  assert.deepEqual(out.days.find(d => d.date === '2026-11-30').targets, { energy: 2600, protein: 170 });   // poniedziałek = wzorzec
  assert.deepEqual(out.days.find(d => d.date === '2026-12-02').targets, { energy: 2200, protein: 150 });   // od 2.12
  addRow(db, 'readings', { id: 'ah-t1', _ts: 1, date: '2026-12-02', rodzaj: 'trening', wartosc: 420, zrodlo: 'apple_health' }, { date: '2026-12-02' });
  out = buildSummary(db, U1, '2026-12-02', '2026-12-02');
  assert.deepEqual(out.days[0].targets, { energy: 2600, protein: 170 });
  assert.equal(targetFor([], '2026-12-02', false), null);
});

test('posiłki białkowe tylko przy znanej masie ciała (0,4 g/kg); bez wagi pole pominięte', () => {
  const db = testDb();
  addEntry(db, e('x', '2026-12-01', 'obiad', 500, 40, 10, 10));
  assert.equal(buildSummary(db, U1, '2026-12-01', '2026-12-01').days[0].proteinMeals, undefined);
  addRow(db, 'targets', { id: 'domyslny', _ts: 1, rodzaj: 'domyslny', kcal: 2000, kalkulator: { waga: 100 } });
  assert.equal(buildSummary(db, U1, '2026-12-01', '2026-12-01').days[0].proteinMeals, 1);   // 40 g ≥ 0,4 × 100
});

test('WARUNEK 4: odpowiedź przechodzi schemat z additionalProperties:false i nie zawiera nazw, źródeł ani identyfikatorów', () => {
  const db = seeded();
  addRow(db, 'settings', { id: 'post', _ts: 1, value: { enabled: true, goalHours: 16, startedAt: '2026-12-02T20:00:00Z', last: { start: '2026-12-01T20:00:00Z', end: '2026-12-02T12:00:00Z' }, notatka: SECRET_NAME } });
  const out = buildSummary(db, U1, '2026-11-01', '2026-12-31');
  assert.deepEqual(validate(schema('summary.v1.schema.json'), out), []);
  const text = JSON.stringify(out);
  for (const s of [SECRET_NAME, SECRET_SRC, SECRET_ID, 'sniadanie', 'obiad', 'kolacja', 'a1', 'name', 'meal', 'src', 'productId', 'notatka']) assert.ok(!text.includes(s), `wyciekło: ${s}`);
  assert.deepEqual(Object.keys(out).sort(), ['days', 'fasting', 'schema']);
  const allowed = new Set(['date', 'energy', 'protein', 'carbohydrate', 'fat', 'complete', 'targets', 'proteinMeals', 'fibre']);
  for (const d of out.days) for (const k of Object.keys(d)) assert.ok(allowed.has(k), k);
});

test('przykład z kontraktu przechodzi schemat; schemat odrzuca każde dodatkowe pole', () => {
  const s = schema('summary.v1.schema.json');
  const ex = example('summary.v1.json');
  assert.deepEqual(validate(s, ex), []);
  assert.notDeepEqual(validate(s, { ...ex, meals: [] }), []);
  assert.notDeepEqual(validate(s, { ...ex, days: [{ ...ex.days[0], name: 'x' }] }), []);
  assert.notDeepEqual(validate(s, { ...ex, days: [{ ...ex.days[0], targets: { energy: 1, fat: 2 } }] }), []);
});

test('zakres dat: zły → null, za długi przycięty do ostatnich 400 dni', () => {
  assert.equal(cleanRange('2026-12-02', '2026-12-01'), null);
  assert.equal(cleanRange('2026-1-01', '2026-12-01'), null);
  assert.equal(cleanRange(null, '2026-12-01'), null);
  const r = cleanRange('2020-01-01', '2026-12-01');
  assert.equal(r.to, '2026-12-01');
  assert.equal((Date.parse(r.to) - Date.parse(r.from)) / 86400000 + 1, MAX_DAYS);
});

test('post: biała lista pól; wyłączony → { enabled: false }; brak ustawienia → pole pominięte', () => {
  assert.equal(fastingFrom(undefined), undefined);
  assert.deepEqual(fastingFrom({ enabled: false, cokolwiek: 1 }), { enabled: false });
  assert.deepEqual(fastingFrom({ enabled: true, goalHours: 16, startedAt: null, x: 1 }), { enabled: true, goalHours: 16, startedAt: null });
  assert.equal(buildSummary(testDb(), U1, '2026-12-01', '2026-12-01').fasting, undefined);
});
