// Wejście do aplikacji – przepływy jak w Habcore Gym (kontrakt 2.0.0): logowanie (nazwa lub e-mail + hasło albo
// klucz dostępu), rejestracja hasłem lub kluczem dostępu, „Nie pamiętam hasła” (kod mailem, gdy serwer ma pocztę,
// albo kod od administratora → nowe hasło). Co jest dostępne, mówi GET /api/auth/config. Komunikaty błędów
// przychodzą z serwera w języku użytkownika (pole message); tu są tylko zdania dla walidacji pól i braku sieci.
import { useEffect, useState } from 'react'
import { Button, Notice, Sheet } from '../components/ui.jsx'
import { BrandMark } from '../components/Brand.jsx'
import Icon from '../components/Icon.jsx'
import { useStore } from '../store.js'
import { api } from '../lib/api.js'
import { APP } from '../lib/config.js'
import { LANGS, useLang, setLang, t, rich } from '../i18n/index.js'

const CODES = {
  'nazwa-zajeta': () => t('login.err.nameTaken'), 'email-zajety': () => t('login.err.emailTaken'),
  zaproszenie: () => t('login.err.invite'), zamknieta: () => t('login.err.closed'),
  wylaczone: () => t('login.err.disabled'), 'brak-poczty': () => t('login.err.noMail'),
  kod: () => t('login.err.code')
}
export function authError(e, fallback = t('login.err.generic')) {
  if (!e) return fallback
  if (e.offline) return t('login.err.offline')
  if (e.text) return e.text
  if (CODES[e.code]) return CODES[e.code]()
  if (e.status === 429) return t('login.err.tooMany', { min: Math.max(1, Math.ceil((e.retryAfter || 900) / 60)) })
  if (e.status === 401) return t('login.err.badLogin')
  if (e.status === 403) return CODES.wylaczone()
  return fallback
}
const looksLikeEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || '').trim())
const canWebAuthn = () => typeof window !== 'undefined' && !!window.PublicKeyCredential
const quiet = e => e && (e.name === 'NotAllowedError' || e.name === 'AbortError')

export function PasswordInput({ id, value, onChange, autoComplete = 'current-password', invalid, describedBy, autoFocus, placeholder }) {
  const [show, setShow] = useState(false)
  return <div className="pwf">
    <input id={id} className="field" type={show ? 'text' : 'password'} autoComplete={autoComplete} autoFocus={autoFocus} value={value} placeholder={placeholder} aria-label={placeholder}
      autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={e => onChange(e.target.value)} aria-invalid={!!invalid} aria-describedby={describedBy} />
    <button type="button" className="pwf-eye" onClick={() => setShow(!show)} aria-pressed={show} aria-label={show ? t('login.pw.hide') : t('login.pw.show')}><Icon name={show ? 'lock' : 'key'} /></button>
  </div>
}
export function Check({ checked, onChange, children }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /><i aria-hidden="true"><Icon name="check" /></i><span>{children}</span></label>
}

