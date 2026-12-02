// Drobne narzędzia HTTP. Zasada logów: nigdy treść zapytań, nazwy produktów ani ciała żądań.
import { localize } from './i18n.js';

export class HttpError extends Error {
  constructor(status, code, message, extra) { super(code); this.status = status; this.code = code; this.msg = message; this.extra = extra; }
}

export const SECURITY_HEADERS = {
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store'
};

export function send(res, status, body, headers = {}) {
  if (res.headersSent) return;
  const h = { ...SECURITY_HEADERS, ...headers };
  if (body === undefined || body === null || status === 204 || status === 401) {
    // 401 zawsze bez treści (plan 3.2).
    res.writeHead(status, h); res.end(); return;
  }
  if (typeof body === 'string') { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...h }); res.end(body); return; }
  const s = JSON.stringify(localize(res, body));   // pole `message` w języku żądania (lib/i18n.js)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...h });
  res.end(s);
}

export async function readJson(req, limit = 2 * 1024 * 1024) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw new HttpError(413, 'za-duze', 'Za duże żądanie.'); chunks.push(c); }
  if (!n) return {};
  try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!v || typeof v !== 'object' || Array.isArray(v)) throw 0; return v; }
  catch { throw new HttpError(400, 'zly-json', 'Niepoprawny JSON.'); }
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('='); if (i < 0) continue;
    const k = part.slice(0, i).trim(); if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
