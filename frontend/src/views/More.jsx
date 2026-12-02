// Więcej: cele, połączenia (Habcore Gym, Apple Zdrowie), asystent, źródła danych, dane i kopia,
// wygląd, konto. Każda podstrona to osobna trasa (#/wiecej/…), więc „Wróć” działa jak w systemie.
import { useEffect, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, PageHeader, Section, Row, Switch, Segmented, Notice, Confirm, SkeletonRows, EmptyState, NumberField, Sheet } from '../components/ui.jsx'
import { BrandLockup } from '../components/Brand.jsx'
import { useStore, pendingCount, targetOn, live, profileOf, proposalFor } from '../store.js'
import { api } from '../lib/api.js'
import { THEMES, getTheme, setTheme } from '../lib/theme.js'
import { nativeHealth, onNativeChange, isNative } from '../lib/platform.js'
import { num, count } from '../lib/format.js'
import { today, dateTime, timeShort } from '../lib/dates.js'
import { go, back } from '../lib/router.js'
import { APP, gymEnabled, accountsEnabled, connectorEnabled } from '../lib/config.js'
import { LANGS, useLang, t, rich } from '../i18n/index.js'
import { PasswordInput, authError } from './Login.jsx'

const ZMIANA = 'more.n.change'
const fmtTime = iso => (iso ? dateTime(iso) : t('common.notYet'))
const ERRS = e => (e.offline ? { kind: 'off', text: t('more.err.offline') } : e.status === 501 ? { kind: 'info', text: t('more.err.building') } : { kind: 'bad', text: t('more.err.generic') })
const exportName = () => `${APP.name.toLowerCase()}-${t('more.data.exportFile')}-${today()}.json`

export default function More() {
  const st = useStore()
  const pending = useStore(pendingCount)
  const tg = targetOn(st, today())
  const profil = profileOf(st), propozycja = proposalFor(st)
  const [theme, setT] = useState(getTheme())
  const lang = useLang()
  const [out, setOut] = useState(false)
  return <div className="page narrow more">
    <PageHeader title={t('common.tab.more')} />
    <Section>
      <Row icon="person" tint="var(--teal)" title={t('more.profile.title')} subtitle={profil ? (propozycja ? t('more.profile.summary', { goal: profil.cel === 'schudnac' ? t('more.profile.goal.lose') : profil.cel === 'przytyc' ? t('more.profile.goal.gain') : t('more.profile.goal.keep'), kcal: num(propozycja.tdee) }) : t('more.profile.finish')) : t('more.profile.start')} chevron onClick={() => go('/profil')} />
      <Row icon="target" title={t('more.goals.title')} subtitle={tg ? `${num(tg.kcal)} kcal · ${t('common.short.bialko')} ${num(tg.bialko)} · ${t('common.short.tluszcz')} ${num(tg.tluszcz)} · ${t('common.short.wegle')} ${num(tg.wegle)}` : t('more.goals.empty')} chevron onClick={() => go('/cele')} />
      <Row icon="pencil" tint="var(--indigo)" title={t('more.myFoods')} value={live(st.custom).length || null} chevron onClick={() => go('/przepisy/wlasne')} />
    </Section>
    <Section title={t('more.connections')}>
      {gymEnabled(st.me) && <Row icon="dumbbell" title={t('gym.connect', { sister: APP.sister })} subtitle={t('gym.rowSub')} chevron onClick={() => go('/wiecej/gym')} />}
      {connectorEnabled(st.me) && <Row icon="chat" tint="var(--orange)" title={t('more.connector.title')} subtitle={t('more.connector.sub')} chevron onClick={() => go('/wiecej/lacznik')} />}
      <Row icon="heart" tint="var(--pink)" title={t('health.title')} subtitle={t('health.rowSub')} chevron onClick={() => go('/wiecej/zdrowie')} />
      <Row icon="sparkles" tint="var(--purple)" title={t('more.ai.title')} subtitle={t('more.ai.rowSub')} chevron onClick={() => go('/wiecej/asystent')} />
    </Section>
    <Section title={t('more.data.section')}>
      <Row icon="database" tint="var(--teal)" title={t('more.sources.title')} subtitle={t('more.sources.rowSub')} chevron onClick={() => go('/wiecej/zrodla')} />
      <Row icon="download" tint="var(--blue)" title={t('more.data.title')} subtitle={pending ? t('more.pendingSend', { changes: count(pending, ZMIANA) }) : t('more.data.rowSub')} chevron onClick={() => go('/wiecej/dane')} />
    </Section>
    <Section title={t('more.look.title')} footer={t('more.look.footer')}>
      <div className="lrow"><span className="lrow-i" style={{ '--tint': 'var(--grey)' }}><Icon name="palette" /></span><span className="lrow-m"><span className="lrow-t">{t('more.look.theme')}</span></span>
        <Segmented className="seg-inline" options={THEMES} value={theme} onChange={v => { setTheme(v); setT(v) }} label={t('more.look.theme')} /></div>
      <div className="lrow"><span className="lrow-i" style={{ '--tint': 'var(--grey)' }}><Icon name="globe" /></span><span className="lrow-m"><span className="lrow-t">{t('common.language')}</span></span>
        <Segmented className="seg-inline" options={LANGS} value={lang} onChange={id => useStore.getState().setLanguage(id)} label={t('common.language')} /></div>
    </Section>
    <Section title={t('more.account.title')} footer={t('more.account.footer')}>
      <Row icon="person" tint="var(--grey)" title={st.me?.name || t('more.account.owner')} subtitle={st.me ? t('more.account.summary', { sessions: st.me.sessions, passkeys: st.me.passkeys }) : t('more.account.rowSub')} chevron onClick={() => go('/wiecej/konto')} />
      {st.me?.admin && <Row icon="shield" tint="var(--indigo)" title={t('admin.title')} subtitle={t('admin.rowSub')} chevron onClick={() => go('/wiecej/admin')} />}
      <Row icon="signOut" tint="var(--red)" title={t('more.signOut')} danger onClick={() => setOut(true)} />
    </Section>
    <div className="about"><BrandLockup size={30} /><p>{t('more.about', { app: APP.name, sister: APP.sister })}{st.me?.contract ? t('more.about.contract', { v: st.me.contract }) : ''}{api.mock ? t('more.about.mock') : ''}</p></div>
    {out && <Confirm title={t('more.signOut.title')} confirm={t('more.signOut')}
      text={pending ? t('more.signOut.pendingWarn', { changes: count(pending, ZMIANA) }) : t('more.signOut.text')}
      onConfirm={() => st.logout()} onClose={() => setOut(false)} />}
  </div>
}

