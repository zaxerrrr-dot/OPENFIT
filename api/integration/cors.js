// CORS tylko na trasach /api/v1/integration/* (redeem, summary). Łączą się instancje openGym/Habcore Gym na
// DOWOLNYCH domenach (każdy ma własny serwer i wpisuje adres OpenFIT ręcznie), więc domyślnie odpowiadamy
// echem originu – ale BEZ Access-Control-Allow-Credentials: ciasteczka sesji nie działają na tych trasach,
// jedyną autoryzacją jest token integracji `on_…` (Bearer) albo jednorazowy kod. Reszta API nie ma CORS wcale.
// Aplikacje natywne (Capacitor) pytają z kodu natywnego, bez CORS.
// INTEGRATION_ORIGINS: pusta albo `*` = dowolny origin (domyślnie); lista pełnych originów = tylko one.
export const ANY = '*';
export const DEFAULT_ORIGINS = [ANY];

/** Lista z INTEGRATION_ORIGINS (po przecinku). `*` (albo pusto) = dowolny origin; inaczej tylko pełne originy https (http wyłącznie dla localhost – testy). */
export function allowedOrigins(env) {
  const parts = String(env || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!parts.length || parts.includes(ANY)) return DEFAULT_ORIGINS;
  const list = parts.filter(o => {
    try { const u = new URL(o); return u.origin === o && (u.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(u.hostname)); } catch { return false; }
  });
  return list.length ? list : DEFAULT_ORIGINS;
}

// Origin, jaki przysyła przeglądarka: schemat://host[:port] (np. https://gym.example.com, capacitor://localhost)
// albo „null”. Nic innego nie odsyłamy echem (żadnych ścieżek ani znaków sterujących w nagłówku).
const ORIGIN_RE = /^(null|[a-z][a-z0-9+.-]*:\/\/[a-z0-9.-]+(:\d{1,5})?|[a-z][a-z0-9+.-]*:\/\/\[[0-9a-f:.]+\](:\d{1,5})?)$/i;

export function corsHeaders(origin, origins) {
  const h = { Vary: 'Origin' };
  const o = typeof origin === 'string' ? origin : '';
  const ok = o && o.length <= 255 && ORIGIN_RE.test(o) && (origins.includes(ANY) || origins.includes(o));
  if (ok) {
    h['Access-Control-Allow-Origin'] = o;
    h['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Max-Age'] = '600';
  }
  return h;
}
