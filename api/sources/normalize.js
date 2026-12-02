// Normalizacja nazw i zapytań (plan 3.6): małe litery, bez ogonków, ł→l RĘCZNIE (unicode61 tego nie robi),
// reszta znaków → spacja. Ta sama funkcja dla danych (kolumna name_norm) i zapytań.
export function normalizeName(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD').replace(/\p{M}+/gu, '')
    .replace(/ß/g, 'ss').replace(/[æ]/g, 'ae').replace(/[ø]/g, 'o').replace(/[đ]/g, 'd')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Zapytanie FTS5: każde słowo jako prefiks, wszystkie wymagane. null = nic do szukania. */
export function ftsQuery(q) {
  const toks = normalizeName(q).split(' ').filter(Boolean).slice(0, 8);
  if (!toks.length) return null;
  return toks.map(t => `"${t.replace(/"/g, '')}"*`).join(' ');
}

/** Kod kreskowy: same cyfry; UPC-A (12) → EAN-13 z wiodącym zerem. null gdy nie wygląda na kod. */
export function normalizeEan(code) {
  const d = String(code ?? '').replace(/\D/g, '');
  if (d.length === 12) return '0' + d;
  if (d.length === 8 || d.length === 13 || d.length === 14) return d;
  return null;
}
