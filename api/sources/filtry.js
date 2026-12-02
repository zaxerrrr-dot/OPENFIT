// Filtry jakości rekordu – bliźniak sprawdz() z tools/import/wspolne.py (plan 3.6).
export const KCAL_MAX = 905; // > 900 → odrzut; czysty tłuszcz ma 900–902 kcal

export function kcalZMakro(b, t, w, blonnik = 0, alkohol = 0, poliole = 0) {
  return 4 * (b || 0) + 9 * (t || 0) + 4 * (w || 0) + 2 * (blonnik || 0) + 7 * (alkohol || 0) + 2.4 * (poliole || 0);
}

const zgodne = (kcal, wyl) => Math.abs(kcal - wyl) <= Math.max(15, 0.2 * Math.max(kcal, wyl));

/** null = OK, inaczej kod powodu odrzucenia. Drobne ujemne (≥ −1 g) zeruje w miejscu. */
export function sprawdz(rek, poliole = null) {
  if (!rek.name || !String(rek.name).trim()) return 'brak_nazwy';
  if (rek.kcal == null) return 'brak_kcal';
  for (const p of ['protein', 'fat', 'carbs', 'sugars', 'sat_fat', 'fiber', 'salt']) {
    if (rek[p] != null && rek[p] < 0 && rek[p] >= -1) rek[p] = 0;
  }
  const { kcal, protein: b, fat: t, carbs: w } = rek;
  if (b == null || t == null || w == null) return 'brak_makro';
  if (Math.min(kcal, b, t, w) < 0) return 'makro_ujemne';
  if (kcal > KCAL_MAX) return 'kcal_ponad_900';
  if (b > 100 || t > 100 || w > 100 || b + t + w > 105) return 'makro_ponad_100';
  if ((rek.alcohol || 0) > 0.5 || (poliole || 0) > 0.5) return null;
  if (zgodne(kcal, kcalZMakro(b, t, w))) return null;
  const f = rek.fiber;
  if (f) {
    if (zgodne(kcal, kcalZMakro(b, t, w, f))) return null;
    if (f <= w && zgodne(kcal, kcalZMakro(b, t, w - f, f))) return null;
  }
  return 'energia_niezgodna';
}
