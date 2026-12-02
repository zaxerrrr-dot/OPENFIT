// Łącznik (MCP) do aplikacji Claude i ChatGPT – dwa ekrany, logika po stronie serwera: agent M.
//  1) Więcej → „Połącz z Claude / ChatGPT”: adres łącznika do skopiowania, kroki dla obu aplikacji,
//     lista podłączonych aplikacji z datą i „Odłącz”.
//  2) Zgoda OAuth („Claude chce dostęp do twojego dziennika…”): osobny ekran w stylu logowania, na który
//     serwer kieruje z /oauth/authorize (#/zgoda/<id>). Bez sesji najpierw logowanie, potem zgoda.
// Interfejs z serwerem: trasy łącznika M (kontrakt 2.2.0) – tłumaczenie odpowiedzi w lib/api.js.
// Serwer kieruje zgodę na <BASE>/polacz.html?r=<id> (ekran M); #/zgoda/<id> działa tymi samymi trasami.
import { useEffect, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, PageHeader, Segmented, Notice, Confirm, SkeletonRows, EmptyState } from '../components/ui.jsx'
import { BrandMark } from '../components/Brand.jsx'
import { useStore } from '../store.js'
import { api } from '../lib/api.js'
import { APP } from '../lib/config.js'
import { back, go } from '../lib/router.js'
import { dateTime } from '../lib/dates.js'
import { t, rich } from '../i18n/index.js'

const when = iso => (iso ? dateTime(iso) : t('common.notYet'))
// adres łącznika, gdy serwer go nie poda: <adres aplikacji>/mcp
const fallbackUrl = () => { try { return new URL(import.meta.env.BASE_URL || './', location.href).href.replace(/\/$/, '') + '/mcp' } catch { return '' } }
// Zakresy dostępu w języku interfejsu; nieznany zakres pokazujemy dosłownie, żeby nic nie przeszło po cichu.
const SCOPES = {
  'fit:read': ['book', () => t('connector.scope.fitRead')],
  'fit:write': ['pencil', () => t('connector.scope.fitWrite')],
  'offline_access': ['clock', () => t('connector.scope.offline')],
  'diary:write': ['pencil', () => t('connector.scope.diaryWrite')],
  'diary:read': ['book', () => t('connector.scope.diaryRead')],
  'products:read': ['magnifier', () => t('connector.scope.productsRead')],
  'targets:read': ['target', () => t('connector.scope.targetsRead')],
  'recipes:read': ['fork', () => t('connector.scope.recipesRead')],
  'readings:read': ['scale', () => t('connector.scope.readingsRead')]
}
const scopeRow = s => (SCOPES[s] ? [SCOPES[s][0], SCOPES[s][1]()] : ['info', t('connector.scope.unknown', { scope: s })])
const APPS = [{ id: 'claude', name: 'Claude' }, { id: 'chatgpt', name: 'ChatGPT' }]
// kroki jako funkcje – tekst w języku z chwili rysowania; <b>…</b> w słowniku
const STEPS = {
  claude: () => [
    rich('connector.steps.claude.1'),
    rich('connector.steps.claude.2', { app: APP.name }),
    rich('connector.steps.claude.3', { app: APP.name }),
    rich('connector.steps.claude.4')
  ],
  chatgpt: () => [
    rich('connector.steps.chatgpt.1'),
    rich('connector.steps.chatgpt.2', { app: APP.name }),
    rich('connector.steps.chatgpt.3', { app: APP.name }),
    rich('connector.steps.chatgpt.4', { app: APP.name })
  ]
}
const appName = c => c.name || c.clientName || c.app || t('common.app')

