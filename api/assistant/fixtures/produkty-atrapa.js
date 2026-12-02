/* Atrapa wyszukiwarki dla testów i trybu atrapy, gdy wyszukiwarka B nie jest podłączona.
 * Produkty i wartości zmyślone/przybliżone (kształt product.schema.json). Rekordy źródła
 * `krajowe` (rola własnego źródła-adaptera) niosą ZNACZNIKI – testy sprawdzają, które pola wychodzą do AI (domyślnie: nazwa, marka, na100) i
 * że przy wyłączonym przełączniku serwera (FIT_AI_ADAPTERS=0) nie wychodzi nic.
 */
export const MARKER = 'ZNACZNIK-ADAPTER-7f3a';

const n = (kcal, bialko, tluszcz, wegle, extra = {}) => ({ kcal, bialko, tluszcz, wegle, ...extra });

export const FAKE_PRODUCTS = [
  { src: 'atrapa-off', id: 'k1', nazwa: 'Pierś z kurczaka, surowa', ean: '5900000000011', na100: n(110, 23, 1.5, 0), porcje: [{ nazwa: 'sztuka', g: 200 }] },
  { src: 'atrapa-off', id: 'k2', nazwa: 'Udko z kurczaka, pieczone', na100: n(215, 26, 12, 0) },
  { src: 'atrapa-usda', id: 'z1', nazwa: 'Ziemniaki gotowane', na100: n(77, 1.9, 0.1, 17, { blonnik: 1.8 }) },
  { src: 'atrapa-usda', id: 'z2', nazwa: 'Ziemniaki surowe', na100: n(77, 2, 0.1, 17.5) },
  { src: 'atrapa-usda', id: 'j1', nazwa: 'Jajko kurze, całe', na100: n(143, 12.6, 9.9, 0.7), porcje: [{ nazwa: 'sztuka', g: 50 }] },
  { src: 'atrapa-off', id: 'c1', nazwa: 'Chleb żytni razowy', marka: 'Piekarnia Testowa', ean: '5900000000028', na100: n(220, 6, 1.5, 42, { blonnik: 7 }), porcje: [{ nazwa: 'kromka', g: 40 }] },
  { src: 'atrapa-off', id: 'c2', nazwa: 'Chleb pszenny', na100: n(265, 8, 3, 50), porcje: [{ nazwa: 'kromka', g: 30 }] },
  { src: 'atrapa-usda', id: 'a1', nazwa: 'Awokado', na100: n(160, 2, 14.7, 8.5) },
  { src: 'atrapa-off', id: 'o1', nazwa: 'Płatki owsiane górskie', na100: n(370, 13, 7, 60) },
  { src: 'atrapa-off', id: 'm1', nazwa: 'Mleko 2%', na100: n(50, 3.4, 2, 4.8) },
  { src: 'atrapa-usda', id: 'b1', nazwa: 'Banan', na100: n(89, 1.1, 0.3, 23), porcje: [{ nazwa: 'sztuka', g: 120 }] },
  { src: 'atrapa-off', id: 'r1', nazwa: 'Ryż biały gotowany', na100: n(130, 2.7, 0.3, 28) },
  { src: 'atrapa-off', id: 'ma1', nazwa: 'Masło extra', na100: n(748, 0.7, 82.5, 0.7), porcje: [{ nazwa: 'łyżeczka', g: 5 }] },
  { src: 'atrapa-off', id: 's1', nazwa: 'Szynka konserwowa', na100: n(105, 18, 3, 1.5), porcje: [{ nazwa: 'plaster', g: 15 }] },
  { src: 'atrapa-off', id: 'se1', nazwa: 'Ser żółty gouda', na100: n(356, 25, 27.4, 2.2), porcje: [{ nazwa: 'plaster', g: 20 }] },
  { src: 'atrapa-usda', id: 'p1', nazwa: 'Pomidor', na100: n(18, 0.9, 0.2, 3.9) },
  { src: 'atrapa-off', id: 'jo1', nazwa: 'Jogurt naturalny', na100: n(61, 4.3, 2.5, 5.5) },
  { src: 'atrapa-off', id: 'ka1', nazwa: 'Kawa czarna', na100: n(2, 0.1, 0, 0) },
  // Własne źródło-adapter (do AI dozwolone; przełącznik serwera) – znaczniki w KAŻDYM polu tekstowym.
  { src: 'krajowe', id: 'fit-' + MARKER, nazwa: 'Pierś z kurczaka ' + MARKER, marka: MARKER, ean: '5900000000999', na100: n(111.11, 23.33, 1.11, 0.01) },
  { src: 'krajowe', id: 'fit2-' + MARKER, nazwa: 'Sernik domowy ' + MARKER, na100: n(296.6, 7.7, 17.7, 27.7), porcje: [{ nazwa: 'porcja', g: 130 }] }
];

export const norm = s =>
  String(s || '')
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9% ]+/g, ' ')
    .trim();

/** Proste wyszukiwanie: każdy token zapytania (≥3 znaki, pierwsze 3 litery – znosi polską odmianę)
 *  musi być początkiem któregoś słowa nazwy. */
export function createFakeSearch(products = FAKE_PRODUCTS) {
  const calls = [];
  const search = async (q, { limit = 20 } = {}) => {
    calls.push(q);
    const toks = norm(q).split(' ').filter(t => t.length >= 3).map(t => t.slice(0, 3));
    if (!toks.length) return [];
    return products.filter(p => {
      const words = norm(p.nazwa).split(' ');
      return toks.every(t => words.some(w => w.startsWith(t)));
    }).slice(0, limit);
  };
  search.calls = calls;
  return search;
}
