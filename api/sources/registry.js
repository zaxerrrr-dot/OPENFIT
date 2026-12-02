// Rejestr źródeł (plan 3.5). Czyta katalog źródeł: <dir>/<id>/manifest.json + plik „zbudowany” albo adapter.
// Brak pliku/katalogu = brak źródła, bez błędu. Priorytety: manifest, nadpisane plikiem priorytetów
// (<dir>/priorytety.json, a bez niego api/config/priorytety.json). Zmiana manifestu, pliku źródła albo
// priorytetów → przeładowanie w locie (sprawdzane najwyżej co `checkMs`), bez restartu i bez ruszania dziennika.
//
// Interfejs źródła (to, co dostaje wyszukiwarka):
//   { id, nazwa, rodzaj, wersja, zbudowano, priorytet, licencja,
//     search(q, {limit}) → Product[], byBarcode(ean) → Product|null, get(id) → Product|null, count() }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCommonFile } from './built.js';
import { openAdapter } from './adapter.js';
import { normalizeName, normalizeEan } from './normalize.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PRIORITIES = path.join(HERE, '..', 'config', 'priorytety.json');
const ID = /^[a-z0-9_-]{1,32}$/;

const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const mtime = f => { try { const s = fs.statSync(f); return `${s.size}:${Math.floor(s.mtimeMs)}`; } catch { return '-'; } };

/** Wbudowane źródło „wlasne” – własne produkty KONTA (opts.userId; bez niego – nic). Zawsze na górze. */
export function customSource(db) {
  const rowTo = r => { const p = JSON.parse(r.data); return { src: 'wlasne', id: p.id, nazwa: p.nazwa, marka: p.marka ?? null, ean: p.ean ?? null, jednostka: p.jednostka || 'g', na100: p.na100, porcje: p.porcje || [], kompletnosc: 1, popularnosc: 0 }; };
  const qAll = db.prepare('SELECT data, name_norm FROM custom_products WHERE user_id = ? AND deleted = 0');
  const qEan = db.prepare('SELECT data FROM custom_products WHERE user_id = ? AND deleted = 0 AND ean = ? LIMIT 1');
  const qId = db.prepare('SELECT data FROM custom_products WHERE user_id = ? AND deleted = 0 AND id = ?');
  return {
    id: 'wlasne', nazwa: 'Własne produkty', rodzaj: 'wewnetrzne', widocznosc: 'all', wersja: null, zbudowano: null,
    licencja: { nazwa: 'Dane własne', url: null, atrybucja: null, uwagi: null },
    perUser: true,
    search(q, { limit = 20, userId } = {}) {
      const toks = normalizeName(q).split(' ').filter(Boolean);
      if (!toks.length || !userId) return [];
      return qAll.all(userId).filter(r => { const w = ` ${r.name_norm || ''}`; return toks.every(t => w.includes(' ' + t)); }).slice(0, limit).map(rowTo);
    },
    byBarcode(ean, { userId } = {}) { const e = normalizeEan(ean); const r = e && userId && qEan.get(userId, e); return r ? rowTo(r) : null; },
    get(id, { userId } = {}) { const r = userId && qId.get(userId, String(id)); return r ? rowTo(r) : null; },
    count: ({ userId } = {}) => (userId ? db.prepare('SELECT COUNT(*) n FROM custom_products WHERE user_id = ? AND deleted = 0').get(userId).n : null)
  };
}

