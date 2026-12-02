// Podsłuch ruchu wychodzącego usługi w testach (plan 10.6: „zapytania wychodzące – dozwolone tylko API OFF
// z samym kodem i dostawca AI z tekstem właściciela”). Ładowany do procesu serwera przez
//   NODE_OPTIONS="--import /…/tests/lib/podsluch.mjs"  HFIT_PODSLUCH=/tmp/…/ruch.jsonl
// Zapisuje każde połączenie/żądanie poza 127.0.0.1/::1 (fetch: URL, metoda, nagłówki bez wartości sekretów,
// treść; net/tls: host i port) do pliku JSONL w katalogu tymczasowym testu (nigdy w repo).
// Tryb HFIT_PODSLUCH_TRYB=blokuj (domyślny): ruch zewnętrzny jest zatrzymywany (fetch → 404 syntetyczne),
// więc testy nie zależą od internetu i nic realnie nie wychodzi. Adresy z HFIT_PODSLUCH_PRZEPUSC (lista
// prefiksów URL, np. atrapa dostawcy AI na 127.0.0.1) są przepuszczane.
import fs from 'node:fs'
import net from 'node:net'
import tls from 'node:tls'

const PLIK = process.env.HFIT_PODSLUCH
const BLOKUJ = (process.env.HFIT_PODSLUCH_TRYB || 'blokuj') === 'blokuj'
const lokalny = h => !h || h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' || /^127\./.test(h)
const zapisz = o => { if (PLIK) try { fs.appendFileSync(PLIK, JSON.stringify({ t: Date.now(), ...o }) + '\n') } catch { /* nie przerywamy */ } }
const naglowkiBezSekretow = h => {
  const out = {}
  try { for (const [k, v] of new Headers(h || {})) out[k] = /authorization|x-api-key|cookie/i.test(k) ? `<${String(v).length} znaków>` : v } catch { /* inne */ }
  return out
}

if (PLIK) {
  zapisz({ rodzaj: 'start', pid: process.pid })
  const oryg = globalThis.fetch
  globalThis.fetch = async function (wejscie, init = {}) {
    const url = new URL(typeof wejscie === 'string' ? wejscie : wejscie.url || String(wejscie))
    if (lokalny(url.hostname)) {
      // Lokalny (np. atrapa dostawcy AI na 127.0.0.1) – też zapisujemy treść, bo to „ładunek do dostawcy”.
      let tresc = init.body
      if (tresc && typeof tresc !== 'string') try { tresc = Buffer.from(tresc).toString('utf8') } catch { tresc = '<binarne>' }
      zapisz({ rodzaj: 'fetch-lokalny', url: url.href, metoda: init.method || 'GET', naglowki: naglowkiBezSekretow(init.headers), tresc: tresc ?? null })
      return oryg.call(this, wejscie, init)
    }
    let tresc = init.body
    if (tresc && typeof tresc !== 'string') try { tresc = Buffer.from(tresc).toString('utf8') } catch { tresc = '<binarne>' }
    zapisz({ rodzaj: 'fetch', url: url.href, metoda: init.method || 'GET', naglowki: naglowkiBezSekretow(init.headers), tresc: tresc ?? null })
    if (BLOKUJ) return new Response(JSON.stringify({ status: 0, status_verbose: 'product not found (podsłuch H)' }), { status: 404, headers: { 'Content-Type': 'application/json' } })
    return oryg.call(this, wejscie, init)
  }
  for (const [mod, nazwa] of [[net, 'net'], [tls, 'tls']]) {
    const o = mod.connect
    mod.connect = mod.createConnection = function (...a) {
      const opt = typeof a[0] === 'object' ? a[0] : { port: a[0], host: typeof a[1] === 'string' ? a[1] : 'localhost' }
      const host = opt.host || opt.servername || 'localhost'
      if (!opt.path && !lokalny(host)) {
        zapisz({ rodzaj: nazwa, host, port: opt.port })
        if (BLOKUJ) { const s = new net.Socket(); process.nextTick(() => s.destroy(new Error('podsłuch H: ruch zewnętrzny zablokowany'))); return s }
      }
      return o.apply(this, a)
    }
  }
}
