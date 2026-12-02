// aplikacja pod https://fit.example.com/fit/ i integracja z Habcore Gym domyślnie wyłączona.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { configFromEnv, normBase } from '../server.js';

test('BASE_PATH: ciasteczko sesji ma Path=/fit; konfiguracja z env', async () => {
  assert.equal(normBase('/fit/'), '/fit');
  assert.equal(normBase(''), '');
  const c = configFromEnv({ FIT_BASE_PATH: '/fit', FIT_ORIGINS: 'https://fit.example.com' });
  assert.equal(c.basePath, '/fit');
  assert.equal(c.secureCookie, true);
  assert.equal(c.integrationEnabled, false, 'integracja domyślnie wyłączona');
  assert.equal(c.firstUserWeb, false, 'pierwsze konto przez stronę domyślnie wyłączone');
  assert.equal(c.inviteOnly, false);
  assert.equal(c.registrationOpen, true);
  const t = await startApp({ basePath: '/fit' });
  try {
    const { r } = await t.login();
    assert.match(r.headers.get('set-cookie'), /Path=\/fit;/);
  } finally { await t.stop(); }
});

test('INTEGRATION_ENABLED=0: trasy integracji martwe, /api/me mówi integracja=false', async () => {
  const t = await startApp();
  try {
    const { cookie } = await t.login();
    const H = { Cookie: cookie };
    assert.equal((await (await t.api('/api/me', { headers: H })).json()).funkcje.integracja, false);
    assert.equal((await t.api('/api/integration/pair-code', { method: 'POST', headers: H })).status, 404);
    assert.equal((await t.api('/api/integration/tokens', { headers: H })).status, 404);
    // nawet z sesją właściciela – summary nie działa
    assert.equal((await t.api('/api/v1/integration/summary?from=2026-12-01&to=2026-12-02', { headers: H })).status, 401);
    const pre = await t.api('/api/v1/integration/summary', { method: 'OPTIONS', headers: { Origin: 'https://gym.example.com' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), null);
  } finally { await t.stop(); }
});

test('INTEGRATION_ENABLED=1: trasy oddane modułowi E', async () => {
  const t = await startApp({ integrationEnabled: true });
  try {
    const { cookie } = await t.login();
    assert.equal((await (await t.api('/api/me', { headers: { Cookie: cookie } })).json()).funkcje.integracja, true);
    assert.notEqual((await t.api('/api/integration/tokens', { headers: { Cookie: cookie } })).status, 404);
  } finally { await t.stop(); }
});
