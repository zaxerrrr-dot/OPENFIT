#!/usr/bin/env node
/* Zestaw jakości parse-meal (50 polskich opisów).
 *
 *   node api/assistant/quality/ocen.mjs                 – atrapa (symulacja, bez sieci): sprawdza,
 *                                                         że cały potok przechodzi dla 50 opisów
 *   ANTHROPIC_API_KEY=… node api/assistant/quality/ocen.mjs --claude [--wyszukiwarka sciezka.js]
 *                                                       – PRAWDZIWE wywołania Claude (płatne:
 *                                                         ok. 50 × 0,02 USD); tylko na polecenie
 *                                                         właściciela
 *
 * `--wyszukiwarka` wskazuje moduł eksportujący `search(q, {limit})` (wyszukiwarka B); bez niej –
 * atrapa produktów (wtedy wynik mówi o rozbiorze tekstu, nie o jakości bazy).
 * Wypisuje tylko liczby i rdzenie z pliku zestawu – nic z bazy produktów nie trafia do logu.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseMeal } from '../parse-meal.js';
import { createClaudeClient } from '../client.js';
import { createFixtureClient } from '../fixture.js';
import { DEFAULTS } from '../config.js';
import { createFakeSearch, norm } from '../fixtures/produkty-atrapa.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const real = args.includes('--claude');
const i = args.indexOf('--wyszukiwarka');
const search = i >= 0 ? (await import(pathToFileURL(path.resolve(args[i + 1])).href)).search : createFakeSearch();
const { opisy } = JSON.parse(fs.readFileSync(path.join(here, 'opisy-50.json'), 'utf8'));

if (real && !process.env.ANTHROPIC_API_KEY) {
  console.error('Brak ANTHROPIC_API_KEY.');
  process.exit(2);
}

let ok = 0, items = 0, itemsOk = 0, gramsOk = 0, meals = 0, usd = 0;
for (const o of opisy) {
  const client = real ? await createClaudeClient({ apiKey: process.env.ANTHROPIC_API_KEY }) : createFixtureClient();
  const r = await parseMeal({ client, config: { ...DEFAULTS }, search }, o.tekst);
  usd += (r.koszt && r.koszt.usd) || 0;
  if (r.status !== 'ok') {
    console.log(`✗ [${r.status}${r.kod ? ' ' + r.kod : ''}] ${o.tekst}`);
    continue;
  }
  ok++;
  if ((r.meal || null) === o.posilek) meals++;
  for (const e of o.oczekiwane) {
    items++;
    const hit = r.items.find(x => norm((x.dopasowanie && x.dopasowanie.nazwa) || x.nazwa).includes(norm(e.rdzen).slice(0, 5)));
    if (!hit) continue;
    itemsOk++;
    if (Math.abs(hit.grams - e.gramy) <= e.gramy * 0.35) gramsOk++;
  }
}
const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '–');
console.log(`\nTryb: ${real ? 'Claude (' + DEFAULTS.model + ', effort ' + DEFAULTS.effort + ')' : 'atrapa (symulacja)'}`);
console.log(`Opisy z propozycją: ${ok}/${opisy.length}`);
console.log(`Pozycje rozpoznane: ${itemsOk}/${items} (${pct(itemsOk, items)}), gramatura w tolerancji: ${pct(gramsOk, items)}`);
console.log(`Posiłek rozpoznany: ${meals}/${opisy.length}`);
console.log(`Koszt łącznie: ${usd.toFixed(4)} USD, średnio ${(usd / opisy.length).toFixed(4)} USD/opis`);
