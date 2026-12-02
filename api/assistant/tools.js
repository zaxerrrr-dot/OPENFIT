/* Narzędzia dla Claude. Kolejność i treść stałe (część buforowanego prefiksu – każda zmiana
 * bajtu unieważnia pamięć podręczną). `strict: true` → wejście zawsze zgodne ze schematem.
 * Na claude-opus-5-5 wymuszony tool_choice (`any`/`tool`) daje 400, więc używamy `auto` i
 * kierujemy modelem z promptu; brak wywołania `zaproponuj_wpisy` obsługuje parse-meal.js.
 */
export const UNITS = ['g', 'ml', 'szt', 'porcja', 'kromka', 'plaster', 'lyzka', 'lyzeczka', 'szklanka', 'garsc', 'opakowanie'];
export const MEALS = ['sniadanie', 'drugie_sniadanie', 'obiad', 'podwieczorek', 'kolacja', 'przekaska'];
export const CONFIDENCE = ['wysoka', 'srednia', 'niska'];

const NA100 = {
  type: 'object',
  additionalProperties: false,
  required: ['kcal', 'b', 't', 'w'],
  properties: {
    kcal: { type: 'number', description: 'kcal na 100 g' },
    b: { type: 'number', description: 'białko g/100 g' },
    t: { type: 'number', description: 'tłuszcz g/100 g' },
    w: { type: 'number', description: 'węglowodany g/100 g' }
  }
};

export const SEARCH_TOOL = {
  name: 'szukaj_produktu',
  description:
    'Szuka produktu w bazie produktów aplikacji (po polsku, bez polskich znaków też działa). ' +
    'Zwraca do 8 wyników: ref, nazwa, opcjonalnie marka, wartości na 100 g (kcal, b=białko, t=tłuszcz, w=węglowodany). ' +
    'Używaj krótkich zapytań: rzeczownik + najważniejszy przymiotnik, np. "piers z kurczaka", "chleb zytni", "jajko kurze". ' +
    'Wywołuj osobno dla każdego produktu; kilka wywołań naraz jest w porządku.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['zapytanie'],
    properties: {
      zapytanie: { type: 'string', description: 'Krótka fraza wyszukiwania, maks. 80 znaków.' }
    }
  }
};

export const PROPOSE_TOOL = {
  name: 'zaproponuj_wpisy',
  description:
    'Ostateczna propozycja wpisów do dziennika. Wywołaj DOKŁADNIE RAZ, na końcu, gdy wszystkie produkty są dopasowane ' +
    '(albo wiadomo, że nie ma ich w bazie). Aplikacja sama policzy kcal i makro z bazy – nie licz ich.',
  strict: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['posilek', 'pozycje', 'uwagi'],
    properties: {
      posilek: {
        anyOf: [{ type: 'string', enum: MEALS }, { type: 'null' }],
        description: 'Posiłek, jeśli użytkownik go nazwał ("na obiad" → obiad); inaczej null.'
      },
      pozycje: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['opis', 'ilosc', 'jednostka', 'gramy', 'ref', 'szacunek_na100', 'pewnosc', 'internet'],
          properties: {
            opis: { type: 'string', description: 'Produkt tak, jak napisał użytkownik, np. "kromka chleba".' },
            ilosc: { type: 'number', description: 'Liczba jednostek, np. 2 dla "2 jajka", 100 dla "100 g".' },
            jednostka: { type: 'string', enum: UNITS },
            gramy: { type: 'number', description: 'Łączna masa w gramach (ml traktuj jak g, chyba że to olej/miód).' },
            ref: {
              anyOf: [{ type: 'string' }, { type: 'null' }],
              description: 'ref wybranego wyniku z szukaj_produktu; null, gdy żaden wynik nie pasuje.'
            },
            szacunek_na100: {
              anyOf: [NA100, { type: 'null' }],
              description: 'Tylko gdy ref = null: wartości na 100 g – ze strony z internetu (wtedy wypełnij internet) albo Twój szacunek. Gdy ref podany – null.'
            },
            pewnosc: { type: 'string', enum: CONFIDENCE },
            internet: {
              anyOf: [
                {
                  type: 'object',
                  additionalProperties: false,
                  required: ['url', 'tytul'],
                  properties: {
                    url: { type: 'string', description: 'Adres strony z wyników web_search, z której są wartości na 100 g.' },
                    tytul: { type: 'string', description: 'Tytuł tej strony.' }
                  }
                },
                { type: 'null' }
              ],
              description: 'Tylko gdy wartości w szacunek_na100 pochodzą ze strony znalezionej przez web_search; inaczej null.'
            }
          }
        }
      },
      uwagi: {
        anyOf: [{ type: 'string' }, { type: 'null' }],
        description: 'Krótka uwaga dla użytkownika (np. o założonej gramaturze) albo null.'
      }
    }
  }
};

/* Serwerowe wyszukiwanie w internecie (Anthropic, dynamic filtering). Używane tylko, gdy w bazie
 * nie ma produktu (prompt). Wyszukiwania są płatne (10 USD / 1000) i liczone w limicie dziennym.
 * Tryb „zaufane” – propozycja listy rzetelnych źródeł wartości odżywczych (subdomeny wliczone);
 * tryb „wszystkie” – bez ograniczeń (BLOCKED_DOMAINS: domeny wykluczone, domyślnie brak). */
export const WEB_MAX_USES = 3;
export const TRUSTED_DOMAINS = ['openfoodfacts.org', 'usda.gov', 'anses.fr', 'fatsecret.pl', 'ilewazy.pl'];
export const BLOCKED_DOMAINS = [];

export function webSearchTool(mode = 'wszystkie') {
  return {
    type: 'web_search_20260209',
    name: 'web_search',
    max_uses: WEB_MAX_USES,
    ...(mode === 'zaufane' ? { allowed_domains: TRUSTED_DOMAINS } : (BLOCKED_DOMAINS.length ? { blocked_domains: BLOCKED_DOMAINS } : {})),
    // Tylko kraj (polskie etykiety i sklepy wyżej w wynikach) – nic o użytkowniku.
    user_location: { type: 'approximate', country: 'PL' }
  };
}

export const TOOLS = [SEARCH_TOOL, PROPOSE_TOOL];

/** Zestaw narzędzi zapytania; kolejność stała (prefiks pamięci podręcznej). */
export function toolsFor({ web = false, webDomains = 'wszystkie' } = {}) {
  return web ? [SEARCH_TOOL, PROPOSE_TOOL, webSearchTool(webDomains)] : TOOLS;
}
