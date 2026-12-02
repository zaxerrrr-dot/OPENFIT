// OpenFIT – konfiguracja testów H. Wszystko da się nadpisać zmiennymi środowiska.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const TESTY = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
export const REPO = process.env.FIT_REPO || path.dirname(TESTY)

export const K = {
  // Gdy ustawione – testy używają już działającej usługi (np. `docker compose up`, tylko 127.0.0.1),
  // zamiast uruchamiać `node api/server.js` w katalogu tymczasowym.
  url: process.env.FIT_URL || '',
  haslo: process.env.FIT_HASLO || '',
  // Uruchamianie lokalne serwera (lib/serwer.mjs): nazwy zmiennych środowiska serwera A.
  serwer: process.env.FIT_SERWER || path.join(REPO, 'api/server.js'),
  zalozKonto: process.env.FIT_ZALOZ_KONTO || path.join(REPO, 'tools/zaloz-konto.sh'),
  // Habcore Gym – kod TYLKO do odczytu.
  gym: process.env.FIT_GYM || '../openGym',
  // Gałąź/worktree agenta E z łatką Gym (do testów 10.2 z łatką).
  gymE: process.env.FIT_GYM_E || '../openGym-patched',
  // Jedyny origin z prawem CORS na trasach integracji (plan 6, decyzja: gym.example.com).
  corsOrigin: process.env.FIT_CORS_ORIGIN || 'https://gym.example.com',
  // Playwright: istniejąca instalacja (bez pobierania przeglądarek) i obraz z WebKitem.
  playwright: process.env.FIT_PLAYWRIGHT || 'node_modules',
  obrazPlaywright: process.env.FIT_PW_OBRAZ || 'mcr.microsoft.com/playwright:v1.56.0-noble',
  // Nazwy obrazów/kontenerów do skanu bramki danych (plan 14: openfit-api / openfit-web).
  obrazy: (process.env.FIT_OBRAZY || 'openfit-api,openfit-web').split(',').filter(Boolean),
  kontenery: (process.env.FIT_KONTENERY || 'openfit-api,openfit-web').split(',').filter(Boolean),
  wyniki: process.env.FIT_WYNIKI || path.join(TESTY, 'wyniki'),
  // BEZ połączenia z Habcore Gym (INTEGRATION_ENABLED=0). Testy integracji z Gym są
  // opcjonalne – tylko z FIT_GYM_TESTY=1 (wtedy serwer testowy dostaje INTEGRATION_ENABLED=1).
  gymTesty: process.env.FIT_GYM_TESTY === '1',
  // Docelowy adres: https://fit.example.com/fit/ (za zewnętrznym proxy TLS). Zmienne serwera dla trybu
  // „pod podścieżką za proxy” – nazwy do potwierdzenia z A (nadpisanie: FIT_ENV_PODSCIEZKA='{"…":"…"}').
  // Właściciel zakładany skryptem (api/scripts/konto.mjs zaloz <nazwa>) – kontrakt 2.x loguje polem `identifier`.
  wlasciciel: process.env.FIT_WLASCICIEL || 'wlasciciel',
  envPodsciezka: JSON.parse(process.env.FIT_ENV_PODSCIEZKA || '{"FIT_BASE_PATH":"/fit","FIT_COOKIE_PATH":"/fit","FIT_COOKIE_SECURE":"1","FIT_TRUST_PROXY":"1","FIT_PUBLIC_URL":"https://fit.example.com/fit/"}'),
  publicznyOrigin: 'https://fit.example.com',
}

// Trasy publiczne dozwolone przez plan (1, warunek 2) i kontrakt (x-public: true).
export const PUBLICZNE = new Set([
  'GET /health',
  'POST /api/login',
  'POST /api/login/passkey/options',
  'POST /api/login/passkey/verify',
  'OPTIONS /api/v1/integration/pair/redeem',
  'OPTIONS /api/v1/integration/summary',
])
// Decyzja 2.12 (wielokontowa): publiczne mogą być też rejestracja, reset hasła i odzyskiwanie kodem – ale tylko trasy
// o takich nazwach (każda inna trasa bez sesji = błąd bramki).
export const PUBLICZNE_KONTA = /^(GET \/api\/auth\/config|POST \/api\/register(\/passkey\/(options|verify))?|POST \/api\/password-reset(\/request)?)$/
// 2.2.0 (łącznik MCP, agent M): odkrywanie OAuth i punkty OAuth są publiczne z definicji (RFC 8414/9728/7591/6749/7009);
// samo /mcp wymaga tokenu hfm_… (401 + WWW-Authenticate).
export const PUBLICZNE_LACZNIK = /^(GET \/\.well-known\/(oauth-protected-resource(\/mcp|\/\{prefix\}\/mcp)?|oauth-authorization-server(\/\{prefix\})?|openid-configuration(\/\{prefix\})?)|POST \/api\/oauth\/(register|token|revoke)|GET \/api\/oauth\/authorize)$/
// Trasa uwierzytelniana czymś innym niż sesja (kod parowania w treści) – bez kodu i ze złym kodem → 401.
export const KOD_W_TRESCI = new Set(['POST /api/v1/integration/pair/redeem'])
