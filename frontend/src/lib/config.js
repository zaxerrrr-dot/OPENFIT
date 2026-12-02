// Jedno miejsce na nazwę aplikacji i przełączniki funkcji.
//  – Nazwa/marka: frontend/app.config.json (czyta ją też vite.config.js: tytuł strony, manifest PWA).
//    Zmiana nazwy = zmiana tego jednego pliku i przebudowa.
//  – Funkcje za flagą: domyślnie ukryte; włącza je serwer (me.funkcje) albo zmienna przy budowie.
import app from '../../app.config.json'
export const APP = app
const env = import.meta.env || {}
// Flagi z budowy. Połączenie z Habcore Gym (decyzja właściciela 2.12: na razie bez) włącza serwer:
// GET /api/me → funkcje.integracja (kontrakt 1.1.0, INTEGRATION_ENABLED=1); VITE_FEATURE_GYM=1 wymusza w budowie.
export const FEATURES = { gym: env.VITE_FEATURE_GYM === '1' }
export const gymEnabled = me => FEATURES.gym || !!(me && me.funkcje && me.funkcje.integracja)
// Konto w rozumieniu kontraktu 2.0 (me.id): e-mail logowania, usunięcie konta, panel administratora.
export const accountsEnabled = me => !!(me && me.id != null)
// Łącznik MCP do Claude / ChatGPT (agent M): ekran pokazuje się, gdy serwer zgłosi funkcję albo przy budowie z flagą.
export const connectorEnabled = me => env.VITE_FEATURE_MCP === '1' || !!(me && me.funkcje && (me.funkcje.lacznik || me.funkcje.mcp))
