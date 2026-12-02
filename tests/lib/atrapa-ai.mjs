// Atrapa API Anthropic (Messages) na 127.0.0.1 – do testów asystenta (plan 10.6: „ładunek do dostawcy AI”).
// Usługa dostaje ANTHROPIC_BASE_URL wskazujący tutaj (SDK Anthropic i zwykły fetch go honorują). Każde
// żądanie jest zapamiętywane w całości; odpowiedź to propozycja pozycji posiłku – jako tool_use, gdy żądanie
// ma narzędzia, inaczej jako tekst z JSON-em.
import http from 'node:http'

/** Minimalny poprawny obiekt wg JSON Schema (napisy → `tekst`, liczby → 100, enum → pierwszy, tablice → 1 element). */
export function wypelnij(sch, tekst = 'kurczak', url = null) {
  if (!sch || typeof sch !== 'object') return null
  if (sch.enum) return sch.enum[0]
  if ('const' in sch) return sch.const
  const typ = [].concat(sch.type || (sch.properties ? 'object' : 'string')).filter(t => t !== 'null')[0]
  if (sch.anyOf || sch.oneOf) return wypelnij((sch.anyOf || sch.oneOf).find(x => x.type !== 'null') || {}, tekst, url)
  if (typ === 'object') { const o = {}; for (const [k, v] of Object.entries(sch.properties || {})) if (!sch.required || sch.required.includes(k)) o[k] = url && /url|link|zrodlo|źródło|source/i.test(k) ? url : /gram|ilosc|ilość|qty/i.test(k) ? 60 : /kcal|energ/i.test(k) ? 410 : (v.type === 'number' || [].concat(v.anyOf || []).some(x => x.type === 'number')) && !/gram|ilosc/i.test(k) ? 10 : /ref|id$/i.test(k) && [].concat(v.type).includes('null') ? null : wypelnij(v, tekst, url); return o }
  if (typ === 'array') return [wypelnij(sch.items || {}, tekst, url)]
  if (typ === 'number' || typ === 'integer') return Math.max(sch.minimum ?? 0, Math.min(sch.maximum ?? 100, 100))
  if (typ === 'boolean') return false
  return tekst
}

// Wyszukiwanie w internecie (narzędzie serwerowe Claude „web_search_*”): gdy żądanie je ma, atrapa w jednej
// odpowiedzi „szuka” (server_tool_use + web_search_tool_result z adresem ATRAPA_URL), cytuje źródło i od razu
// woła narzędzie z propozycją, wypełniając pola url/zrodlo tym adresem.
export const ATRAPA_URL = 'https://przyklad.invalid/produkt/baton-h'

export async function atrapaAI(pozycje = [{ nazwa: 'kurczak', ilosc: 100, jednostka: 'g' }, { nazwa: 'ziemniaki', ilosc: 20, jednostka: 'g' }]) {
  const zadania = []
  const srv = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c
    let j = null; try { j = JSON.parse(b) } catch { /* nie JSON */ }
    zadania.push({ metoda: req.method, sciezka: req.url, naglowki: { ...req.headers, 'x-api-key': req.headers['x-api-key'] ? '<ukryty>' : undefined, authorization: req.headers.authorization ? '<ukryty>' : undefined }, cialo: b, json: j })
    if (!/\/v1\/messages/.test(req.url)) { res.writeHead(404); return res.end() }
    // Przebieg agentowy (narzędzia): najpierw narzędzie wyszukiwania (jeśli jest), potem narzędzie z propozycją
    // (ostatnie na liście); wejście budowane ze schematu narzędzia. Bez narzędzi – tekst z JSON-em.
    const wszystkie = j?.tools || []
    const web = wszystkie.find(t => /^web_search/.test(t.type || ''))
    const tools = wszystkie.filter(t => t !== web && t.input_schema)
    const byly = JSON.stringify(j?.messages || []).includes('tool_result')
    const szukaj = tools.find(t => /szukaj|search|find/i.test(t.name))
    const tool = !tools.length ? null : (!byly && szukaj) ? szukaj : tools.filter(t => t !== szukaj).at(-1) || tools[0]
    // Odwołanie do wyniku wyszukiwania (pole „ref”), jeśli aplikacja jakiś zwróciła.
    const ref = (/\\"ref\\":\\"([^"\\]+)\\"/.exec(JSON.stringify(j?.messages || [])) || [])[1] || null
    const podstawRef = o => { if (Array.isArray(o)) return o.map(podstawRef); if (o && typeof o === 'object') { for (const k of Object.keys(o)) o[k] = k === 'ref' ? ref : podstawRef(o[k]) } return o }
    const zInternetu = web && !byly && !JSON.stringify(j?.messages || []).includes('web_search_tool_result')
    let content = tool
      ? [{ type: 'tool_use', id: 'toolu_h_' + zadania.length, name: tool.name, input: tool === szukaj ? wypelnij(tool.input_schema, pozycje[0].nazwa) : podstawRef(wypelnij(tool.input_schema, pozycje[0].nazwa, web ? ATRAPA_URL : null)) }]
      : [{ type: 'text', text: JSON.stringify({ items: pozycje }) }]
    if (zInternetu) {
      const prop = tools.filter(t => t !== szukaj).at(-1)
      content = [
        { type: 'server_tool_use', id: 'srvtoolu_h_1', name: 'web_search', input: { query: pozycje[0].nazwa + ' wartości odżywcze' } },
        { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_h_1', content: [{ type: 'web_search_result', url: ATRAPA_URL, title: 'Baton H – wartości odżywcze', encrypted_content: 'atrapa', page_age: null }] },
        { type: 'text', text: 'Na stronie producenta: 410 kcal/100 g.', citations: [{ type: 'web_search_result_location', url: ATRAPA_URL, title: 'Baton H', encrypted_index: 'atrapa', cited_text: '410 kcal' }] },
        ...(prop ? [{ type: 'tool_use', id: 'toolu_h_web', name: prop.name, input: podstawRef(wypelnij(prop.input_schema, pozycje[0].nazwa, ATRAPA_URL)) }] : []),
      ]
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'request-id': 'req_h_atrapa' })
    res.end(JSON.stringify({ id: 'msg_h_atrapa', type: 'message', role: 'assistant', model: j?.model || 'claude-opus-5-5', content,
      stop_reason: content.some(c => c.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10, ...(zInternetu ? { server_tool_use: { web_search_requests: 1 } } : {}) } }))
  })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${srv.address().port}`, zadania, stop: () => new Promise(r => srv.close(r)) }
}
