-- Kopia tabel z api/migrations/001_init.sql (agent A) potrzebnych modułowi integracji – tylko do testów,
-- gdy migracje A nie są jeszcze w tej gałęzi. Po scaleniu helpers.js bierze prawdziwe migracje.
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
CREATE TABLE targets  (id TEXT PRIMARY KEY, data TEXT NOT NULL, _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE readings (id TEXT PRIMARY KEY, date TEXT, data TEXT NOT NULL, _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
CREATE INDEX readings_date ON readings (date) WHERE deleted = 0;
CREATE INDEX readings_ts ON readings (_ts);
CREATE TABLE settings (id TEXT PRIMARY KEY, data TEXT NOT NULL, _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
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
