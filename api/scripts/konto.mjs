#!/usr/bin/env node
// Awaryjna obsługa kont z serwera (tools/zaloz-konto.sh). Zwykła droga od 2.0: rejestracja na stronie.
//   node scripts/konto.mjs zaloz [nazwa]        – PIERWSZE konto (właściciel + admin), hasło ze stdin; potem odmawia
//   node scripts/konto.mjs zmien-haslo [nazwa]  – nowe hasło (domyślnie konto właściciela), kończy jego sesje
//   node scripts/konto.mjs status | odblokuj [nazwa] | wyloguj-wszedzie [nazwa]
// Hasło nigdy w argumentach (widać je w ps / historii powłoki).
import { openDiary } from '../lib/db.js';
import { createAuth } from '../lib/auth.js';
import { configFromEnv } from '../server.js';
import { nameKey } from '../lib/password.js';

const [cmd, nameArg] = process.argv.slice(2);
const db = openDiary(configFromEnv().diaryFile);
const auth = createAuth(db);
const readStdin = async () => { let s = ''; for await (const c of process.stdin) s += c; return s.replace(/\r?\n$/, ''); };
const target = () => {
  if (nameArg) { const k = nameKey(nameArg); return db.prepare('SELECT * FROM users WHERE name_key = ? OR email = ?').get(k, k); }
  return auth.owner();
};

try {
  if (cmd === 'status') {
    const rows = db.prepare('SELECT id, name, admin, owner, disabled, (password_hash IS NOT NULL) haslo, fails, locked_until FROM users ORDER BY created').all();
    console.log(JSON.stringify({ kont: rows.length, wlasciciel: rows.find(r => r.owner)?.name ?? null,
      konta: rows.map(r => ({ nazwa: r.name, admin: !!r.admin, wlasciciel: !!r.owner, wylaczone: !!r.disabled, haslo: !!r.haslo, zleProby: r.fails,
        blokadaDo: r.locked_until > Date.now() ? new Date(r.locked_until).toISOString() : null })) }));
  } else if (cmd === 'zaloz') {
    if (auth.userCount()) { console.error('Konto właściciela już istnieje. Kolejne konta – rejestracja na stronie; zmiana hasła: --zmien-haslo'); process.exit(3); }
    const r = await auth.scriptSetPassword(nameArg || 'wlasciciel', await readStdin());
    console.log(`Konto właściciela „${r.user.name}” założone (administrator).`);
  } else if (cmd === 'zmien-haslo') {
    const u = target();
    if (!u) { console.error('Nie ma takiego konta.'); process.exit(3); }
    await auth.scriptSetPassword(u.name, await readStdin());
    console.log(`Hasło konta „${u.name}” zmienione, jego sesje zakończone.`);
  } else if (cmd === 'odblokuj') {
    const u = target(); if (!u) { console.error('Nie ma takiego konta.'); process.exit(3); }
    db.prepare('UPDATE users SET fails = 0, locked_until = 0 WHERE id = ?').run(u.id);
    console.log(`Blokada logowania konta „${u.name}” zdjęta.`);
  } else if (cmd === 'wyloguj-wszedzie') {
    const u = target(); if (!u) { console.error('Nie ma takiego konta.'); process.exit(3); }
    auth.logoutAll(u.id); console.log(`Sesje konta „${u.name}” zakończone.`);
  } else {
    console.error('użycie: konto.mjs zaloz [nazwa] | zmien-haslo [nazwa] | status | odblokuj [nazwa] | wyloguj-wszedzie [nazwa]'); process.exit(2);
  }
} catch (e) {
  console.error(e.msg || (e.code === 'too-short' ? 'Hasło musi mieć co najmniej 12 znaków.' : `Błąd: ${e.message}`));
  process.exit(1);
} finally { db.close(); process.exit(process.exitCode || 0); }
