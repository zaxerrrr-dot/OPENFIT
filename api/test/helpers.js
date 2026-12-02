// Wspólne dla testów: aplikacja na losowym porcie, katalogi tymczasowe, atrapy źródeł.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { makeAtrapy } from '../scripts/atrapy.mjs';

export const PASSWORD = 'testowe-haslo-wlasciciela-42';

export async function startApp({ password = PASSWORD, atrapy = true, now, basePath = '', integrationEnabled = false, inviteOnly = false, registrationOpen = true, legal = null, mailer = null, firstUserWeb = true, mcp = true } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hfit-test-'));
  const sourcesDir = path.join(tmp, 'zrodla');
  if (atrapy) makeAtrapy(sourcesDir); else fs.mkdirSync(sourcesDir);
  const config = {
    port: 0, host: '127.0.0.1', dataDir: path.join(tmp, 'dane'), diaryFile: path.join(tmp, 'dane', 'dziennik.sqlite'),
    sourcesDir, rpId: 'localhost', rpName: 'OpenFIT', origins: ['http://localhost:18795'], secureCookie: false, trustProxy: false, basePath, integrationEnabled, inviteOnly, registrationOpen, legal, firstUserWeb,
    // Łącznik MCP (M) włączony, żeby test „kontrakt = kod” widział jego trasy (prośba M-1).
    ...(mcp ? { mcp: { enabled: true, publicUrl: 'http://127.0.0.1:18795/fit' } } : {})
  };
  const app = await createApp(config, { log: () => {}, mailer, ...(now ? { now } : {}) });
  if (password) await app.auth.scriptSetPassword('wlasciciel', password);   // pierwsze konto = właściciel
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const api = (p, opt = {}) => fetch(base + p, { ...opt, headers: { 'Content-Type': 'application/json', 'Accept-Language': 'pl', ...(opt.headers || {}) } });   // testy sprawdzają teksty polskie; bez nagłówka API odpowiada po angielsku
  async function login(pw = password, identifier = 'wlasciciel') {
    const r = await api('/api/login', { method: 'POST', body: JSON.stringify({ identifier, password: pw }) });
    const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    return { r, cookie };
  }
  /** Rejestracja kolejnego konta przez API; zwraca { r, cookie, body }. */
  async function register(name, pw = 'haslo-konta-' + name + '-2026', extra = {}) {
    const r = await api('/api/register', { method: 'POST', body: JSON.stringify({ name, password: pw, ...extra }) });
    const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
    const body = await r.json().catch(() => null);
    return { r, cookie, body };
  }
  return {
    app, base, api, login, register, tmp, sourcesDir, config,
    async stop() { await this.app.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
  };
}