// „Nie pamiętam hasła”: kod mailem (gdy serwer ma pocztę) albo kod od administratora → nowe hasło i wejście.
function ForgotPassword({ cfg, start, onClose }) {
  const resetPassword = useStore(s => s.resetPassword)
  const min = cfg.minDlugoscHasla || 12
  const [step, setStep] = useState(cfg.resetMailem ? 'ask' : 'ways')   // ask → sent → code | ways → code
  const [f, setF] = useState({ id: start || '', code: '', next: '', again: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const up = p => { setF(x => ({ ...x, ...p })); setErr(null) }
  const send = async e => {
    e.preventDefault()
    if (!f.id.trim()) return setErr(t('login.err.needId'))
    setBusy(true)
    try { await api.resetRequest(f.id.trim()); setStep('sent') } catch (e2) { e2.code === 'brak-poczty' || e2.status === 503 ? setStep('ways') : setErr(authError(e2)) }
    setBusy(false)
  }
  const submit = async e => {
    e.preventDefault()
    const bad = !cfg.legacy && !f.id.trim() ? t('login.err.needId') : !f.code.trim() ? t('login.err.needCode') : [...f.next].length < min ? t('login.err.minLength', { min }) : f.next !== f.again ? t('login.err.mismatch') : null
    if (bad) return setErr(bad)
    setBusy(true)
    try { await resetPassword(f.id.trim(), f.code.trim(), f.next) } catch (e2) { setErr(authError(e2, CODES.kod())); setBusy(false) }
  }
  const WAYS = [
    ['fingerprint', t('login.forgot.way.passkey'), t('login.forgot.way.passkey.text')],
    ['phone', t('login.forgot.way.device'), t('login.forgot.way.device.text')],
    ['person', t('login.forgot.way.admin'), t('login.forgot.way.admin.text')]
  ]
  return <Sheet title={t('login.forgot.title')} onClose={onClose}>
    {step === 'ask' && <form onSubmit={send} noValidate className="stack">
      <p className="muted small">{t('login.forgot.askLead')}</p>
      <input className="field" placeholder={t('login.nameOrEmail')} aria-label={t('login.nameOrEmail')} autoComplete="username" autoCapitalize="none" autoFocus value={f.id} onChange={e => up({ id: e.target.value })} />
      {err && <p className="field-err" role="alert">{err}</p>}
      <Button variant="primary" type="submit" busy={busy}>{t('login.forgot.send')}</Button>
      <Button variant="ghost" onClick={() => { setErr(null); setStep('code') }}>{t('login.forgot.haveCodeAlready')}</Button>
      <Button variant="ghost" className="dim" onClick={() => setStep('ways')}>{t('login.forgot.noEmail')}</Button>
    </form>}
    {step === 'sent' && <div className="stack">
      <Notice kind="info" icon="envelope">{t('login.forgot.sent', { id: f.id.trim() })}</Notice>
      <Button variant="primary" onClick={() => setStep('code')}>{t('login.forgot.enterCode')}</Button>
      <Button variant="ghost" className="dim" onClick={() => setStep('ways')}>{t('login.forgot.noMailCame')}</Button>
    </div>}
    {step === 'ways' && <>
      <p className="muted small" style={{ marginBottom: 16 }}>{t('login.forgot.waysLead')}</p>
      <div className="ways">{WAYS.map(([icon, title, x]) => <div key={icon} className="way"><Icon name={icon} /><div><b>{title}</b><span>{x}</span></div></div>)}</div>
      <div className="stack"><Button variant="primary" icon="key" onClick={() => setStep('code')}>{t('login.forgot.haveCode')}</Button><Button variant="ghost" className="dim" onClick={onClose}>{t('common.done')}</Button></div>
    </>}
    {step === 'code' && <form onSubmit={submit} noValidate className="stack">
      <p className="muted small">{cfg.resetMailem ? t('login.forgot.codeLeadMail') : t('login.forgot.codeLeadAdmin')}</p>
      {!cfg.legacy && <input className="field" placeholder={t('login.nameOrEmail')} aria-label={t('login.nameOrEmail')} autoComplete="username" autoCapitalize="none" value={f.id} onChange={e => up({ id: e.target.value })} />}
      <input className="field code" placeholder={t('login.forgot.code')} aria-label={t('login.forgot.code')} autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="one-time-code" value={f.code} onChange={e => up({ code: e.target.value.toUpperCase() })} />
      <PasswordInput value={f.next} onChange={v => up({ next: v })} autoComplete="new-password" placeholder={t('login.forgot.newPassword')} />
      <PasswordInput value={f.again} onChange={v => up({ again: v })} autoComplete="new-password" placeholder={t('login.repeatPassword')} />
      {err && <p className="field-err" role="alert">{err}</p>}
      <Button variant="primary" type="submit" busy={busy}>{t('login.forgot.submit')}</Button>
      <Button variant="ghost" className="dim" onClick={() => setStep(cfg.resetMailem ? 'ask' : 'ways')}>{t('login.forgot.prev')}</Button>
    </form>}
  </Sheet>
}

// `intro` – zdanie nad formularzem, gdy logowanie jest krokiem czegoś innego (zgoda dla Claude / ChatGPT).
export default function Login({ intro = null }) {
  const st = useStore()
  const lang = useLang()   // przerysowanie po zmianie języka przełącznikiem na dole karty
  const [cfg, setCfg] = useState(null)       // null = pytamy serwer
  const [mode, setMode] = useState('login')  // login | register
  const [withKey, setWithKey] = useState(false)   // rejestracja kluczem dostępu zamiast hasła
  const [f, setF] = useState({ name: '', pw: '', again: '', email: '', code: '', terms: false, health: false })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [forgot, setForgot] = useState(false)
  const up = p => { setF(x => ({ ...x, ...p })); setErr(null) }
  useEffect(() => { api.authConfig().then(setCfg).catch(() => setCfg({ legacy: true, rejestracja: 'zamknieta', minDlugoscHasla: 12, passkey: true, dokumenty: null })) }, [])
  const named = cfg && !cfg.legacy
  const min = (cfg && cfg.minDlugoscHasla) || 12
  const open = cfg && cfg.rejestracja !== 'zamknieta'
  const passkeys = cfg && cfg.passkey !== false && canWebAuthn()
  const run = async fn => { setBusy(true); setErr(null); try { await fn() } catch (e) { if (!quiet(e)) setErr({ kind: e.offline ? 'off' : 'bad', text: authError(e) }); setBusy(false) } }
  const fail = text => setErr({ kind: 'bad', text })
  const submit = e => {
    e.preventDefault()
    if (busy) return
    if (mode === 'login') {
      if (named && !f.name.trim()) return fail(t('login.err.needId'))
      if (!f.pw) return fail(t('login.err.needPassword'))
      return run(() => st.login(f.pw, named ? f.name.trim() : undefined))
    }
    const name = f.name.trim()
    if (!name) return fail(t('login.err.needName'))
    if (name.includes('@')) return fail(t('login.err.nameAt'))
    if (!withKey && [...f.pw].length < min) return fail(t('login.err.minLength', { min }))
    if (!withKey && f.pw !== f.again) return fail(t('login.err.mismatch'))
    if (f.email.trim() && !looksLikeEmail(f.email)) return fail(t('login.err.notEmail'))
    if (cfg.rejestracja === 'zaproszenia' && !f.code.trim()) return fail(t('login.err.needInvite'))
    if (cfg.dokumenty && !(f.terms && f.health)) return fail(t('login.err.needConsents'))
    const body = { name, ...(f.email.trim() ? { email: f.email.trim() } : {}), ...(f.code.trim() ? { code: f.code.trim() } : {}), ...(cfg.dokumenty ? { legal: { v: cfg.dokumenty.wersja, terms: true, health: true } } : {}) }
    run(() => (withKey ? st.registerPasskey(body) : st.register({ ...body, password: f.pw })))
  }
  const swap = m => { setMode(m); setErr(null); setWithKey(false); setF(x => ({ ...x, pw: '', again: '' })) }
  const doc = (key, text) => (cfg.dokumenty && cfg.dokumenty[key] ? <a href={cfg.dokumenty[key]} target="_blank" rel="noreferrer noopener">{text}</a> : text)

  return <main className="login">
    <div className="login-box">
      <BrandMark size={mode === 'register' ? 60 : 84} />
      <h1 aria-label={APP.name}>{APP.brand}<span>{APP.suffix}</span></h1>
      <p className="login-sub">{mode === 'register' ? t('login.sub.register') : (APP.description[lang] || APP.description.pl)}</p>
      {intro && <Notice kind="info" icon="link">{intro}</Notice>}
      {st.logoutReason === 'sesja' && !err && <Notice kind="info">{t('login.notice.session')}</Notice>}
      {st.logoutReason === 'usuniete' && !err && <Notice kind="info">{t('login.notice.deleted')}</Notice>}
      {!cfg ? <div className="spin big" role="status" aria-label={t('login.connecting')} />
        : <form onSubmit={submit} noValidate>
          {mode === 'register' && <p className="login-lead">{withKey ? t('login.lead.passkey') : t('login.lead.password')}
            {cfg.rejestracja === 'pierwsze-konto' && t('login.lead.first')}</p>}
          {(named || mode === 'register') && <>
            <label className="numf-l" htmlFor="nm">{mode === 'register' ? t('login.name') : t('login.nameOrEmail')}</label>
            <input id="nm" className="field mb" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoFocus maxLength={mode === 'register' ? 40 : 254} value={f.name} onChange={e => up({ name: e.target.value })} />
          </>}
          {!(mode === 'register' && withKey) && <>
            <label className="numf-l" htmlFor="pw">{t('login.password')}</label>
            <PasswordInput id="pw" value={f.pw} onChange={v => up({ pw: v })} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} autoFocus={!named && mode === 'login'}
              invalid={err && err.kind === 'bad'} describedBy={err ? 'pw-err' : mode === 'register' ? 'pw-hint' : undefined} />
          </>}
          {mode === 'register' && <>
            {!withKey && <>
              <p id="pw-hint" className="field-hint">{t('login.hint.password', { min })}</p>
              <label className="numf-l" htmlFor="pw2">{t('login.repeatPassword')}</label>
              <PasswordInput id="pw2" value={f.again} onChange={v => up({ again: v })} autoComplete="new-password" />
            </>}
            <label className="numf-l" htmlFor="em">{t('login.email')}</label>
            <input id="em" className="field" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" value={f.email} onChange={e => up({ email: e.target.value })} />
            <p className="field-hint">{cfg.resetMailem ? t('login.hint.emailReset') : t('login.hint.emailNoMail')}</p>
            {cfg.rejestracja === 'zaproszenia' && <>
              <label className="numf-l" htmlFor="inv">{t('login.inviteCode')}</label>
              <input id="inv" className="field mb code" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={f.code} onChange={e => up({ code: e.target.value.trim() })} />
            </>}
            {cfg.dokumenty && <>
              <Check checked={f.terms} onChange={v => up({ terms: v })}>{rich('login.terms', null, { terms: x => doc('regulamin', x), privacy: x => doc('prywatnosc', x) })}</Check>
              <Check checked={f.health} onChange={v => up({ health: v })}>{t('login.health')}</Check>
            </>}
          </>}
          {err && <div id="pw-err"><Notice kind={err.kind}>{err.text}</Notice></div>}
          <Button variant="primary" type="submit" busy={busy} icon={mode === 'register' && withKey ? 'fingerprint' : undefined}>{mode === 'register' ? (withKey ? t('login.submit.registerPasskey') : t('login.submit.register')) : t('login.submit.login')}</Button>
          {mode === 'login' && passkeys && <Button variant="ghost" icon="fingerprint" onClick={() => run(() => st.loginPasskey())} disabled={busy}>{t('login.loginPasskey')}</Button>}
          {mode === 'login' && open && <Button variant="tinted" onClick={() => swap('register')} disabled={busy}>{t('login.newProfile')}</Button>}
          {mode === 'register' && passkeys && <Button variant="ghost" icon={withKey ? 'key' : 'fingerprint'} onClick={() => { setWithKey(!withKey); setErr(null) }} disabled={busy}>{withKey ? t('login.registerPassword') : t('login.registerPasskey')}</Button>}
          {mode === 'register' && <Button variant="ghost" className="dim" onClick={() => swap('login')} disabled={busy}>{t('login.haveProfile')}</Button>}
          {mode === 'login' && <Button variant="ghost" className="dim" onClick={() => setForgot(true)}>{t('login.forgotLink')}</Button>}
        </form>}
      <p className="login-foot"><Icon name="lock" />{cfg && cfg.legacy ? t('login.foot.legacy') : t('login.foot.private')}</p>
      <div className="login-lang" role="group" aria-label={t('common.language')}>
        {LANGS.map((l, i) => <span key={l.id}>{i > 0 && <i aria-hidden="true">·</i>}<button type="button" lang={l.id} className={l.id === lang ? 'on' : ''} aria-pressed={l.id === lang} onClick={() => setLang(l.id)}>{l.name}</button></span>)}
      </div>
    </div>
    {forgot && <ForgotPassword cfg={cfg} start={looksLikeEmail(f.name) || f.name.trim() ? f.name.trim() : ''} onClose={() => setForgot(false)} />}
  </main>
}
