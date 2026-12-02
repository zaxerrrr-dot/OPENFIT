-- OpenFIT 2.0 – wiele kont: rejestracja na stronie jak w Habcore Gym.
-- Każdy rekord danych należy do jednego konta (user_id); klucz główny kolekcji = (user_id, id).
-- Pierwsze konto = właściciel + administrator (owner = 1, najwyżej jedno – indeks częściowy).

CREATE TABLE users (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  name_key     TEXT NOT NULL UNIQUE,         -- NFKC, trim, małe litery (nameKey z Gym)
  email        TEXT UNIQUE,                  -- opcjonalny drugi login + adres do resetu hasła (gdy jest SMTP)
  password_hash TEXT,
  pw_set       TEXT,
  admin        INTEGER NOT NULL DEFAULT 0,
  owner        INTEGER NOT NULL DEFAULT 0,
  disabled     INTEGER NOT NULL DEFAULT 0,
  fails        INTEGER NOT NULL DEFAULT 0,   -- złe hasła z rzędu (blokada konta)
  locked_until INTEGER NOT NULL DEFAULT 0,
  reset_hash   TEXT,                         -- kod resetu hasła (od admina albo mailem) – tylko skrót
  reset_exp    INTEGER,
  reset_by     TEXT,                         -- 'admin:<id>' | 'mail'
  legal        TEXT,                         -- JSON akceptacji dokumentów (gdy LEGAL=on)
  created      TEXT NOT NULL,
  updated      TEXT NOT NULL
);
CREATE UNIQUE INDEX users_one_owner ON users (owner) WHERE owner = 1;

-- Dotychczasowe jedyne konto → właściciel.
INSERT INTO users (id, name, name_key, password_hash, pw_set, admin, owner, created, updated)
  SELECT 'wlasciciel', 'wlasciciel', 'wlasciciel', password_hash, updated, 1, 1, created, updated FROM owner;
DROP TABLE owner;
DROP TABLE auth_state;

CREATE TABLE invites (
  code       TEXT PRIMARY KEY,
  note       TEXT,
  created_by TEXT,
  created    TEXT NOT NULL,
  used_by    TEXT,
  used_at    TEXT
);

-- Sesje i passkeye należą do konta. Stare sesje (bez konta) nie przechodzą.
DROP TABLE sessions;
CREATE TABLE sessions (
  hash      TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind      TEXT NOT NULL CHECK (kind IN ('web', 'natywny')),
  created   INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  expires   INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

ALTER TABLE passkeys RENAME TO passkeys_old;
CREATE TABLE passkeys (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,
  counter    INTEGER NOT NULL DEFAULT 0,
  transports TEXT,
  nazwa      TEXT,
  created    TEXT NOT NULL,
  last_used  TEXT
);
INSERT INTO passkeys SELECT p.id, u.id, p.public_key, p.counter, p.transports, p.nazwa, p.created, p.last_used
  FROM passkeys_old p JOIN users u ON u.owner = 1;
DROP TABLE passkeys_old;
CREATE INDEX passkeys_user ON passkeys (user_id);

-- Kolekcje: przebudowa z user_id w kluczu.
ALTER TABLE entries RENAME TO entries_old;
CREATE TABLE entries (
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  date TEXT, meal TEXT, src TEXT, product_id TEXT, name TEXT, qty REAL, unit TEXT, grams REAL,
  kcal REAL, bialko REAL, tluszcz REAL, wegle REAL, blonnik REAL, cukry REAL, nasycone REAL, sol REAL,
  data TEXT NOT NULL, _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);
INSERT INTO entries SELECT (SELECT id FROM users WHERE owner = 1), id, date, meal, src, product_id, name, qty, unit, grams,
  kcal, bialko, tluszcz, wegle, blonnik, cukry, nasycone, sol, data, _ts, deleted FROM entries_old WHERE EXISTS (SELECT 1 FROM users WHERE owner = 1);
DROP TABLE entries_old;
CREATE INDEX entries_user_date ON entries (user_id, date) WHERE deleted = 0;
CREATE INDEX entries_user_ts ON entries (user_id, _ts);

ALTER TABLE custom_products RENAME TO custom_products_old;
CREATE TABLE custom_products (user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, id TEXT NOT NULL, data TEXT NOT NULL,
  _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, ean TEXT, name_norm TEXT, PRIMARY KEY (user_id, id));
INSERT INTO custom_products SELECT (SELECT id FROM users WHERE owner = 1), id, data, _ts, deleted, ean, name_norm FROM custom_products_old WHERE EXISTS (SELECT 1 FROM users WHERE owner = 1);
DROP TABLE custom_products_old;
CREATE INDEX custom_products_user_ts ON custom_products (user_id, _ts);
CREATE INDEX custom_products_user_ean ON custom_products (user_id, ean) WHERE deleted = 0;

ALTER TABLE recipes RENAME TO recipes_old;
CREATE TABLE recipes (user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, id TEXT NOT NULL, data TEXT NOT NULL,
  _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, id));