// ---- Połącz z Habcore Gym (logika po stronie serwera: agent E) ----
// Adres tej instancji, który wpisuje się w Gym (Gym dokleja do niego /api/v1/integration/...).
const publicUrl = () => { try { return new URL(import.meta.env?.BASE_URL || '/', location.origin).href.replace(/\/+$/, '') } catch { return '' } }
export function ConnectGym() {
  const st = useStore()
  const [code, setCode] = useState(null)
  const [left, setLeft] = useState(0)
  const [busy, setBusy] = useState(false)
  const [tokens, setTokens] = useState(null)
  const [err, setErr] = useState(null)
  const [revoke, setRevoke] = useState(null)
  const load = () => api.tokens().then(r => { setTokens(r.items || []); setErr(null) }).catch(e => { setTokens([]); setErr(ERRS(e)) })
  useEffect(() => { load() }, [])
  useEffect(() => {
    if (!code) return
    const tick = () => { const s = Math.max(0, Math.round((code.expiresAt - Date.now()) / 1000)); setLeft(s); if (!s) { setCode(null); load() } }
    tick(); const iv = setInterval(tick, 1000); const p = setInterval(load, 5000)
    return () => { clearInterval(iv); clearInterval(p) }
  }, [code])
  const gen = async () => { setBusy(true); try { setCode(await api.pairCode()); setErr(null) } catch (e) { setErr(ERRS(e)) } setBusy(false) }
  const copy = async () => { try { await navigator.clipboard.writeText(code.code); st.showToast(t('gym.code.copied')) } catch { st.showToast(t('gym.code.copyFailed')) } }
  return <div className="page narrow connect">
    <PageHeader title={APP.sister} onBack={() => back('/wiecej')} />
    <div className="hero">
      <span className="hero-i"><Icon name="dumbbell" /><Icon name="link" /><Icon name="fork" /></span>
      <h2>{t('gym.connect', { sister: APP.sister })}</h2>
      <p>{t('gym.lead', { sister: APP.sister })}</p>
    </div>
    <div className="facts">
      <div className="fact yes"><Icon name="checkCircle" /><div><b>{t('gym.sent.title')}</b><span>{t('gym.sent.text')}</span></div></div>
      <div className="fact no"><Icon name="lock" /><div><b>{t('gym.kept.title')}</b><span>{t('gym.kept.text', { sister: APP.sister })}</span></div></div>
    </div>
    {err && <Notice kind={err.kind}>{err.text}</Notice>}
    {code ? <section className="card pair" aria-live="polite">
      <span className="numf-l">{t('gym.code.label')}</span>
      <div className="pair-code" aria-label={t('gym.code.aria', { code: code.code.split('').join(' ') })}>{code.code.slice(0, 4)}<i />{code.code.slice(4)}</div>
      <div className="pair-left"><Icon name="clock" />{t('gym.code.left', { time: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}</div>
      <div className="pair-bar"><i style={{ width: Math.min(100, left / 6) + '%' }} /></div>
      <Button variant="tinted" icon="copy" onClick={copy}>{t('gym.code.copy')}</Button>
      <ol className="steps">
        <li><span>{rich('gym.step1', { sister: APP.sister, app: APP.name })}</span></li>
        <li><span>{rich('gym.step2', { url: publicUrl() }, { url: (x, i) => <b key={i} className="pair-url">{x}</b> })}</span></li>
        <li><span>{t('gym.step3')}</span></li>
      </ol>
    </section> : <Button variant="primary" icon="link" onClick={gen} busy={busy}>{t('gym.generate')}</Button>}

    <h2 className="sect-t" style={{ marginTop: 24 }}>{t('gym.connected.title')}</h2>
    {tokens === null ? <SkeletonRows n={1} /> : tokens.length ? <div className="sect-b">
      {tokens.map(tok => <div key={tok.id} className="lrow">
        <span className="lrow-i"><Icon name="dumbbell" /></span>
        <span className="lrow-m"><span className="lrow-t">{tok.app === 'opengym' ? APP.sister : tok.app}<span className="tok-hint">…{tok.hint}</span></span>
          <span className="lrow-s">{t('gym.connected.meta', { created: fmtTime(tok.created), used: fmtTime(tok.lastUsed) })}</span>
          <span className="lrow-s">{t('gym.connected.scope')}</span></span>
        <Button variant="danger" size="sm" onClick={() => setRevoke(tok)}>{t('gym.revoke')}</Button>
      </div>)}</div>
      : <EmptyState compact icon="plug" title={t('gym.empty.title')} text={t('gym.empty.text', { sister: APP.sister })} />}
    {revoke && <Confirm title={t('gym.revoke.title')} confirm={t('gym.revoke')} text={t('gym.revoke.text', { sister: APP.sister })}
      onConfirm={async () => { try { await api.revokeToken(revoke.id); st.showToast(t('gym.revoked')) } catch (e) { setErr(ERRS(e)) } load() }} onClose={() => setRevoke(null)} />}
  </div>
}

// ---- Apple Zdrowie (logika natywna: agent D przez lib/platform.js) ----
export function Health() {
  const st = useStore()
  const [, force] = useState(0)
  const [status, setStatus] = useState(null)
  const h = nativeHealth()
  useEffect(() => onNativeChange(() => force(x => x + 1)), [])
  useEffect(() => { if (h) h.status().then(setStatus).catch(() => setStatus({ available: false })) }, [h])
  const cfg = st.setting('health', { write: false, read: false })
  const set = async patch => {
    const next = { ...cfg, ...patch }
    if (h && (patch.write || patch.read)) { try { const g = await h.request(); if (patch.write && !g.write) next.write = false; if (patch.read && !g.read) next.read = false; setStatus(s => ({ ...s, ...g })) } catch { return st.showToast(t('health.requestFailed')) } }
    st.setSetting('health', next); h?.setWrite?.(next.write)
  }
  return <div className="page narrow health">
    <PageHeader title={t('health.title')} onBack={() => back('/wiecej')} />
    <div className="hero"><span className="hero-i pink"><Icon name="heart" /></span><h2>{t('health.title')}</h2>
      <p>{t('health.lead')}</p></div>
    {!h && <Notice kind="info" icon="info">{isNative() ? t('health.unavailable') : t('health.webOnly', { app: APP.name })}</Notice>}
    <Section title={t('health.write.section')} footer={t('health.write.footer')}>
      <div className="lrow"><span className="lrow-i" style={{ '--tint': 'var(--pink)' }}><Icon name="fork" /></span><span className="lrow-m"><span className="lrow-t">{t('health.write.title')}</span><span className="lrow-s">{t('health.write.sub')}</span></span>
        <Switch checked={!!cfg.write && !!h} disabled={!h} label={t('health.write.title')} onChange={on => set({ write: on })} /></div>
    </Section>
    <Section title={t('health.read.section')} footer={t('health.read.footer', { sister: APP.sister })}>
      <div className="lrow"><span className="lrow-i" style={{ '--tint': 'var(--orange)' }}><Icon name="flame" /></span><span className="lrow-m"><span className="lrow-t">{t('health.read.title')}</span><span className="lrow-s">{t('health.read.sub')}</span></span>
        <Switch checked={!!cfg.read && !!h} disabled={!h} label={t('health.read.title')} onChange={on => set({ read: on })} /></div>
      {h && <Row icon="repeat" tint="var(--grey)" title={t('health.syncNow')} onClick={async () => { try { const r = await h.syncNow(); st.showToast(t('health.synced', { written: r.written ?? 0, read: r.read ?? 0 })) } catch { st.showToast(t('health.syncFailed')) } }} />}
    </Section>
    {h && status && status.denied && <Notice kind="bad">{t('health.denied', { app: APP.name })}</Notice>}
  </div>
}

// ---- Asystent AI – ustawienia (logika: agent F; kontrakt 1.0.0 – klucz API tylko w pliku .env na serwerze) ----
const statusOf = () => ({
  gotowy: { tint: 'var(--green)', icon: 'checkCircle', t: t('more.ai.status.ready'), x: t('more.ai.status.ready.hint') },
  nieskonfigurowany: { tint: 'var(--orange)', icon: 'key', t: t('more.ai.status.noKey'), x: t('more.ai.status.noKey.hint') },
  wylaczony: { tint: 'var(--grey)', icon: 'moon', t: t('more.ai.status.off'), x: t('more.ai.status.off.hint') },
  limit: { tint: 'var(--orange)', icon: 'hourglass', t: t('more.ai.status.limit'), x: t('more.ai.status.limit.hint') }
})
const effortOptions = () => [{ id: 'low', name: t('more.ai.effort.low') }, { id: 'medium', name: t('more.ai.effort.medium') }, { id: 'high', name: t('more.ai.effort.high') }]
const MODELS = ['claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8', 'claude-sonnet-5-5', 'claude-haiku-5-5']
const usd = v => (v == null ? '–' : '$' + num(v, v < 1 ? 2 : 2))
export function AssistantSettings() {
  const [cfg, setCfg] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.assistantConfig().then(setCfg).catch(e => setErr(ERRS(e))) }, [])
  const put = async patch => { setBusy(true); try { setCfg(await api.setAssistantConfig(patch)); setErr(null) } catch (e) { setErr(ERRS(e)) } setBusy(false) }
  const STATUS = statusOf()
  const status = cfg && (STATUS[cfg.status] || (cfg.hasKey ? (cfg.enabled ? STATUS.gotowy : STATUS.wylaczony) : STATUS.nieskonfigurowany))
  return <div className="page narrow">
    <PageHeader title={t('more.ai.title')} onBack={() => back('/wiecej')} />
    <div className="hero"><span className="hero-i purple"><Icon name="sparkles" /></span><h2>{t('more.ai.title')}</h2><p>{t('more.ai.lead')}</p></div>
    {err && <Notice kind={err.kind}>{err.text}</Notice>}
    {!cfg && !err && <SkeletonRows n={3} />}
    {cfg && <>
      <Section>
        <Row icon={status.icon} tint={status.tint} title={<>{status.t}{cfg.atrapa && <span className="tag">{t('more.ai.mock')}</span>}</>} subtitle={status.x} />
        <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('more.ai.enabled')}</span></span><Switch checked={cfg.enabled} disabled={busy} label={t('more.ai.enabled')} onChange={on => put({ enabled: on })} /></div>
      </Section>
      <Section title={t('more.ai.model')} footer={t('more.ai.model.footer')}>
        <label className="lrow"><span className="lrow-m"><span className="lrow-t">{t('more.ai.model')}</span></span>
          <select className="unit-sel wide" value={cfg.model} disabled={busy} aria-label={t('more.ai.model')} onChange={e => put({ model: e.target.value })}>{[...new Set([cfg.model, ...MODELS])].map(m => <option key={m} value={m}>{m}</option>)}</select></label>
        {cfg.effort && <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('more.ai.effort')}</span></span><Segmented className="seg-inline" options={effortOptions()} value={cfg.effort} onChange={effort => put({ effort })} label={t('more.ai.effort')} /></div>}
      </Section>
      <Section title={t('more.ai.limits')} footer={cfg.estUsdPerRequest != null ? t('more.ai.limits.cost', { usd: usd(cfg.estUsdPerRequest) }) : null}>
        <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('more.ai.limits.daily')}</span><span className="lrow-s">{t('more.ai.limits.used', { used: cfg.usedToday, limit: cfg.dailyLimit })}</span></span>
          <NumberField className="ing-g" decimal={false} value={cfg.dailyLimit} max={1000} aria-label={t('more.ai.limits.dailyAria')} onChange={v => v != null && v !== cfg.dailyLimit && put({ dailyLimit: v })} /></div>
        {cfg.dailyUsdLimit != null && <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('more.ai.limits.usd')}</span><span className="lrow-s">{t('more.ai.limits.spent', { usd: usd(cfg.usage?.usd ?? 0) })}</span></span>
          <NumberField className="ing-g" value={cfg.dailyUsdLimit} max={100} unit="$" aria-label={t('more.ai.limits.usdAria')} onChange={v => v != null && v !== cfg.dailyUsdLimit && put({ dailyUsdLimit: v })} /></div>}
      </Section>
      <div className="facts">
        <div className="fact yes"><Icon name="checkCircle" /><div><b>{t('more.ai.sent.title')}</b><span>{t('more.ai.sent.text')}</span></div></div>
        <div className="fact no"><Icon name="lock" /><div><b>{t('more.ai.kept.title')}</b><span>{t('more.ai.kept.text')}</span></div></div>
      </div>
    </>}
  </div>
}

