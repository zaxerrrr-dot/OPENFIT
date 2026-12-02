// Kontrakt: przykłady przechodzą schematy; odwołania w openapi.yaml wskazują istniejące pliki; wersje zgodne.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import Ajv2020 from 'ajv/dist/2020.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const C = path.join(HERE, '..', '..', 'contract');
const ajv = new Ajv2020({ strict: false, allErrors: true });
for (const f of fs.readdirSync(path.join(C, 'schemas'))) ajv.addSchema(JSON.parse(fs.readFileSync(path.join(C, 'schemas', f), 'utf8')));

const EX = {
  'summary.v1.json': 'summary.v1.schema.json', 'pair-redeem-request.json': 'pair-redeem-request.schema.json',
  'pair-redeem-response.json': 'pair-redeem-response.schema.json', 'product.json': 'product.schema.json',
  'entry.json': 'entry.schema.json', 'entry-deleted.json': 'entry.schema.json', 'target.json': 'target.schema.json',
  'reading.json': 'reading.schema.json', 'login-request.json': 'login-request.schema.json',
  'register-request.json': 'register-request.schema.json', 'auth-config.json': 'auth-config.schema.json'
};

test('każdy przykład ma schemat i go spełnia', () => {
  for (const f of fs.readdirSync(path.join(C, 'examples'))) {
    const data = JSON.parse(fs.readFileSync(path.join(C, 'examples', f), 'utf8'));
    if (f === 'diary-put.json') { for (const it of data.items) assert.ok(ajv.validate('entry.schema.json', it), f + JSON.stringify(ajv.errors)); continue; }
    assert.ok(EX[f], `przykład bez przypisanego schematu: ${f}`);
    assert.ok(ajv.validate(EX[f], data), `${f}: ${JSON.stringify(ajv.errors)}`);
  }
});

test('summary.v1 odrzuca każde dodatkowe pole (nazwy produktów, posiłki, źródła)', () => {
  const ok = JSON.parse(fs.readFileSync(path.join(C, 'examples', 'summary.v1.json'), 'utf8'));
  assert.ok(ajv.validate('summary.v1.schema.json', ok));
  const leaks = [
    { ...ok, meals: [] },
    { ...ok, days: [{ ...ok.days[0], products: ['Ser'] }] },
    { ...ok, days: [{ ...ok.days[0], src: 'off' }] },
    { ...ok, days: [{ ...ok.days[0], targets: { energy: 1, name: 'x' } }] },
    { ...ok, fasting: { enabled: false, note: 'x' } }
  ];
  for (const l of leaks) assert.equal(ajv.validate('summary.v1.schema.json', l), false, JSON.stringify(l).slice(0, 120));
});

test('openapi: odwołania do schematów istnieją; wersja = contract/VERSION', () => {
  const raw = fs.readFileSync(path.join(HERE, '..', 'openapi.yaml'), 'utf8');
  const spec = YAML.parse(raw);
  assert.equal(spec.info.version, fs.readFileSync(path.join(C, 'VERSION'), 'utf8').trim());
  for (const m of raw.matchAll(/\.\.\/contract\/schemas\/([\w.-]+\.json)/g)) assert.ok(fs.existsSync(path.join(C, 'schemas', m[1])), m[1]);
});
