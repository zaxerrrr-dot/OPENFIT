// asystent może sam szukać w internecie (web search Claude), gdy produktu nie ma w bazie.
// Na atrapie Anthropic (lib/atrapa-ai.mjs – server_tool_use + web_search_tool_result z adresem ATRAPA_URL):
//  - pozycja z internetu ma etykietę „z internetu” i URL źródła,
//  - nic nie trafia do dziennika bez zatwierdzenia,
//  - koszt wyszukiwania liczy się do limitu (licznik użycia rośnie),
//  - do dostawcy nie idą dane z baz-adapterów ani dane kont; narzędzie web search ma ograniczoną liczbę użyć.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { uruchom, klient, dzis } from '../lib/serwer.mjs'
import { atrapaAI, ATRAPA_URL } from '../lib/atrapa-ai.mjs'
import { nowyZnacznik } from '../lib/znacznik.mjs'

const Z = nowyZnacznik('I')
const D = dzis()
let S, AI, W, dostepny = true
before(async () => {
  AI = await atrapaAI([{ nazwa: 'baton proteinowy H', ilosc: 60, jednostka: 'g' }])
  S = await uruchom({ znacznik: Z, env: { ANTHROPIC_BASE_URL: AI.url, ANTHROPIC_API_KEY: 'sk-ant-test-klucz-atrapa-i-000000000000', FIT_AI_WEB_SEARCH: '1' } })
  W = klient(S.url); await W.zaloguj(S.haslo)
  const c = await W.req('PUT', '/api/assistant/config', { enabled: true, dailyLimit: 50, webSearch: true })
  if ([404, 501].includes(c.status)) dostepny = false
})
after(async () => { await S?.stop(); await AI?.stop() })

const zWeb = () => AI.zadania.filter(z => (z.json?.tools || []).some(t => /^web_search/.test(t.type || '')))

test('produkt spoza bazy: pozycja z etykietą „z internetu” i URL źródła; bez zatwierdzenia nic w dzienniku', async t => {
  if (!dostepny) return t.skip('asystent niedostępny')
  const wpisy = async () => JSON.stringify((await W.req('GET', '/api/diary?from=' + D + '&to=' + D)).json?.items || [])
  const dziennikPrzed = await wpisy()
  const uzyciePrzed = (await W.req('GET', '/api/assistant/config')).json || {}
  const r = await W.req('POST', '/api/assistant/parse-meal', { text: 'zjadłem baton proteinowy H 60 g', date: D, meal: 'przekaska' })
  if (!zWeb().length) return t.skip('asystent nie wysyła narzędzia web_search (funkcja F jeszcze nie scalona) – status ' + r.status)
  assert.equal(r.status, 200, 'parse-meal z wyszukiwaniem: ' + r.status + ' ' + r.tekst.slice(0, 200))
  assert.ok(r.tekst.includes(ATRAPA_URL), 'brak URL źródła z internetu w odpowiedzi')
  assert.match(r.tekst, /internet|\bweb\b|zInternetu|z_internetu/i, 'brak etykiety „z internetu”')
  const poz = (r.json.items || []).find(i => JSON.stringify(i).includes(ATRAPA_URL))
  assert.ok(poz, 'URL nie jest przypisany do pozycji')
  assert.ok(poz.szacunek === true || /internet/i.test(JSON.stringify(poz)), 'pozycja z internetu nie jest oznaczona (szacunek/źródło)')
  assert.equal(await wpisy(), dziennikPrzed, 'asystent zapisał do dziennika bez zatwierdzenia')
  const uzyciePo = (await W.req('GET', '/api/assistant/config')).json || {}
  assert.ok((uzyciePo.usedToday ?? 0) > (uzyciePrzed.usedToday ?? 0), 'zużycie nie wzrosło')
  // Liczniki zużycia: `usage.webSearches` i `usage.usd` (F) – wyszukiwanie ma się w nich pojawić.
  const ua = uzyciePrzed.usage || {}, ub = uzyciePo.usage || {}
  if ('webSearches' in ub) assert.ok(ub.webSearches > (ua.webSearches ?? 0), 'wyszukiwanie nie doliczone do usage.webSearches')
  if ('usd' in ub) assert.ok(ub.usd > (ua.usd ?? 0), 'koszt (usage.usd) nie wzrósł')
})

test('limit dzienny obejmuje wyszukiwania w internecie (po wyczerpaniu → 429, bez wywołania dostawcy)', async t => {
  if (!dostepny || !zWeb().length) return t.skip('brak wyszukiwania w internecie')
  await W.req('PUT', '/api/assistant/config', { dailyLimit: (await W.req('GET', '/api/assistant/config')).json.usedToday })
  const n = AI.zadania.length
  const r = await W.req('POST', '/api/assistant/parse-meal', { text: 'zjadłem baton proteinowy H 60 g', date: D, meal: 'przekaska' })
  assert.equal(r.status, 429, 'po wyczerpaniu limitu: ' + r.status)
  assert.equal(AI.zadania.length, n, 'dostawca wywołany mimo wyczerpanego limitu')
  await W.req('PUT', '/api/assistant/config', { dailyLimit: 50 })
})

test('ładunek z web search: bez danych konta (e-mail, login, tokeny)', async t => {
  if (!dostepny || !zWeb().length) return t.skip('brak wyszukiwania w internecie')
  for (const z of zWeb()) {
    assert.ok(!/@example\.invalid|hfs_|on_[A-Za-z0-9]{16}/.test(z.cialo), 'dane konta/tokeny w ładunku')
    const web = z.json.tools.find(t => /^web_search/.test(t.type))
    assert.ok(web.max_uses == null || web.max_uses <= 5, 'brak rozsądnego max_uses dla web search: ' + web.max_uses)
  }
})
