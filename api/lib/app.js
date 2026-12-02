// Nazwa aplikacji po stronie API – jedno miejsce: api/config/app.json (odpowiednik frontend/app.config.json;
// test api/test/i18n.test.js pilnuje, że oba pliki mówią to samo). Używają jej: e-maile, WebAuthn (rpName),
// łącznik MCP (nazwa serwera widoczna w Claude / ChatGPT), komunikaty.
import fs from 'node:fs';
const app = JSON.parse(fs.readFileSync(new URL('../config/app.json', import.meta.url), 'utf8'));
export const APP_NAME = app.name;      // „OpenFIT”
export const APP_ID = app.id;          // identyfikator maszynowy (serverInfo.name łącznika MCP)
export const SISTER_NAME = app.sister; // siostrzana aplikacja treningowa