// Usunięcie konta – dwa kroki jak w Habcore Gym: co zniknie + kopia, potem nazwa konta i hasło.
function DeleteAccount({ me, onClose, onExport }) {
  const st = useStore()
  const [step, setStep] = useState(1)
  const [name, setName] = useState('')
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const del = async e => {
    e.preventDefault()
    if (name.trim() !== me.name) return setErr(t('more.del.notName'))
    if (!pw) return setErr(t('more.del.needPw'))
    setBusy(true); setErr(null)
    try { await api.deleteAccount({ name: name.trim(), password: pw }); await st.logout({ remote: false, reason: 'usuniete' }) }
    catch (e2) { setErr(e2.status === 401 || e2.code === 'bad-credentials' ? t('more.del.badPw') : authError(e2, t('more.del.failed'))); setBusy(false) }
  }
  return <Sheet title={t('more.del.title')} onClose={onClose}>
    {step === 1 ? <div className="stack">
      <Notice kind="bad">{t('more.del.warn')}</Notice>
      <p className="muted small">{t('more.del.backupHint')}</p>
      <Button variant="tinted" icon="download" onClick={onExport}>{t('more.del.download')}</Button>
      <Button variant="danger" onClick={() => setStep(2)}>{t('more.del.next')}</Button>
      <Button variant="ghost" className="dim" onClick={onClose}>{t('common.cancel')}</Button>
    </div> : <form className="stack" onSubmit={del} noValidate>
      <p className="muted small">{rich('more.del.confirmHint', { name: me.name }, { b: (x, i) => <b key={i} className="strong">{x}</b> })}</p>
      <input className="field" placeholder={t('more.del.name')} aria-label={t('more.del.name')} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={name} onChange={e => { setName(e.target.value); setErr(null) }} />
      <PasswordInput value={pw} onChange={v => { setPw(v); setErr(null) }} placeholder={t('more.del.password')} />
      {err && <p className="field-err" role="alert">{err}</p>}
      <Button variant="danger" type="submit" busy={busy} disabled={name.trim() !== me.name || !pw}>{t('more.del.forever')}</Button>
      <Button variant="ghost" className="dim" onClick={() => setStep(1)}>{t('more.del.prev')}</Button>
    </form>}
  </Sheet>
}

