// Adapter atrapy „obcego” pliku (wzór dla własnego adaptera). Dane w atrapie są zmyślone i
// mają w nazwach znacznik (scripts/atrapy.mjs, MARKER) (do testów wycieku z planu 10.6). Obca struktura celowo inna niż wspólna:
//   zywnosc(ident, nazwa_prod, producent, kod, energia_kj, bialka, tluszcze, weglowodany, blonnik_g, porcja_g, porcja_nazwa)
export const name = 'atrapa';

export function* rows(db) {
  yield* db.prepare('SELECT * FROM zywnosc').iterate();
}

const r1 = v => (v == null ? null : Math.round(v * 10) / 10);

export function map(r) {
  if (!r.nazwa_prod || r.energia_kj == null) return null;
  return {
    id: String(r.ident),
    nazwa: r.nazwa_prod,
    marka: r.producent || null,
    ean: r.kod || null,
    jednostka: 'g',
    na100: { kcal: r1(r.energia_kj / 4.184), bialko: r.bialka, tluszcz: r.tluszcze, wegle: r.weglowodany, blonnik: r.blonnik_g ?? null, cukry: null, nasycone: null, sol: null },
    porcje: r.porcja_g ? [{ nazwa: r.porcja_nazwa || 'porcja', g: r.porcja_g }] : []
  };
}
