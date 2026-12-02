/* Minimalne narzędzia HTTP modułu asystenta (te same zasady co api/lib/http.js agenta A:
 * nagłówki bezpieczeństwa, no-store, brak treści żądań w logach). Własna kopia, żeby moduł nie
 * zależał od plików fundamentu przy pracy równoległej; po scaleniu można przełączyć na lib/http.js. */
import { localize } from '../lib/i18n.js';

export class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(code);
    this.status = status;
    this.code = code;
    this.msg = message;
    this.extra = extra;
  }
}

const HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store'
};

export function send(res, status, body, headers = {}) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...HEADERS, ...headers });
  res.end(JSON.stringify(localize(res, body)));   // `message` w języku żądania
}

export async function readJson(req, limit) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > limit) throw new HttpError(413, 'za-duze', 'Za duże żądanie.');
    chunks.push(c);
  }
  if (!n) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new HttpError(400, 'zly-json', 'Niepoprawny JSON.');
  }
}
