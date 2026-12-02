/* Dzienne liczniki zużycia – per konto + łącznie dla serwera (płaci właściciel klucza).
 *
 *   <dataDir>/asystent/konta/<konto>/zuzycie.json
 *   <dataDir>/asystent/zuzycie-razem.json
 *
 * Trzymają WYŁĄCZNIE liczby (zapytania, odmowy, tokeny, wyszukiwania w internecie, koszt) per dzień
 * – nigdy treści zapytań ani nazw produktów. 31 ostatnich dni.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ZERO_COST, addCost } from './pricing.js';
import { accountDir } from './config.js';

const KEEP_DAYS = 31;

export function today(now = new Date()) {
  // Dzień w strefie właściciela (serwer w kontenerze może mieć UTC).
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw' }).format(now);
}

const fileOf = (dataDir, konto) => (konto ? path.join(accountDir(dataDir, konto), 'zuzycie.json') : path.join(dataDir, 'asystent', 'zuzycie-razem.json'));

function read(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    return d && typeof d === 'object' && d.days ? d : { days: {} };
  } catch {
    return { days: {} };
  }
}

/** konto = null → licznik łączny serwera. */
export function usageOf(dataDir, konto, day = today()) {
  const d = read(fileOf(dataDir, konto)).days[day];
  return { day, requests: d ? d.requests : 0, refused: d ? d.refused || 0 : 0, ...ZERO_COST, ...(d ? d.cost : {}) };
}

/**
 * Czy wolno wysłać kolejne zapytanie i czy wolno w nim szukać w internecie.
 * { ok, reason?, web, usage, total }
 */
export function checkBudget(dataDir, konto, config, caps, day = today()) {
  const u = usageOf(dataDir, konto, day);
  const total = usageOf(dataDir, null, day);
  const res = reason => ({ ok: !reason, reason, usage: u, total, web: !reason && config.webSearch && u.webSearches < config.dailyWebSearchLimit });
  if (u.requests >= config.dailyLimit) return res('limit-zapytan');
  if (u.usd >= config.dailyUsdLimit) return res('limit-kwoty');
  if (total.usd >= caps.totalDailyUsd) return res('limit-serwera');
  return res(null);
}

function add(file, cost, refused, day) {
  const data = read(file);
  const d = data.days[day] || { requests: 0, refused: 0, cost: { ...ZERO_COST } };
  d.requests += 1;
  if (refused) d.refused = (d.refused || 0) + 1;
  d.cost = addCost({ ...ZERO_COST, ...d.cost }, cost);
  data.days[day] = d;
  const keep = Object.keys(data.days).sort().slice(-KEEP_DAYS);
  data.days = Object.fromEntries(keep.map(k => [k, data.days[k]]));
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(file + '.tmp', file);
}

export function record(dataDir, konto, cost, { refused = false } = {}, day = today()) {
  add(fileOf(dataDir, konto), cost, refused, day);
  add(fileOf(dataDir, null), cost, refused, day);
  return usageOf(dataDir, konto, day);
}
