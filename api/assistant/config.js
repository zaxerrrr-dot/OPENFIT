/* Ustawienia asystenta – PER KONTO (aplikacja wielokontowa).
 *
 *   <dataDir>/asystent/limity.json              górne limity serwera (ustawia administrator)
 *   <dataDir>/asystent/konta/<konto>/ustawienia.json   ustawienia konta
 *
 * Czytane przy każdym zapytaniu – zmiana działa bez restartu. Konto może swoje limity tylko
 * OBNIŻYĆ poniżej limitów serwera; podnieść limity serwera może tylko administrator.
 *
 * Klucz API nie jest w żadnym z tych plików i nigdy nie wraca w odpowiedzi: wyłącznie zmienna
 * `ANTHROPIC_API_KEY` (plik `.env` poza repo). Własne źródła (adaptery) → AI: przełącznik SERWERA (FIT_AI_ADAPTERS), nie konta.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_MODEL, PRICES } from './pricing.js';

export const EFFORTS = ['low', 'medium', 'high'];
export const WEB_MODES = ['wszystkie', 'zaufane'];

/** Górne limity serwera (dzienne, per konto) + łączny limit kosztu wszystkich kont. */
export const DEFAULT_CAPS = Object.freeze({
  dailyLimit: 40,
  dailyUsdLimit: 1.0,
  dailyWebSearchLimit: 15,
  totalDailyUsd: 5.0
});

export const DEFAULTS = Object.freeze({
  enabled: true,
  model: DEFAULT_MODEL,
  // Rozbiór posiłku to zadanie proste: `low` wystarcza, `medium` przy słabszych wynikach.
  effort: 'low',
  // Wyszukiwanie w internecie (serwerowe narzędzie Anthropic), gdy produktu nie ma w bazie.
  webSearch: true,
  webDomains: 'wszystkie',
  dailyLimit: DEFAULT_CAPS.dailyLimit,
  dailyUsdLimit: DEFAULT_CAPS.dailyUsdLimit,
  dailyWebSearchLimit: DEFAULT_CAPS.dailyWebSearchLimit
});

const LIMIT_KEYS = ['dailyLimit', 'dailyUsdLimit', 'dailyWebSearchLimit'];
const KONTO = /^[A-Za-z0-9_-]{1,64}$/;

export function accountDir(dataDir, konto) {
  if (!KONTO.test(konto)) throw new Error('złe id konta');
  return path.join(dataDir, 'asystent', 'konta', konto);
}

function readJson(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}

const capsFile = dataDir => path.join(dataDir, 'asystent', 'limity.json');

export function loadCaps(dataDir) {
  const raw = readJson(capsFile(dataDir));
  const out = {};
  for (const k of Object.keys(DEFAULT_CAPS)) out[k] = typeof raw[k] === 'number' && raw[k] >= 0 ? raw[k] : DEFAULT_CAPS[k];
  out.dailyLimit = Math.floor(out.dailyLimit);
  out.dailyWebSearchLimit = Math.floor(out.dailyWebSearchLimit);
  return out;
}

export function loadConfig(dataDir, konto) {
  const raw = readJson(path.join(accountDir(dataDir, konto), 'ustawienia.json'));
  return sanitize({ ...DEFAULTS, ...pick(raw) }, loadCaps(dataDir));
}

/**
 * Zmiana ustawień konta z `PUT /api/assistant/config`. Zwraca { config } albo { error }.
 * `admin: true` – wartości limitów powyżej limitów serwera podnoszą też limity serwera.
 */
export function updateConfig(dataDir, konto, patch, { admin = false } = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { error: 'Nieprawidłowe dane.' };
  if ('apiKey' in patch) {
    return { error: 'Klucz API ustawia się w pliku .env (ANTHROPIC_API_KEY) na serwerze, nie w aplikacji.' };
  }
  const known = Object.keys(DEFAULTS);
  for (const k of Object.keys(patch)) if (!known.includes(k)) return { error: `Nieznane pole: ${k}` };
  const errs = [];
  for (const k of ['enabled', 'webSearch']) if (k in patch && typeof patch[k] !== 'boolean') errs.push(k);
  if ('model' in patch && !(typeof patch.model === 'string' && PRICES[patch.model])) errs.push('model');
  if ('effort' in patch && !EFFORTS.includes(patch.effort)) errs.push('effort');
  if ('webDomains' in patch && !WEB_MODES.includes(patch.webDomains)) errs.push('webDomains');
  for (const k of ['dailyLimit', 'dailyWebSearchLimit']) if (k in patch && !(Number.isInteger(patch[k]) && patch[k] >= 0 && patch[k] <= 1000)) errs.push(k);
  if ('dailyUsdLimit' in patch && !(typeof patch.dailyUsdLimit === 'number' && patch.dailyUsdLimit >= 0 && patch.dailyUsdLimit <= 100)) errs.push('dailyUsdLimit');
  if (errs.length) return { error: 'Nieprawidłowe wartości: ' + errs.join(', ') };

  const caps = loadCaps(dataDir);
  const raised = LIMIT_KEYS.filter(k => k in patch && patch[k] > caps[k]);
  if (raised.length && !admin) {
    return { error: `Limit wyższy niż ustawiony przez administratora serwera: ${raised.map(k => `${k} ≤ ${caps[k]}`).join(', ')}` };
  }
  if (raised.length) {
    const nextCaps = { ...caps };
    for (const k of raised) nextCaps[k] = patch[k];
    writeJson(capsFile(dataDir), nextCaps);
  }
  const file = path.join(accountDir(dataDir, konto), 'ustawienia.json');
  const next = sanitize({ ...loadConfig(dataDir, konto), ...patch }, loadCaps(dataDir));
  writeJson(file, next);
  return { config: next };
}

/** Czy jest klucz. Sam klucz zostaje w tej funkcji i w kliencie SDK. */
export function apiKey(env = process.env) {
  const k = env.ANTHROPIC_API_KEY;
  return typeof k === 'string' && k.trim() ? k.trim() : null;
}

/** Tryb atrapy (nagrane odpowiedzi) – do testów i pracy bez klucza. */
export function fixtureMode(env = process.env) {
  return env.HABCORE_FIT_AI_ATRAPA === '1';
}

function pick(raw) {
  const out = {};
  for (const k of Object.keys(DEFAULTS)) if (raw && k in raw) out[k] = raw[k];
  return out;
}

function sanitize(c, caps) {
  const lim = (v, cap, int) => {
    const ok = typeof v === 'number' && v >= 0 && (!int || Number.isInteger(v));
    return Math.min(ok ? v : cap, cap);
  };
  return {
    enabled: c.enabled !== false,
    model: PRICES[c.model] ? c.model : DEFAULT_MODEL,
    effort: EFFORTS.includes(c.effort) ? c.effort : DEFAULTS.effort,
    webSearch: c.webSearch !== false,
    webDomains: WEB_MODES.includes(c.webDomains) ? c.webDomains : DEFAULTS.webDomains,
    dailyLimit: lim(c.dailyLimit, caps.dailyLimit, true),
    dailyUsdLimit: lim(c.dailyUsdLimit, caps.dailyUsdLimit, false),
    dailyWebSearchLimit: lim(c.dailyWebSearchLimit, caps.dailyWebSearchLimit, true)
  };
}
