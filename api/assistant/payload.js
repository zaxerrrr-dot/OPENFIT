/* Co opuszcza serwer – lista dozwolonych pól.
 *
 * Do Claude idą dokładnie dwie rzeczy (oprócz stałego promptu i opisu narzędzi):
 *   1. tekst, który właściciel wpisał w okno asystenta (przycięty do MAX_TEXT),
 *   2. wyniki wyszukiwania, o które model sam poprosił narzędziem `szukaj_produktu`:
 *      dla każdego produktu tylko { ref, nazwa, marka, na100: { kcal, b, t, w } }.
 * `ref` to krótki znacznik ("p1", "p2"…) ważny w jednym zapytaniu; prawdziwe `src`/`id` zostają na
 * serwerze w mapie `refs`. Nic więcej nie jest kopiowane: rekord nie jest rozpakowywany ani
 * przekazywany w całości, więc pole dopisane kiedyś do rekordu źródła nie wyjdzie przypadkiem.
 *
 * Nie idą: dziennik, cele, waga, data, posiłki z innych dni, EAN, porcje, popularność, nazwa
 * źródła, dane konta (ani jego id). Rekordy własnych źródeł (adapterów) idą tymi samymi polami;
 * przy wyłączonym przełączniku serwera są usuwane z wyników PRZED zbudowaniem ładunku.
 *
 * Wyszukiwanie w internecie (narzędzie serwerowe `web_search`) wykonuje Anthropic: zapytania pisze
 * model na podstawie tekstu użytkownika; od nas nie wychodzi przy tym nic więcej.
 */
export const MAX_TEXT = 1000;
export const MAX_RESULTS = 8;
export const MAX_QUERY = 80;
const NAME_MAX = 90;
const BRAND_MAX = 40;

/** Źródła objęte przełącznikiem serwera `adaptersToAI`: umowne `krajowe`; moduł dokłada każde źródło rodzaju
 *  „adapter” z rejestru (obcy plik), przekazując `config.restrictedSources`.
 *  DOMYŚLNIE WŁĄCZONE. Wyłączenie: FIT_AI_ADAPTERS=0 w .env serwera
 *  (`config.adaptersToAI === false`) – wtedy rekordy tych źródeł są usuwane z wyników przed ładunkiem.
 *  Pola są te same co dla darmowych baz (nazwa, marka, kcal/B/T/W na 100 g) – bez EAN, id, porcji. */
export const AI_RESTRICTED_SOURCES = new Set(['krajowe']);

export function sourceAllowed(src, config) {
  if (!config || config.adaptersToAI !== false) return true;
  const restricted = config.restrictedSources || AI_RESTRICTED_SOURCES;
  return !restricted.has(src);
}

export function cleanUserText(t) {
  if (typeof t !== 'string') return '';
  // Bez znaków sterujących; spacje zwinięte.
  return t.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, MAX_TEXT);
}

export function cleanQuery(q) {
  return typeof q === 'string' ? q.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY) : '';
}

const r1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

/** Jeden rekord wyszukiwarki → to, co widzi model. Kopiowanie pole po polu. */
export function productForModel(ref, rec) {
  // Kontrakt: na100 = { kcal, bialko, tluszcz, wegle, … }; model dostaje krótkie klucze b/t/w
  // (mniej tokenów) i TYLKO te cztery wartości.
  const n = (rec && rec.na100) || {};
  const out = {
    ref,
    nazwa: str(rec.nazwa, NAME_MAX),
    na100: { kcal: r1(n.kcal), b: r1(n.bialko), t: r1(n.tluszcz), w: r1(n.wegle) }
  };
  const marka = str(rec.marka, BRAND_MAX);
  if (marka) out.marka = marka;
  return out;
}

/**
 * Wyniki wyszukiwania → (a) treść tool_result dla modelu, (b) wpisy do mapy refs.
 * `refs` jest mapą per zapytanie: ref → pełny rekord (zostaje na serwerze).
 */
export function searchResultForModel(records, refs, config) {
  const allowed = (records || []).filter(r => r && sourceAllowed(r.src, config) && r.na100 && Number.isFinite(r.na100.kcal));
  const items = allowed.slice(0, MAX_RESULTS).map(rec => {
    const ref = 'p' + (refs.size + 1);
    refs.set(ref, rec);
    return productForModel(ref, rec);
  });
  return { wyniki: items };
}
