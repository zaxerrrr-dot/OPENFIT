// Język odpowiedzi API: pl albo en; bez wskazania języka (brak/inny Accept-Language) – en (FALLBACK_LANG). Teksty w kodzie są po polsku; tu jest ich tłumaczenie na angielski
// (lib/i18n-en.js: słownik „polski tekst → angielski” + wzorce dla tekstów z liczbami), nakładane w JEDNYM miejscu –
// przy wysyłce odpowiedzi (send w lib/http.js i assistant/http.js tłumaczy pole `message`).
// Język żądania: nagłówek Accept-Language (front wysyła w nim język interfejsu). Język konta: rekord „jezyk”
// kolekcji settings (kontrakt 2.4.0) – używany tam, gdzie nie ma żądania użytkownika z interfejsu (e-mail resetu).
import { EN, EN_PATTERNS } from './i18n-en.js';
import { APP_NAME } from './app.js';

export const LANGS = ['pl', 'en'];
export const DEFAULT_LANG = 'pl';      // język tekstów w kodzie (źródło tłumaczeń)
export const FALLBACK_LANG = 'en';     // język, gdy klient nie wskazał polskiego ani angielskiego
export const isLang = l => LANGS.includes(l);

/** Pierwszy obsługiwany język z Accept-Language (wg kolejności w nagłówku); brak / inny → null. */
export function headerLang(header) {
  for (const part of String(header || '').slice(0, 200).split(',')) {
    const tag = part.split(';')[0].trim().toLowerCase().split('-')[0];
    if (isLang(tag)) return tag;
  }
  return null;
}
export const reqLang = req => headerLang(req && req.headers && req.headers['accept-language']) || FALLBACK_LANG;

/** Język zapisany w koncie (settings: id „jezyk”) albo null. */
export function userLang(db, userId) {
  if (!db || !userId) return null;
  try {
    const row = db.prepare("SELECT data FROM settings WHERE user_id = ? AND id = 'jezyk' AND deleted = 0").get(userId);
    const v = row && JSON.parse(row.data).value;
    return isLang(v) ? v : null;
  } catch { return null; }
}

const app = s => s.replaceAll('{app}', APP_NAME);
/** Tłumaczenie polskiego tekstu z kodu na język `lang`; nieznany tekst zostaje bez zmian. */
export function tr(lang, text) {
  if (lang !== 'en' || typeof text !== 'string' || !text) return text;
  const hit = EN[text];
  if (hit) return app(hit);
  for (const [re, fn] of EN_PATTERNS) { const m = re.exec(text); if (m) return app(fn(m, t => tr('en', t))); }
  return text;
}
/** Odpowiedź JSON z polem `message` → to samo w języku odpowiedzi (res.fitLang ustawia server.js). */
export function localize(res, body) {
  const lang = res && res.fitLang;
  if (lang !== 'en' || !body || typeof body !== 'object' || Array.isArray(body) || typeof body.message !== 'string') return body;
  return { ...body, message: tr(lang, body.message) };
}
