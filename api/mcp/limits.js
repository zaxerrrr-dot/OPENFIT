/* Limity łącznika MCP (agent M).
 *
 * Cel: konektor ma służyć jednemu użytkownikowi do prowadzenia WŁASNEGO dziennika, a nie do wyciągnięcia bazy
 * produktów (licencje baz i własnych źródeł mogą nie pozwalać na masowe kopiowanie). Dlatego:
 *   - wyszukiwanie zwraca najwyżej WYNIKI_MAX pozycji, bez stronicowania i bez „dalszych wyników”;
 *   - produkt jest widoczny dla asystenta tylko jako znacznik `ref` (bez id źródła); szczegóły i wpisy działają
 *     wyłącznie dla znaczników wydanych temu kontu w ostatnich 48 h – nie da się przeglądać bazy po id;
 *   - dzienny limit RÓŻNYCH rekordów wspólnych baz ujawnionych kontu (REKORDY_DZIEN) i wyszukiwań (WYSZUKIWANIA_DZIEN),
 *     okno minutowe (WYSZUKIWANIA_MIN), łączne limity serwera na dobę (wszystkie konta razem);
 *   - limity wywołań i wpisów, żeby pomyłka asystenta (pętla) nie zalała dziennika.
 * Wartości domyślne poniżej; nadpisanie: zmienne MCP_* w /var/lib/openfit/.env (tylko obniżanie ma sens).
 * Doba liczona w strefie Europe/Warsaw. Liczniki w SQLite (przetrwają restart), okna minutowe w pamięci. */
import { APP_NAME } from '../lib/app.js';


export const DEFAULT_LIMITS = Object.freeze({
  WYNIKI_DOMYSLNIE: 5,          // wyników wyszukiwania, gdy asystent nie poda limitu
  WYNIKI_MAX: 8,                // najwięcej wyników jednego wyszukiwania
  PORCJE_MAX: 5,                // porcji na wynik wyszukiwania (szczegóły: do 20)
  WYSZUKIWANIA_MIN: 20,         // wyszukiwań (nazwa albo kod) na minutę na konto
  WYSZUKIWANIA_DZIEN: 200,      // wyszukiwań na dobę na konto
  REKORDY_DZIEN: 400,           // różnych rekordów wspólnych baz (bez własnych produktów i przepisów) na dobę na konto
  WYWOLANIA_MIN: 60,            // wywołań narzędzi na minutę na konto
  WYWOLANIA_DZIEN: 1000,        // wywołań narzędzi na dobę na konto
  POZYCJE_MAX: 25,              // pozycji w jednym dodaj_wpisy
  WPISY_DZIEN: 300,             // wpisów dodanych/zmienionych/usuniętych przez łącznik na dobę na konto
  WLASNE_DZIEN: 30,             // własnych produktów dodanych przez łącznik na dobę na konto
  SERWER_WYSZUKIWANIA_DZIEN: 10000, // wszystkie konta razem
  SERWER_REKORDY_DZIEN: 20000,      // różne pary (konto, rekord) wszystkich kont razem
  OAUTH_ANON_MIN: 30,           // rejestracji klienta i startów logowania na minutę z jednego adresu
  ZLE_TOKENY_MIN: 60            // odrzuconych żądań /mcp na minutę z jednego adresu, potem 429 (Claude/ChatGPT: wspólne adresy wielu kont)
});

export function limitsFromEnv(env = process.env) {
  const out = { ...DEFAULT_LIMITS };
  for (const k of Object.keys(out)) {
    const v = Number(env['MCP_' + k]);
    if (Number.isInteger(v) && v > 0) out[k] = v;
  }
  if (out.WYNIKI_DOMYSLNIE > out.WYNIKI_MAX) out.WYNIKI_DOMYSLNIE = out.WYNIKI_MAX;
  return out;
}

const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Data RRRR-MM-DD w strefie Europe/Warsaw. */
export const warsawDay = t => fmt.format(new Date(t));

/** Okno stałe: take(key) → sekundy czekania (0 = w limicie). */
export function windowCounter(max, ms, now = Date.now) {
  const m = new Map();
  return {
    take(key) {
      let e = m.get(key);
      if (!e || now() - e.start >= ms) { e = { start: now(), n: 0 }; if (m.size > 10000) m.clear(); }
      e.n++;
      m.set(key, e);
      return e.n > max ? Math.max(1, Math.ceil((e.start + ms - now()) / 1000)) : 0;
    },
    peek: key => { const e = m.get(key); return e && now() - e.start < ms ? e.n : 0; }
  };
}

export class LimitError extends Error {
  constructor(message, retryAfter) { super(message); this.retryAfter = retryAfter; }
}