export function ConnectAI() {
  const st = useStore()
  const [info, setInfo] = useState(null)
  const [err, setErr] = useState(null)
  const [app, setApp] = useState('claude')
  const [revoke, setRevoke] = useState(null)
  const load = () => api.connector().then(r => { setInfo(r || {}); setErr(null) }).catch(e => { setInfo({ clients: [] }); setErr(e.offline ? { kind: 'off', text: t('connector.err.offline') } : e.status === 404 || e.status === 501 ? { kind: 'info', text: t('connector.err.notEnabled') } : { kind: 'bad', text: t('connector.err.load') }) })
  useEffect(() => { load() }, [])
  const url = (info && info.url) || fallbackUrl()
  const clients = (info && (info.clients || info.items)) || []
  const off = info && info.enabled === false
  const copy = async () => { try { await navigator.clipboard.writeText(url); st.showToast(t('connector.copied')) } catch { st.showToast(t('connector.copyFailed')) } }
  return <div className="page narrow connector">
    <PageHeader title="Claude / ChatGPT" onBack={() => back('/wiecej')} />
    <div className="hero"><span className="hero-i"><Icon name="chat" /><Icon name="link" /><Icon name="fork" /></span>
      <h2>{t('connector.hero.title')}</h2>
      <p>{t('connector.hero.text', { app: APP.name })}</p></div>
    {err && <Notice kind={err.kind}>{err.text}</Notice>}
    {off && !err && <Notice kind="info">{t('connector.off')}</Notice>}

    <section className="card" aria-label={t('connector.url')}>
      <span className="numf-l">{t('connector.url')}</span>
      <div className="urlbox"><code>{url}</code></div>
      <Button variant="primary" icon="copy" onClick={copy}>{t('connector.copy')}</Button>
      <p className="muted small" style={{ marginTop: 10 }}>{t('connector.url.hint')}</p>
    </section>

    <h2 className="sect-t" style={{ marginTop: 20 }}>{t('connector.steps.title')}</h2>
    <Segmented options={APPS} value={app} onChange={setApp} label={t('common.app')} className="page-seg" />
    <section className="card"><ol className="steps first">{STEPS[app]().map((x, i) => <li key={i}><span>{x}</span></li>)}</ol>
      <p className="muted small" style={{ marginTop: 14 }}>{t('connector.steps.note', { name: app === 'chatgpt' ? 'ChatGPT' : 'Claude' })}</p></section>

    <div className="facts">
      <div className="fact yes"><Icon name="checkCircle" /><div><b>{t('connector.can')}</b><span>{t('connector.can.text')}</span></div></div>
      <div className="fact no"><Icon name="lock" /><div><b>{t('connector.cannot')}</b><span>{t('connector.cannot.text')}</span></div></div>
    </div>
    <p className="disclosure"><Icon name="shield" />{t('connector.disclosure')}</p>

    <h2 className="sect-t" style={{ marginTop: 24 }}>{t('connector.clients.title')}</h2>
    {info === null ? <SkeletonRows n={1} /> : clients.length ? <><div className="sect-b">
      {clients.map(c => <div key={c.id} className="lrow">
        <span className="lrow-i" style={{ '--tint': 'var(--orange)' }}><Icon name="chat" /></span>
        <span className="lrow-m"><span className="lrow-t">{appName(c)}</span>
          <span className="lrow-s">{t('connector.client.line', { created: when(c.created), used: when(c.lastUsed) })}{c.expires ? t('connector.client.expires', { date: when(c.expires) }) : ''}</span>
          {(c.scopes || []).length > 0 && <span className="lrow-s">{c.scopes.includes('fit:write') || c.scopes.includes('diary:write') ? t('connector.client.write') : t('connector.client.readOnly')}</span>}</span>
        <Button variant="danger" size="sm" onClick={() => setRevoke(c)}>{t('connector.disconnect')}</Button>
      </div>)}</div>
      {clients.length > 1 && <div style={{ marginTop: 12 }}><Button variant="danger" onClick={() => setRevoke({ all: true })}>{t('connector.disconnectAll')}</Button></div>}</>
      : <EmptyState compact icon="plug" title={t('connector.empty.title')} text={t('connector.empty.text')} />}
    {revoke && <Confirm title={revoke.all ? t('connector.revoke.titleAll') : t('connector.revoke.title', { name: appName(revoke) })} confirm={t('connector.disconnect')} text={revoke.all ? t('connector.revoke.textAll') : t('connector.revoke.text')}
      onConfirm={async () => { try { if (revoke.all) await api.connectorRevokeAll(); else await api.connectorRevoke(revoke.id); st.showToast(revoke.all ? t('connector.revoke.doneAll') : t('connector.revoke.done')) } catch { st.showToast(t('connector.revoke.failed')) } load() }} onClose={() => setRevoke(null)} />}
  </div>
}