INSERT INTO recipes SELECT (SELECT id FROM users WHERE owner = 1), id, data, _ts, deleted FROM recipes_old WHERE EXISTS (SELECT 1 FROM users WHERE owner = 1);
DROP TABLE recipes_old;
CREATE INDEX recipes_user_ts ON recipes (user_id, _ts);

ALTER TABLE targets RENAME TO targets_old;
CREATE TABLE targets (user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, id TEXT NOT NULL, data TEXT NOT NULL,
  _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, id));
INSERT INTO targets SELECT (SELECT id FROM users WHERE owner = 1), id, data, _ts, deleted FROM targets_old WHERE EXISTS (SELECT 1 FROM users WHERE owner = 1);
DROP TABLE targets_old;

ALTER TABLE readings RENAME TO readings_old;
CREATE TABLE readings (user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, id TEXT NOT NULL, date TEXT, data TEXT NOT NULL,
  _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, id));
INSERT INTO readings SELECT (SELECT id FROM users WHERE owner = 1), id, date, data, _ts, deleted FROM readings_old WHERE EXISTS (SELECT 1 FROM users WHERE owner = 1);
DROP TABLE readings_old;
CREATE INDEX readings_user_date ON readings (user_id, date) WHERE deleted = 0;
CREATE INDEX readings_user_ts ON readings (user_id, _ts);

ALTER TABLE settings RENAME TO settings_old;
CREATE TABLE settings (user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, id TEXT NOT NULL, data TEXT NOT NULL,
  _ts INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, id));
INSERT INTO settings SELECT (SELECT id FROM users WHERE owner = 1), id, data, _ts, deleted FROM settings_old WHERE EXISTS (SELECT 1 FROM users WHERE owner = 1);
DROP TABLE settings_old;

DROP TABLE usage;
CREATE TABLE usage (
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  src        TEXT NOT NULL,
  product_id TEXT NOT NULL,
  count      INTEGER NOT NULL DEFAULT 0,
  last_used  INTEGER NOT NULL,
  PRIMARY KEY (user_id, src, product_id)
);

-- Integracja (E): tokeny i kody należą do konta.
DROP TABLE integration_tokens;
CREATE TABLE integration_tokens (
  id        TEXT PRIMARY KEY,
  user_id   TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  hash      TEXT NOT NULL UNIQUE,
  app       TEXT NOT NULL DEFAULT 'opengym',
  scopes    TEXT NOT NULL DEFAULT '["summary:read"]',
  hint      TEXT NOT NULL,
  created   TEXT NOT NULL,
  last_used TEXT,
  revoked   INTEGER NOT NULL DEFAULT 0
);
DROP TABLE pair_codes;
CREATE TABLE pair_codes (
  hash    TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires INTEGER NOT NULL,
  used    INTEGER NOT NULL DEFAULT 0
);
