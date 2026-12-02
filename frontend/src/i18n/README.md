# i18n – zasady dla kodu frontu

- `import { t, tn, rich, getLang } from '../i18n/index.js'` (biblioteki bez Reacta: `'../i18n/core.js'` – tylko `t`, `tn`, `getLang`, `locale`).
- Słowniki: `src/i18n/pl/<przestrzeń>.js` i `src/i18n/en/<przestrzeń>.js` – `export default { 'klucz': 'tekst' }`.
  Pełny klucz w kodzie: `t('<przestrzeń>.<klucz>')`. Parametry: `{nazwa}` → `t(k, { nazwa })`.
- Liczba mnoga: wpis-obiekt `{ one, few, many }` (pl) / `{ one, other }` (en); `tn(k, n)` albo `count(n, k)` z `lib/format.js`
  (→ „3 produkty” / “3 foods”).
- Znaczniki w tekście: `rich('ns.k', params, { a: (treść, i) => <a key={i} href="…">{treść}</a> })`; `<b>`, `<i>` działają bez funkcji.
- Stałe na poziomie modułu z tekstem (listy opcji) – przez getter (`get name() { return t('…') }`) albo funkcję, bo język
  zmienia się w trakcie działania; `App` po zmianie języka montuje drzewo od nowa (`key={lang}`).
- Liczby: `num()`, `numPlain()` z `lib/format.js`; daty: `longDate`, `relLabel`, `relLower`, `dateTime`, `dateShort`,
  `timeShort` z `lib/dates.js` – nigdy `toLocaleString('pl-PL')` ani `.replace('.', ',')` wprost.
- Nazwy produktów, marek i porcji z baz zostają jak w bazie. Kody (`sniadanie`, `schudnac`, id tras) – bez zmian.
- Test `src/i18n/i18n.test.js`: każdy klucz pl ma en i odwrotnie, te same parametry; w źródłach nie ma kluczy spoza słownika.