// Ekran zgody. Stany: ładowanie, prośba (Zezwól / Odmów), wysyłanie, nieważna lub wygasła prośba, brak sieci.
export function Consent({ id }) {
  const me = useStore(s => s.me)
  const logout = useStore(s => s.logout)
  const [rq, setRq] = useState(null)
  const [state, setState] = useState('loading')   // loading | ask | busy | gone | offline | done
  const [err, setErr] = useState(null)
  const load = () => { setState('loading'); api.consentGet(id).then(r => { setRq(r); setState('ask') }).catch(e => setState(e.offline ? 'offline' : 'gone')) }
  useEffect(() => { load() }, [id])   // eslint-disable-line react-hooks/exhaustive-deps
  const decide = async allow => {
    setState('busy'); setErr(null)
    try {
      const r = await api.consentDecide(id, allow)
      const to = r && (r.redirect || r.redirectTo)
      if (to) { setState('done'); location.assign(to) } else { setState('done') }
    } catch (e) { setErr(e.offline ? t('connector.consent.err.offline') : e.text || t('connector.consent.err.save')); setState(e.offline ? 'ask' : 'gone') }
  }
  const client = rq && (rq.client || {})
  const name = (client && (client.name || client.clientName)) || t('common.app')
  const scopes = (rq && rq.scopes) || []
  const host = rq && (rq.redirectHost || (() => { try { return new URL(rq.redirectUri).host } catch { return null } })())
  return <main className="login consent">
    <div className="login-box">
      <div className="consent-pair" aria-hidden="true"><span className="consent-app"><Icon name="chat" /></span><Icon name="link" /><BrandMark size={56} /></div>
      {state === 'loading' && <div className="spin big" role="status" aria-label={t('connector.consent.checking')} />}
      {state === 'offline' && <><h1 className="consent-t">{t('connector.consent.offline.title')}</h1><Notice kind="off">{t('connector.consent.offline.text')}</Notice><Button variant="primary" onClick={load}>{t('connector.consent.retry')}</Button></>}
      {state === 'gone' && <><h1 className="consent-t">{t('connector.consent.gone.title')}</h1>
        <p className="login-sub">{err || t('connector.consent.gone.text')}</p>
        <Button variant="tinted" onClick={() => go('/', { replace: true })}>{t('connector.consent.goApp', { app: APP.name })}</Button></>}
      {state === 'done' && <><h1 className="consent-t">{t('common.done')}</h1><p className="login-sub">{t('connector.consent.done.text', { name })}</p></>}
      {(state === 'ask' || state === 'busy') && <>
        <h1 className="consent-t">{t('connector.consent.title', { name, app: APP.name })}</h1>
        <p className="login-sub">{rich('connector.consent.signedAs', { name: me?.name || t('connector.consent.you') }, { b: (x, i) => <b key={i} className="strong">{x}</b>, a: (x, i) => <button key={i} type="button" className="linklike" onClick={() => logout()}>{x}</button> })}</p>
        <section className="card consent-card" aria-label={t('connector.consent.scope.aria')}>
          <span className="numf-l">{t('connector.consent.will')}</span>
          <ul className="scopes">{scopes.map(s => { const [icon, text] = scopeRow(s); return <li key={s}><Icon name={icon} /><span>{text}</span></li> })}
            {!scopes.length && <li><Icon name="info" /><span>{t('connector.consent.noScope')}</span></li>}</ul>
          <span className="numf-l" style={{ marginTop: 12 }}>{t('connector.consent.wont')}</span>
          <ul className="scopes no"><li><Icon name="lock" /><span>{t('connector.consent.wont.account')}</span></li><li><Icon name="lock" /><span>{t('connector.consent.wont.others')}</span></li></ul>
        </section>
        {host && <p className="consent-host"><Icon name="globe" />{rich('connector.consent.returnTo', { host })}</p>}
        {rq && rq.loopback && <Notice kind="bad">{t('connector.consent.loopback')}</Notice>}
        {client && client.verified === false && <Notice kind="bad">{t('connector.consent.unverified')}</Notice>}
        {err && <Notice kind="bad">{err}</Notice>}
        <div className="stack consent-acts">
          <Button variant="primary" busy={state === 'busy'} onClick={() => decide(true)}>{t('connector.consent.allow')}</Button>
          <Button variant="ghost" className="dim" disabled={state === 'busy'} onClick={() => decide(false)}>{t('connector.consent.deny')}</Button>
        </div>
        <p className="login-foot"><Icon name="shield" />{t('connector.consent.foot')}</p>
      </>}
    </div>
  </main>
}