export function createRegistry({ dir, db, prioritiesFile, checkMs = 5000, log = () => {} } = {}) {
  let sources = [];
  let sig = null;
  let checkedAt = 0;
  const builtin = db ? [customSource(db)] : [];

  const prioFile = () => (dir && fs.existsSync(path.join(dir, 'priorytety.json')) ? path.join(dir, 'priorytety.json') : (prioritiesFile || DEFAULT_PRIORITIES));

  function signature() {
    const parts = [mtime(prioFile())];
    if (dir && fs.existsSync(dir)) {
      for (const id of fs.readdirSync(dir).sort()) {
        const m = path.join(dir, id, 'manifest.json');
        if (!fs.existsSync(m)) continue;
        parts.push(id, mtime(m));
        try { const man = readJson(m); if (man.plik) parts.push(mtime(path.resolve(dir, id, man.plik))); } catch { parts.push('zly'); }
      }
    }
    return parts.join('|');
  }

  async function load() {
    const prio = (() => { try { return readJson(prioFile()); } catch { return {}; } })();
    const next = [];
    if (dir && fs.existsSync(dir)) {
      for (const id of fs.readdirSync(dir).sort()) {
        const sdir = path.join(dir, id);
        const mf = path.join(sdir, 'manifest.json');
        if (!fs.existsSync(mf)) continue;
        try {
          const man = readJson(mf);
          if (!ID.test(man.id || '') || man.id !== id) throw new Error('id manifestu musi być równe nazwie katalogu');
          const file = man.plik ? path.resolve(sdir, man.plik) : null;
          if (!file || !fs.existsSync(file)) { log(`źródło ${id}: brak pliku – pomijam`); continue; }
          let impl;
          if (man.rodzaj === 'zbudowane') impl = openCommonFile(file, id);
          else if (man.rodzaj === 'adapter') {
            if (!/^[a-z0-9_-]+$/.test(man.adapter || '')) throw new Error('brak/zły adapter');
            const mod = await import(path.join(HERE, 'adapters', `${man.adapter}.js`));
            impl = await openAdapter(man, sdir, mod);
          } else throw new Error(`nieznany rodzaj: ${man.rodzaj}`);
          // Widoczność źródła (manifest `widocznosc`): 'all' (domyślnie)
          // albo 'owner' (tylko konto właściciela – w wyszukiwarce, skanerze, karcie produktu i asystencie).
          // Adapter może dodać własny przełącznik (`widocznyDla`/`widocznosc()`, np. z <ID>_VISIBILITY) – wtedy
          // źródło jest widoczne tylko, gdy pozwalają OBA (manifest i adapter).
          const { widocznosc: implWid, ...rest } = impl;
          next.push({
            id, nazwa: man.nazwa || id, rodzaj: man.rodzaj, wersja: man.wersja ?? null, zbudowano: man.zbudowano ?? null,
            licencja: man.licencja ?? null, priorytet: Number(prio[id] ?? man.priorytet ?? 0), ...rest,
            widocznoscManifestu: man.widocznosc === 'owner' ? 'owner' : 'all', widocznoscAdaptera: implWid
          });
        } catch (e) { log(`źródło ${id}: ${e.message} – pomijam`); }
      }
    }
    for (const b of builtin) next.push({ ...b, priorytet: Number(prio[b.id] ?? 1000) });
    next.sort((a, b) => b.priorytet - a.priorytet);
    for (const old of sources) if (!next.includes(old)) { try { old.close?.(); } catch { /* już zamknięte */ } }
    sources = next;
  }

  async function refresh(force = false) {
    const t = Date.now();
    if (!force && t - checkedAt < checkMs) return;
    checkedAt = t;
    const s = signature();
    if (force || s !== sig) { sig = s; await load(); }
  }

  // Widoczność źródła dla konta: `viewer` = { id, owner, admin } (konto z sesji). Bez viewer = konto obce (bezpieczny domyślny).
  const widocznoscOf = s => {
    if (s.widocznoscManifestu === 'owner') return 'owner';
    const a = typeof s.widocznoscAdaptera === 'function' ? s.widocznoscAdaptera() : s.widocznoscAdaptera;
    return a === 'owner' ? 'owner' : (s.widocznosc === 'owner' ? 'owner' : 'all');
  };
  const visible = viewer => s => {
    if (widocznoscOf(s) === 'owner' && !(viewer?.owner === true || viewer?.owner === 1)) return false;
    return typeof s.widocznyDla === 'function' ? s.widocznyDla(viewer) : true;
  };

  return {
    refresh,
    /** Źródła wg priorytetu (malejąco), WIDOCZNE dla konta `viewer`. Bez viewer: bez źródeł z widocznością 'owner'. */
    async list(viewer) { await refresh(); return sources.filter(visible(viewer)); },
    async get(id, viewer) { await refresh(); return sources.filter(visible(viewer)).find(s => s.id === id) || null; },
    info: viewer => sources.filter(visible(viewer)).map(s => ({ id: s.id, nazwa: s.nazwa, rodzaj: s.rodzaj, wersja: s.wersja, zbudowano: s.zbudowano, priorytet: s.priorytet, dostepne: true,
      rekordow: (() => { try { return s.count({ userId: viewer?.id }); } catch { return null; } })(), licencja: s.licencja, widocznosc: widocznoscOf(s) }))
  };
}

/**
 * Wyszukiwanie łączone w locie – WERSJA PODSTAWOWA (A). `user` = konto z sesji ({ id, owner }): własne produkty
 * tylko tego konta, źródła z `widocznosc: 'owner'` tylko dla właściciela. Bez `user` – jak konto obce. Agent B podmienia ranking/deduplikację
 * (plan 3.6) we własnym module; ten kształt odpowiedzi jest kontraktem.
 */
export async function searchAll(registry, q, { limit = 20, user: u = null, viewer = null } = {}) {
  const user = u ?? viewer; // `user` (A) albo `viewer` (P) – ten sam widz konta
  const out = [];
  const seenEan = new Map();
  for (const s of await registry.list(user)) {
    let rows = [];
    try { rows = s.search(q, { limit, viewer: user, userId: user?.id }); } catch { rows = []; }
    for (const p of rows) {
      const { _score, ...rec } = p;
      if (rec.ean && seenEan.has(rec.ean)) { const w = seenEan.get(rec.ean); (w.inneZrodla ||= []).push({ src: rec.src, id: rec.id }); continue; }
      if (rec.ean) seenEan.set(rec.ean, rec);
      out.push(rec);
    }
  }
  return out.slice(0, limit);
}

export async function barcodeAll(registry, ean, { user: u = null, viewer = null } = {}) {
  const user = u ?? viewer;
  for (const s of await registry.list(user)) { const p = s.byBarcode(ean, { viewer: user, userId: user?.id }); if (p) return p; }
  return null;
}
