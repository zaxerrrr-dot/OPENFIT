/* Asystent AI – logika po stronie frontu (bez UI). Ekran czatu i kartę propozycji robi agent C.
 *
 *   getAssistantConfig()          → konfiguracja + stan (status: gotowy | nieskonfigurowany | wylaczony | limit)
 *   saveAssistantConfig(patch)    → j.w. po zmianie
 *   parseMeal(text, {meal})       → { ok: true, proposal } | { ok: false, state, message, ... }
 *   proposalToEntries(items, …)   → wpisy dziennika (entry.schema.json) do zapisania przez store/`PUT /api/diary`
 *   internetItemToCustomProduct(item) → „zapisz jako mój produkt” dla pozycji z internetu (custom-product.schema.json)
 *   getOutbound()                 → ekran „co wychodzi”: ostatnie zapytanie do Claude
 *
 * Stany dla UI (pole `state` przy ok:false).
 */

const J = { 'Content-Type': 'application/json' };

async function call(fetchFn, method, path, body) {
  let res;
  try {
    res = await fetchFn(path, { method, headers: J, credentials: 'same-origin', body: body ? JSON.stringify(body) : undefined });
  } catch {
    return { status: 0, body: null };
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, body: data };
}

/** Kod błędu z API → stan ekranu. */
export function stateOf(status, body) {
  const e = body && body.error;
  if (status === 0) return 'offline';
  if (status === 401) return 'wylogowany';
  if (e === 'nieskonfigurowany' || e === 'klucz') return 'nieskonfigurowany';
  if (e === 'wylaczony') return 'wylaczony';
  if (e === 'limit-zapytan' || e === 'limit-kwoty') return 'limit';
  if (e === 'zajety') return 'zajety';
  if (e === 'odmowa') return 'odmowa';
  if (status === 400) return 'zle-dane';
  if (status === 503) return 'niedostepny';
  return 'blad';
}

export async function getAssistantConfig(fetchFn = fetch) {
  const r = await call(fetchFn, 'GET', '/api/assistant/config');
  return r.status === 200 ? { ok: true, config: r.body } : { ok: false, state: stateOf(r.status, r.body) };
}

export async function saveAssistantConfig(patch, fetchFn = fetch) {
  const r = await call(fetchFn, 'PUT', '/api/assistant/config', patch);
  return r.status === 200 ? { ok: true, config: r.body } : { ok: false, state: stateOf(r.status, r.body), message: r.body && r.body.message };
}

export async function parseMeal(text, { meal } = {}, fetchFn = fetch) {
  const r = await call(fetchFn, 'POST', '/api/assistant/parse-meal', meal ? { text, meal } : { text });
  if (r.status === 200) return { ok: true, proposal: r.body };
  return {
    ok: false,
    state: stateOf(r.status, r.body),
    error: r.body && r.body.error,
    message: (r.body && r.body.message) || 'Brak połączenia z serwerem.',
    kategoria: (r.body && r.body.kategoria) || null,
    retryAfter: (r.body && r.body.retryAfter) || null
  };
}

export async function getOutbound(fetchFn = fetch) {
  const r = await call(fetchFn, 'GET', '/api/assistant/outbound');
  return r.status === 200 ? r.body : { czas: null, elementy: [] };
}

const r1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : v);

/** Przeliczenie pozycji po zmianie gramatury albo wyboru innego kandydata (bez pytania serwera). */
export function recalcItem(item, { grams, product } = {}) {
  const p = product === undefined ? item.dopasowanie : product;
  const na100 = p ? p.na100 : item.na100;
  const g = Number.isFinite(grams) && grams > 0 ? grams : item.grams;
  const wartosci = {};
  for (const [k, v] of Object.entries(na100 || {})) wartosci[k] = Number.isFinite(v) ? (k === 'kcal' ? Math.round((v * g) / 100) : r1((v * g) / 100)) : null;
  const zrodlo = p ? (product === undefined ? item.zrodlo : 'wybor') : item.internet ? 'internet' : 'szacunek';
  return { ...item, grams: g, dopasowanie: p || null, na100, wartosci, szacunek: !p && !item.internet, zrodlo };
}

const newId = () => 'e-' + (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '').slice(0, 20) : Math.random().toString(36).slice(2, 14));

/** Zatwierdzone pozycje → wpisy dziennika (entry.schema.json). Szacunek AI: src 'ai'; z internetu: src
 *  'internet' + adres strony w `note` (do czasu osobnego pola w kontrakcie – prośba F do A). */
export function proposalToEntries(items, { date, meal, now = Date.now() } = {}) {
  return items.map((it, i) => {
    const p = it.dopasowanie;
    const unit = it.jednostka;
    const entry = {
      id: newId(),
      _ts: now + i,
      date,
      meal,
      src: p ? p.src : it.internet ? 'internet' : 'ai',
      productId: p ? p.id : null,
      name: p ? p.nazwa : it.nazwa,
      qty: unit === 'g' || unit === 'ml' ? it.grams : it.ilosc,
      unit,
      portion: it.portion || null,
      grams: it.grams,
      na100: it.na100,
      wartosci: it.wartosci,
      szacunek: Boolean(it.szacunek)
    };
    if (!p && it.internet) entry.note = ('Źródło: ' + it.internet.url).slice(0, 500);
    return entry;
  });
}

/** „Zapisz jako mój produkt” – pozycja z internetu → własny produkt (custom-product.schema.json).
 *  Wartości na 100 g ze strony; adres źródła trafi do pola produktu, gdy kontrakt je doda. */
export function internetItemToCustomProduct(item, { now = Date.now() } = {}) {
  const na100 = {};
  for (const [k, v] of Object.entries(item.na100 || {})) na100[k] = Number.isFinite(v) ? v : null;
  return {
    id: 'w-' + newId().slice(2),
    _ts: now,
    nazwa: String(item.nazwa || '').slice(0, 200) || 'Produkt z internetu',
    marka: null,
    jednostka: item.jednostka === 'ml' ? 'ml' : 'g',
    na100,
    porcje: item.jednostka === 'g' || item.jednostka === 'ml' ? [] : [{ nazwa: (item.portion || 'porcja').slice(0, 60), g: Math.round((item.grams / (item.ilosc || 1)) * 10) / 10 }]
  };
}
