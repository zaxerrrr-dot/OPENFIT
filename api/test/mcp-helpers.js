// Agent M: uruchomienie API z włączonym łącznikiem MCP na znanym porcie (issuer = adres testu) + klient SDK.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { createApp } from '../server.js';
import { makeAtrapy } from '../scripts/atrapy.mjs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';

export const PASSWORD = 'testowe-haslo-wlasciciela-42';

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });

export async function startMcpApp({ prefix = '', limits = {}, fetchDoc, now, enabled = true } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hfit-mcp-'));
  const sourcesDir = path.join(tmp, 'zrodla');
  makeAtrapy(sourcesDir);
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const config = {
    port, host: '127.0.0.1', dataDir: path.join(tmp, 'dane'), diaryFile: path.join(tmp, 'dane', 'dziennik.sqlite'), sourcesDir,
    rpId: 'localhost', rpName: 'OpenFIT', origins: ['http://localhost:18795'], secureCookie: false, trustProxy: false, basePath: '',
    integrationEnabled: false, inviteOnly: false, registrationOpen: true, legal: null, firstUserWeb: true,
    mcp: { enabled, publicUrl: base + prefix, limits, ...(fetchDoc ? { fetchDoc } : {}), ...(now ? { now } : {}) }
  };
  const app = await createApp(config, { log: () => {}, mailer: null, ...(now ? { now } : {}) });
  await app.auth.scriptSetPassword('wlasciciel', PASSWORD);
  await new Promise(r => app.server.listen(port, '127.0.0.1', r));
  const api = (p, opt = {}) => fetch(base + p, { redirect: 'manual', ...opt, headers: { 'Content-Type': 'application/json', ...(opt.headers || {}) } });
  async function login(identifier = 'wlasciciel', password = PASSWORD) {
    const r = await api('/api/login', { method: 'POST', body: JSON.stringify({ identifier, password }) });
    return (r.headers.get('set-cookie') || '').split(';')[0];
  }
  async function register(name, password = 'haslo-konta-' + name + '-2026') {
    const r = await api('/api/register', { method: 'POST', body: JSON.stringify({ name, password }) });
    return { cookie: (r.headers.get('set-cookie') || '').split(';')[0], password, body: await r.json() };
  }
  return {
    app, base, mcpUrl: base + prefix + '/mcp', api, login, register, tmp,
    async stop() { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
  };
}

/** Dostawca OAuth dla klienta SDK (pamięć). `consent(url)` = to, co robi użytkownik w przeglądarce → kod. */
export function memoryProvider({ redirectUrl = 'https://claude.ai/api/mcp/auth_callback', clientName = 'Claude', scope, clientMetadataUrl } = {}) {
  const st = { client: null, tokens: null, verifier: null, authUrl: null };
  return {
    st,
    get redirectUrl() { return redirectUrl; },
    get clientMetadata() { return { client_name: clientName, redirect_uris: [redirectUrl], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', ...(scope ? { scope } : {}) }; },
    ...(clientMetadataUrl ? { clientMetadataUrl } : {}),
    clientInformation: () => st.client, saveClientInformation: c => { st.client = c; },
    tokens: () => st.tokens, saveTokens: t => { st.tokens = t; },
    redirectToAuthorization: u => { st.authUrl = u; },
    saveCodeVerifier: v => { st.verifier = v; }, codeVerifier: () => st.verifier,
    state: () => crypto.randomBytes(8).toString('hex')
  };
}

/** Pełne podłączenie konta (cookie) jak w Claude: 401 → odkrycie → rejestracja → zgoda → kod → token → klient. */
export async function connect(t, cookie, { zapis = true, provider = memoryProvider() } = {}) {
  let client = new Client({ name: 'test-claude', version: '1.0.0' });
  let transport = new StreamableHTTPClientTransport(new URL(t.mcpUrl), { authProvider: provider });
  try { await client.connect(transport); throw new Error('oczekiwano logowania'); }
  catch (e) { if (!(e instanceof UnauthorizedError)) throw e; }
  const code = await consent(t, cookie, provider.st.authUrl, { zapis });
  await transport.finishAuth(code);
  client = new Client({ name: 'test-claude', version: '1.0.0' });
  transport = new StreamableHTTPClientTransport(new URL(t.mcpUrl), { authProvider: provider });
  await client.connect(transport);
  return { client, provider };
}

/** Przeglądarka użytkownika: authorize → 302 na ekran zgody → zgoda w sesji → adres powrotu z kodem. */
export async function consent(t, cookie, authUrl, { zapis = true, deny = false } = {}) {
  const r = await fetch(authUrl, { redirect: 'manual' });
  if (r.status !== 302) throw new Error('authorize: ' + r.status + ' ' + await r.text());
  const loc = new URL(r.headers.get('location'));
  const id = loc.searchParams.get('r');
  if (!id) throw new Error('authorize nie przekierował na ekran zgody: ' + loc);
  const d = await t.api(`/api/oauth/requests/${id}`, { headers: { Cookie: cookie } });
  if (d.status !== 200) throw new Error('requests: ' + d.status);
  const a = await t.api(`/api/oauth/requests/${id}/${deny ? 'deny' : 'approve'}`, { method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify({ zapis }) });
  const back = new URL((await a.json()).redirect);
  if (deny) return back;
  return back.searchParams.get('code');
}

export const parse = r => (r.structuredContent ?? JSON.parse(r.content[0].text));
