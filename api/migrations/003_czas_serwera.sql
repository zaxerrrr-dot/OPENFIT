-- Synchronizacja przyrostowa po czasie SERWERA (prośba C, 2.12): `_srv` = chwila przyjęcia rekordu przez serwer (ms).
-- GET ?since= filtruje po `_srv` (zegar urządzenia może się spóźniać), a `_ts` służy tylko do rozstrzygania konfliktów.
ALTER TABLE entries ADD COLUMN _srv INTEGER NOT NULL DEFAULT 0;
ALTER TABLE custom_products ADD COLUMN _srv INTEGER NOT NULL DEFAULT 0;
ALTER TABLE recipes ADD COLUMN _srv INTEGER NOT NULL DEFAULT 0;
ALTER TABLE targets ADD COLUMN _srv INTEGER NOT NULL DEFAULT 0;
ALTER TABLE readings ADD COLUMN _srv INTEGER NOT NULL DEFAULT 0;
ALTER TABLE settings ADD COLUMN _srv INTEGER NOT NULL DEFAULT 0;
UPDATE entries SET _srv = _ts; UPDATE custom_products SET _srv = _ts; UPDATE recipes SET _srv = _ts;
UPDATE targets SET _srv = _ts; UPDATE readings SET _srv = _ts; UPDATE settings SET _srv = _ts;
CREATE INDEX entries_user_srv ON entries (user_id, _srv);
CREATE INDEX custom_products_user_srv ON custom_products (user_id, _srv);
CREATE INDEX recipes_user_srv ON recipes (user_id, _srv);
CREATE INDEX targets_user_srv ON targets (user_id, _srv);
CREATE INDEX readings_user_srv ON readings (user_id, _srv);
CREATE INDEX settings_user_srv ON settings (user_id, _srv);
