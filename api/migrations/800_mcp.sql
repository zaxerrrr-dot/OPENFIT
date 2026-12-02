-- Agent M: łącznik MCP (Claude / ChatGPT jako konektor, OAuth 2.1). Zakres migracji M: 800–899.
-- Tokeny i liczniki należą do konta (ON DELETE CASCADE – usunięcie konta kończy połączenia i czyści liczniki).
-- W bazie wyłącznie skróty SHA-256 tokenów, nigdy wartości.

-- Klienci z dynamicznej rejestracji (RFC 7591). Wspólni dla serwera (to nie są dane konta), najwyżej 300,
-- nieużywani 90 dni – usuwani. Klienci CIMD (client_id = adres https) nie są tu zapisywani.
CREATE TABLE mcp_clients (
  id        TEXT PRIMARY KEY,
  name      TEXT NOT NULL,
  redirects TEXT NOT NULL,                 -- JSON: lista adresów powrotu
  grants    TEXT NOT NULL,                 -- JSON: authorization_code[, refresh_token]
  created   INTEGER NOT NULL,
  used      INTEGER
);

-- Połączenie = jedna zgoda konta dla jednego asystenta. Token dostępu i token odświeżania rotowane na tym wierszu.
CREATE TABLE mcp_connections (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  client_id     TEXT NOT NULL,
  client_name   TEXT NOT NULL,
  assistant     TEXT NOT NULL,             -- claude | chatgpt | other
  redirect_host TEXT,
  scopes        TEXT NOT NULL,             -- 'fit:read' albo 'fit:read fit:write'
  access_hash   TEXT NOT NULL UNIQUE,
  access_exp    INTEGER NOT NULL,
  refresh_hash  TEXT UNIQUE,
  prev_refresh  TEXT,                      -- poprzedni token odświeżania (minuta łaski po rotacji)
  rotated       INTEGER,
  pw_mark       TEXT,                      -- users.pw_set w chwili zgody: zmiana hasła kończy połączenie
  created       INTEGER NOT NULL,
  last_used     INTEGER,
  expires       INTEGER NOT NULL           -- koniec połączenia (wybór na ekranie zgody)
);
CREATE INDEX mcp_connections_user ON mcp_connections (user_id);

-- Znaczniki produktów (ref) wydane kontu przez łącznik: asystent nie widzi prawdziwych id źródeł, a szczegóły
-- i wpisy działają tylko dla produktów, które to konto naprawdę wyszukało (brak przeglądania bazy po id).
-- Liczba znaczników z dnia = liczba różnych rekordów bazy ujawnionych kontu tego dnia (limit dzienny).
CREATE TABLE mcp_refs (
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  ref        TEXT NOT NULL,
  src        TEXT NOT NULL,
  product_id TEXT NOT NULL,
  day        TEXT NOT NULL,                -- RRRR-MM-DD (Europe/Warsaw)
  created    INTEGER NOT NULL,
  PRIMARY KEY (user_id, ref)
);
CREATE UNIQUE INDEX mcp_refs_user_product ON mcp_refs (user_id, day, src, product_id);
CREATE INDEX mcp_refs_day ON mcp_refs (day);

-- Liczniki dzienne łącznika (per konto; user_id '*' = cały serwer – bez klucza obcego, osobna tabela).
CREATE TABLE mcp_usage (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day     TEXT NOT NULL,
  kind    TEXT NOT NULL,                   -- wywolania | wyszukiwania | wpisy
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, kind)
);
CREATE TABLE mcp_usage_total (
  day   TEXT NOT NULL,
  kind  TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);