export function createLimits(db, { limits = DEFAULT_LIMITS, now = Date.now } = {}) {
  const L = limits;
  const q = {
    get: db.prepare('SELECT count FROM mcp_usage WHERE user_id = ? AND day = ? AND kind = ?'),
    add: db.prepare(`INSERT INTO mcp_usage (user_id, day, kind, count) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, day, kind) DO UPDATE SET count = count + excluded.count`),
    totGet: db.prepare('SELECT count FROM mcp_usage_total WHERE day = ? AND kind = ?'),
    totAdd: db.prepare(`INSERT INTO mcp_usage_total (day, kind, count) VALUES (?, ?, ?)
      ON CONFLICT(day, kind) DO UPDATE SET count = count + excluded.count`),
    old: db.prepare('DELETE FROM mcp_usage WHERE day < ?'),
    oldTot: db.prepare('DELETE FROM mcp_usage_total WHERE day < ?'),
    refsToday: db.prepare("SELECT COUNT(*) n FROM mcp_refs WHERE user_id = ? AND day = ? AND src NOT IN ('wlasne', 'przepis')"),
    refsTodayAll: db.prepare("SELECT COUNT(*) n FROM mcp_refs WHERE day = ? AND src NOT IN ('wlasne', 'przepis')")
  };
  const callsMin = windowCounter(L.WYWOLANIA_MIN, 60e3, now);
  const searchMin = windowCounter(L.WYSZUKIWANIA_MIN, 60e3, now);
  let sweptDay = '';
  const day = () => {
    const d = warsawDay(now());
    if (d !== sweptDay) { sweptDay = d; const old = warsawDay(now() - 8 * 86400e3); q.old.run(old); q.oldTot.run(old); }
    return d;
  };
  const used = (uid, kind) => q.get.get(uid, day(), kind)?.count || 0;
  const usedAll = kind => q.totGet.get(day(), kind)?.count || 0;
  const secondsToMidnight = () => {
    // Do północy w Warszawie – przybliżenie z dokładnością do godziny wystarcza (Retry-After/komunikat).
    const t = now(); let s = 0;
    for (let h = 1; h <= 25; h++) { if (warsawDay(t + h * 3600e3) !== warsawDay(t)) { s = h * 3600; break; } }
    return s || 3600;
  };

  return {
    limits: L,
    day,
    /** Każde wywołanie narzędzia. */
    call(uid) {
      const w = callsMin.take(uid);
      if (w) throw new LimitError(`Za dużo wywołań na minutę (limit ${L.WYWOLANIA_MIN}). Odczekaj ${w} s.`, w);
      if (used(uid, 'wywolania') >= L.WYWOLANIA_DZIEN) throw new LimitError(`Dzisiejszy limit wywołań łącznika (${L.WYWOLANIA_DZIEN}) został wykorzystany. Spróbuj jutro albo użyj aplikacji ${APP_NAME}.`, secondsToMidnight());
      q.add.run(uid, day(), 'wywolania', 1);
    },
    /** Wyszukiwanie (nazwa albo kod kreskowy). */
    search(uid) {
      const w = searchMin.take(uid);
      if (w) throw new LimitError(`Za dużo wyszukiwań na minutę (limit ${L.WYSZUKIWANIA_MIN}). Odczekaj ${w} s.`, w);
      if (used(uid, 'wyszukiwania') >= L.WYSZUKIWANIA_DZIEN) throw new LimitError(`Dzisiejszy limit wyszukiwań przez łącznik (${L.WYSZUKIWANIA_DZIEN}) został wykorzystany. Produkty możesz dalej wyszukiwać w aplikacji ${APP_NAME}.`, secondsToMidnight());
      if (usedAll('wyszukiwania') >= L.SERWER_WYSZUKIWANIA_DZIEN) throw new LimitError('Łącznik osiągnął dzisiejszy limit wyszukiwań całego serwera. Spróbuj jutro albo użyj aplikacji ' + APP_NAME + '.', secondsToMidnight());
      q.add.run(uid, day(), 'wyszukiwania', 1);
      q.totAdd.run(day(), 'wyszukiwania', 1);
    },
    /** Ile jeszcze różnych rekordów wspólnych baz wolno dziś ujawnić temu kontu (i serwerowi). */
    recordsLeft(uid) {
      const d = day();
      return Math.max(0, Math.min(L.REKORDY_DZIEN - q.refsToday.get(uid, d).n, L.SERWER_REKORDY_DZIEN - q.refsTodayAll.get(d).n));
    },
    entries(uid, n) {
      if (used(uid, 'wpisy') + n > L.WPISY_DZIEN) throw new LimitError(`Dzisiejszy limit zmian w dzienniku przez łącznik (${L.WPISY_DZIEN}) zostałby przekroczony. Resztę dodaj w aplikacji ${APP_NAME}.`, secondsToMidnight());
    },
    entriesDone(uid, n) { if (n > 0) q.add.run(uid, day(), 'wpisy', n); },
    custom(uid) {
      if (used(uid, 'wlasne') >= L.WLASNE_DZIEN) throw new LimitError(`Dzisiejszy limit nowych własnych produktów przez łącznik (${L.WLASNE_DZIEN}) został wykorzystany.`, secondsToMidnight());
      q.add.run(uid, day(), 'wlasne', 1);
    },
    /** Do ekranu „Połącz z Claude / ChatGPT”: zużycie dziś. */
    usage(uid) {
      const d = day();
      return {
        dzien: d,
        wywolania: { uzyto: used(uid, 'wywolania'), limit: L.WYWOLANIA_DZIEN },
        wyszukiwania: { uzyto: used(uid, 'wyszukiwania'), limit: L.WYSZUKIWANIA_DZIEN },
        rekordy: { uzyto: q.refsToday.get(uid, d).n, limit: L.REKORDY_DZIEN },
        wpisy: { uzyto: used(uid, 'wpisy'), limit: L.WPISY_DZIEN },
        wynikiNaWyszukiwanie: L.WYNIKI_MAX
      };
    }
  };
}