// ---- Konto: hasło, klucze dostępu, sesje ----
export function Account() {
  const st = useStore()
  const [keys, setKeys] = useState(null)
  const [msg, setMsg] = useState(null)
  const [pw, setPw] = useState({ current: '', next: '', busy: false, err: null })
  const [sheet, setSheet] = useState(null)
  const load = () => api.passkeys().then(r => setKeys(r.items || [])).catch(e => { setKeys([]); setMsg(ERRS(e)) })
  useEffect(() => { load() }, [])
  const multi = accountsEnabled(st.me)
  const [email, setEmail] = useState(null)   // null = nie edytujemy; inaczej { value, password }
  const saveEmail = async e => {
    e.preventDefault()
    const value = email.value.trim()
    try { await api.setEmail(value || null, email.password); useStore.setState({ me: { ...st.me, email: value || null } }); setEmail(null); setMsg(null); st.showToast(value ? t('more.acc.email.saved') : t('more.acc.email.removed')) }
    catch (e2) { setMsg({ kind: e2.offline ? 'off' : 'bad', text: e2.status === 401 ? t('more.acc.badPw') : authError(e2) }) }
  }
  const exportAll = async () => {
    try { const data = await api.exportAll(); const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      const a = Object.assign(document.createElement('a'), { href: url, download: exportName() }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000) }
    catch { st.showToast(t('more.data.exportFailed')) }
  }
  const canPasskey = typeof window !== 'undefined' && !!window.PublicKeyCredential
  const add = async () => {
    try {
      const { startRegistration } = await import('@simplewebauthn/browser')
      const { cid, options } = await api.passkeyAddOptions()
      const credential = await startRegistration({ optionsJSON: options })
      await api.passkeyAddVerify(cid, credential, (navigator.userAgentData?.platform || navigator.platform || t('common.device')).slice(0, 60))
      st.showToast(t('more.acc.passkey.added')); load()
    } catch (e) { if (e?.name !== 'NotAllowedError' && e?.name !== 'AbortError') setMsg(e.status != null ? ERRS(e) : { kind: 'bad', text: t('more.acc.passkey.addFailed') }) }
  }
  const changePw = async e => {
    e.preventDefault()
    setPw(p => ({ ...p, busy: true, err: null }))
    try { await api.changePassword(pw.current, pw.next); setPw({ current: '', next: '', busy: false, err: null }); st.showToast(t('more.acc.pw.changed')) }
    catch (e2) { setPw(p => ({ ...p, busy: false, err: e2.offline ? t('more.acc.pw.offline') : e2.status === 401 || e2.status === 400 ? t('more.acc.pw.bad') : e2.status === 429 ? t('more.acc.pw.tooMany') : t('more.acc.pw.failed') })) }
  }
  return <div className="page narrow">
    <PageHeader title={t('more.account.title')} onBack={() => back('/wiecej')} />
    {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
    <Section title={t('more.acc.passkeys')} footer={t('more.acc.passkeys.footer')}>
      {keys === null ? <div className="lrow"><span className="sk" style={{ width: '50%' }} /></div> : keys.length ? keys.map(k => <div key={k.id} className="lrow">
        <span className="lrow-i" style={{ '--tint': 'var(--green)' }}><Icon name="fingerprint" /></span>
        <span className="lrow-m"><span className="lrow-t">{k.nazwa || t('more.acc.passkey.default')}</span><span className="lrow-s">{t('more.acc.passkey.meta', { created: fmtTime(k.created), used: fmtTime(k.lastUsed) })}</span></span>
        <Button variant="danger" size="sm" onClick={() => setSheet({ del: k })}>{t('common.delete')}</Button>
      </div>) : <Row icon="fingerprint" tint="var(--grey)" title={t('more.acc.passkey.none')} />}
      {canPasskey && <Row icon="plus" tint="var(--acc)" title={t('more.acc.passkey.add')} onClick={add} />}
    </Section>
    {multi && <Section title={t('more.acc.login')} footer={t('more.acc.login.footer')}>
      <Row icon="person" tint="var(--grey)" title={t('more.acc.name')} value={st.me.name} />
      {email === null
        ? <Row icon="envelope" tint="var(--blue)" title={t('more.acc.email')} subtitle={st.me.email || t('more.acc.email.none')} onClick={() => setEmail({ value: st.me.email || '', password: '' })} chevron />
        : <form className="emailform" onSubmit={saveEmail}>
          <input className="field inrow" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" autoFocus aria-label={t('more.acc.email')} placeholder={t('more.acc.email.placeholder')} value={email.value} onChange={e => setEmail({ ...email, value: e.target.value })} />
          <input className="field inrow" type="password" autoComplete="current-password" aria-label={t('more.acc.pw.current')} placeholder={t('more.acc.email.pwPlaceholder')} value={email.password} onChange={e => setEmail({ ...email, password: e.target.value })} />
          <div className="emailform-b"><Button variant="primary" size="sm" type="submit" disabled={!email.password}>{email.value.trim() ? t('common.save') : t('more.acc.email.remove')}</Button><Button variant="ghost" size="sm" className="dim" onClick={() => setEmail(null)}>{t('common.cancel')}</Button></div>
        </form>}
    </Section>}
    <h2 className="sect-t">{t('more.acc.pw.title')}</h2>
    <form className="card pwform" onSubmit={changePw}>
      <label className="fieldl"><span className="numf-l">{t('more.acc.pw.current')}</span><input className="field" type="password" autoComplete="current-password" value={pw.current} onChange={e => setPw({ ...pw, current: e.target.value, err: null })} /></label>
      <label className="fieldl"><span className="numf-l">{t('more.acc.pw.new')}</span><input className="field" type="password" autoComplete="new-password" minLength={12} value={pw.next} onChange={e => setPw({ ...pw, next: e.target.value, err: null })} aria-invalid={!!pw.err} /></label>
      {pw.err && <p className="field-err" role="alert" style={{ marginBottom: 10 }}>{pw.err}</p>}
      <Button variant="tinted" type="submit" busy={pw.busy} disabled={!pw.current || pw.next.length < 12}>{t('more.acc.pw.change')}</Button>
      <p className="muted small" style={{ marginTop: 10 }}>{t('more.acc.pw.note')}</p>
    </form>
    <Section title={t('more.acc.sessions')} footer={t('more.acc.sessions.footer')}>
      <Row icon="person" tint="var(--grey)" title={t('more.acc.sessions.active')} value={st.me?.sessions ?? '–'} />
      <Row icon="signOut" tint="var(--red)" title={t('more.signOut')} danger onClick={() => setSheet({ out: false })} />
      <Row icon="signOut" tint="var(--red)" title={t('more.signOutAll')} subtitle={t('more.signOutAll.sub')} danger onClick={() => setSheet({ out: true })} />
    </Section>
    {multi && <Section title={t('more.acc.delete')} footer={st.me.owner ? t('more.acc.delete.footerOwner') : t('more.acc.delete.footer')}>
      <Row icon="trash" tint="var(--red)" title={t('more.acc.delete.row')} danger onClick={() => setSheet({ account: true })} />
    </Section>}
    {sheet?.account && <DeleteAccount me={st.me} onExport={exportAll} onClose={() => setSheet(null)} />}
    {sheet?.del && <Confirm title={t('more.acc.passkey.delTitle')} text={t('more.acc.passkey.delText')} confirm={t('more.acc.passkey.delConfirm')}
      onConfirm={async () => { try { await api.passkeyDelete(sheet.del.id); st.showToast(t('more.acc.passkey.deleted')) } catch (e) { setMsg(ERRS(e)) } load() }} onClose={() => setSheet(null)} />}
    {sheet && 'out' in sheet && <Confirm title={sheet.out ? t('more.signOutAll.title') : t('more.signOut.title')} confirm={sheet.out ? t('more.signOutAll') : t('more.signOut')}
      text={t('more.signOut.lossText')} onConfirm={() => st.logout({ everywhere: sheet.out })} onClose={() => setSheet(null)} />}
  </div>
}

const kindName = k => ({ zbudowane: t('more.src.kind.built'), adapter: t('more.src.kind.live'), wewnetrzne: t('more.src.kind.own') })[k] || k
export function Sources() {
  const st = useStore()
  const [state, setState] = useState(st.sources ? 'ok' : 'loading')
  useEffect(() => { api.sources().then(r => { useStore.setState({ sources: r.items || [] }); setState('ok') }).catch(e => setState(e.offline ? 'offline' : 'error')) }, [])
  const items = (st.sources || []).slice().sort((a, b) => b.priorytet - a.priorytet)
  return <div className="page narrow">
    <PageHeader title={t('more.sources.title')} onBack={() => back('/wiecej')} />
    <p className="lead">{t('more.src.lead')}</p>
    {state === 'loading' && <SkeletonRows n={3} />}
    {state === 'offline' && <Notice kind="off">{t('more.src.offline')}</Notice>}
    {state === 'error' && <Notice kind="bad">{t('more.src.error')}</Notice>}
    {items.map((s, i) => <section key={s.id} className={'card source' + (s.dostepne ? '' : ' off')}>
      <div className="card-h"><h2><span className="src-n">{i + 1}</span>{s.nazwa}</h2><span className={'tag ' + (s.dostepne ? 'ok' : 'warn')}>{s.dostepne ? t('more.src.available') : t('more.src.unavailable')}</span></div>
      <dl className="kv">
        <div><dt>{t('more.src.kind')}</dt><dd>{kindName(s.rodzaj)}</dd></div>
        {s.rekordow != null && <div><dt>{t('more.src.count')}</dt><dd>{num(s.rekordow)}</dd></div>}
        {s.wersja && <div><dt>{t('more.src.version')}</dt><dd>{s.wersja}</dd></div>}
        {s.licencja && <div><dt>{t('more.src.licence')}</dt><dd>{s.licencja.url ? <a href={s.licencja.url} target="_blank" rel="noreferrer noopener">{s.licencja.nazwa}</a> : s.licencja.nazwa}</dd></div>}
      </dl>
      {s.licencja?.atrybucja && <p className="muted small">{s.licencja.atrybucja}</p>}
      {s.licencja?.uwagi && <p className="muted small">{s.licencja.uwagi}</p>}
    </section>)}
  </div>
}

export function Data() {
  const st = useStore()
  const pending = useStore(pendingCount)
  const [busy, setBusy] = useState(false)
  const exportAll = async () => {
    setBusy(true)
    try {
      const data = await api.exportAll()
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      const a = Object.assign(document.createElement('a'), { href: url, download: exportName() })
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000)
      st.showToast(t('more.data.exported'))
    } catch (e) { st.showToast(e.offline ? t('more.data.exportOffline') : t('more.data.exportFailed')) }
    setBusy(false)
  }
  const state = !st.online || st.sync === 'offline' ? t('common.sync.offline') : st.sync === 'syncing' ? t('more.data.state.syncing') : st.sync === 'error' ? t('more.data.state.error') : t('more.data.state.ok')
  return <div className="page narrow">
    <PageHeader title={t('more.data.title')} onBack={() => back('/wiecej')} />
    <Section title={t('more.data.sync')} footer={t('more.data.sync.footer')}>
      <Row icon={st.sync === 'offline' || !st.online ? 'cloudSlash' : 'cloud'} tint={pending || st.sync === 'error' ? 'var(--orange)' : 'var(--green)'} title={pending ? t('more.pendingSend', { changes: count(pending, ZMIANA) }) : state}
        subtitle={st.lastSync ? t('more.data.last', { time: timeShort(st.lastSync) }) : t('more.data.notYet')} />
      <Row icon="repeat" tint="var(--grey)" title={t('more.data.syncNow')} onClick={() => st.syncNow()} disabled={st.sync === 'syncing'} />
    </Section>
    <Section title={t('more.data.export')} footer={t('more.data.export.footer')}>
      <Row icon="download" tint="var(--blue)" title={busy ? t('more.data.preparing') : t('more.data.download')} onClick={exportAll} disabled={busy} />
    </Section>
    <Section title={t('more.data.device')}>
      <Row title={t('more.data.entries')} value={num(live(st.diary).length)} />
      <Row title={t('more.data.own')} value={num(live(st.custom).length + live(st.recipes).length)} />
    </Section>
    <p className="sect-f">{t('more.data.footer')}</p>
  </div>
}
