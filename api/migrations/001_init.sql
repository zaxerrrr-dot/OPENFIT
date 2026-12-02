-- OpenFIT – dziennik.sqlite, schemat początkowy (agent A).
-- Konwencja migracji: NNN_opis.sql, wykonywane raz, w kolejności nazw; zapis w schema_migrations.
-- Agenci dodają własne migracje z prefiksem numerów: B 200–299, C 300–399 (raczej nie), D 400–499,
-- E 500–599, F 600–699, P 700–799 – żeby nie kolidowały przy scalaniu.

-- Jedno konto. CHECK(id = 1) sprawia, że drugiego konta nie da się założyć nawet ręcznym INSERT-em.
CREATE TABLE owner (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  name          TEXT NOT NULL DEFAULT 'Właściciel',
  password_hash TEXT,
  created       TEXT NOT NULL,
  updated       TEXT NOT NULL
);

CREATE TABLE passkeys (
  id         TEXT PRIMARY KEY,           -- credential id (base64url)
  public_key TEXT NOT NULL,              -- base64url
  counter    INTEGER NOT NULL DEFAULT 0,
  transports TEXT,                       -- JSON
  nazwa      TEXT,
  created    TEXT NOT NULL,
  last_used  TEXT
);

-- Sesje: tylko skrót SHA-256 tokenu.
CREATE TABLE sessions (
  hash      TEXT PRIMARY KEY,
  kind      TEXT NOT NULL CHECK (kind IN ('web', 'natywny')),
  created   INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  expires   INTEGER NOT NULL
);

-- Stan blokady logowania hasłem (przetrwa restart).
CREATE TABLE auth_state (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  fails        INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0
);
INSERT INTO auth_state (id) VALUES (1);

-- Dziennik (plan 3.4). Kolumny liczbowe = migawka `wartosci` (dla sum dnia); pełny rekord w `data`.
CREATE TABLE entries (
  id         TEXT PRIMARY KEY,
  date       TEXT,
  meal       TEXT,
  src        TEXT,
  product_id TEXT,
  name       TEXT,
  qty        REAL,
  unit       TEXT,
  grams      REAL,
  kcal REAL, bialko REAL, tluszcz REAL, wegle REAL, blonnik REAL, cukry REAL, nasycone REAL, sol REAL,
  data       TEXT NOT NULL,              -- JSON całego rekordu (kontrakt entry.schema.json)
  _ts        INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX entries_date ON entries (date) WHERE deleted = 0;
CREATE INDEX entries_ts ON entries (_ts);

-- Pozostałe kolekcje synchronizowane: rekord w JSON + pola scalania.
CREATE TABLE custom_products (id TEXT PRIMARY KEY, data TEXT NOT NULL, _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, ean TEXT, name_norm TEXT);
CREATE INDEX custom_products_ts ON custom_products (_ts);
CREATE INDEX custom_products_ean ON custom_products (ean) WHERE deleted = 0;
CREATE TABLE recipes  (id TEXT PRIMARY KEY, data TEXT NOT NULL, _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX recipes_ts ON recipes (_ts);
CREATE TABLE targets  (id TEXT PRIMARY KEY, data TEXT NOT NULL, _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE readings (id TEXT PRIMARY KEY, date TEXT, data TEXT NOT NULL, _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX readings_date ON readings (date) WHERE deleted = 0;
CREATE INDEX readings_ts ON readings (_ts);
CREATE TABLE settings (id TEXT PRIMARY KEY, data TEXT NOT NULL, _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);

-- Licznik użyć do rankingu wyszukiwarki (agent B czyta; aktualizowany przy zapisie dziennika).
CREATE TABLE usage (
  src        TEXT NOT NULL,
  product_id TEXT NOT NULL,
  count      INTEGER NOT NULL DEFAULT 0,
  last_used  INTEGER NOT NULL,
  PRIMARY KEY (src, product_id)
);

-- Integracja z Habcore Gym (wypełnia agent E). Tylko skróty, nigdy wartości.
CREATE TABLE integration_tokens (
  id        TEXT PRIMARY KEY,
  hash      TEXT NOT NULL UNIQUE,          -- SHA-256 tokenu on_…
  app       TEXT NOT NULL DEFAULT 'opengym',
  scopes    TEXT NOT NULL DEFAULT '["summary:read"]',
  hint      TEXT NOT NULL,
  created   TEXT NOT NULL,
  last_used TEXT,
  revoked   INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE pair_codes (
  hash    TEXT PRIMARY KEY,                -- SHA-256 kodu
  expires INTEGER NOT NULL,
  used    INTEGER NOT NULL DEFAULT 0
);
