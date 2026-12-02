// Części interfejsu OpenFIT – te same role i klasy co w Habcore Gym (index.css): przycisk,
// arkusz, okno potwierdzenia, przełącznik, kontrolka segmentowa, pole liczbowe, lista grupowana.
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from './Icon.jsx'
import { num, numPlain, parseNum } from '../lib/format.js'
import { t } from '../i18n/index.js'

export function Button({ variant = 'plain', size, icon, children, className = '', busy = false, ...rest }) {
  const cls = ['btn', variant !== 'plain' && variant, size, className].filter(Boolean).join(' ')
  return <button type="button" className={cls} aria-busy={busy || undefined} disabled={rest.disabled || busy} {...rest}>
    {busy ? <span className="spin" aria-hidden="true" /> : icon && <Icon name={icon} />}{children}
  </button>
}
export function IconButton({ icon, label, className = '', ...rest }) {
  return <button type="button" className={'iconbtn ' + className} aria-label={label} title={label} {...rest}><Icon name={icon} /></button>
}

// ---- arkusz (od dołu na telefonie, wyśrodkowany na komputerze) i okno ----
const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])'
function useOverlay(onClose) {
  const ref = useRef(null)
  useEffect(() => {
    const prev = document.activeElement
    const el = ref.current
    el?.focus({ preventScroll: true })
    const key = e => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose?.() }
      if (e.key !== 'Tab' || !el) return
      const f = [...el.querySelectorAll(FOCUSABLE)].filter(x => x.offsetParent !== null)
      if (!f.length) return
      const first = f[0], last = f[f.length - 1]
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', key, true)
    document.body.classList.add('modal-open')
    return () => {
      document.removeEventListener('keydown', key, true)
      if (!document.querySelector('.mroot ~ .mroot')) document.body.classList.remove('modal-open')
      prev?.focus?.({ preventScroll: true })
    }
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  return ref
}
export function Sheet({ title, onClose, children, footer, full = false, className = '', headerEnd }) {
  const ref = useOverlay(onClose)
  const id = useId()
  return createPortal(
    <div className="mroot">
      <div className="mback" onClick={onClose} />
      <div ref={ref} className={'sheet' + (full ? ' full' : '') + ' ' + className} role="dialog" aria-modal="true" aria-labelledby={title ? id : undefined} tabIndex={-1}>
        <div className="grab" aria-hidden="true" />
        {(title || onClose) && <div className="sheet-h">
          <h3 id={id}>{title}</h3>
          {headerEnd}
          {onClose && <IconButton icon="xmark" label={t('common.close')} onClick={onClose} className="quiet" />}
        </div>}
        <div className="sheet-b">{children}</div>
        {footer && <div className="sheet-f">{footer}</div>}
      </div>
    </div>, document.body)
}
export function Dialog({ title, text, onClose, children }) {
  const ref = useOverlay(onClose)
  const id = useId()
  return createPortal(
    <div className="mroot">
      <div className="mback" onClick={onClose} />
      <div ref={ref} className="center" role="alertdialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <h3 id={id}>{title}</h3>
        {text && <p className="muted small" style={{ marginBottom: 16 }}>{text}</p>}
        <div className="stack">{children}</div>
      </div>
    </div>, document.body)
}
export function Confirm({ title, text, confirm = t('common.delete'), danger = true, onConfirm, onClose }) {
  return <Dialog title={title} text={text} onClose={onClose}>
    <Button variant={danger ? 'danger' : 'primary'} onClick={() => { onConfirm(); onClose() }}>{confirm}</Button>
    <Button variant="ghost" className="dim" onClick={onClose}>{t('common.cancel')}</Button>
  </Dialog>
}
// Menu działań w arkuszu: lista wierszy (ikona + nazwa), zamyka się po wyborze.
export function ActionSheet({ title, actions, onClose }) {
  return <Sheet title={title} onClose={onClose}>
    <div className="sect-b">
      {actions.filter(Boolean).map(a => <button key={a.name} type="button" className={'lrow tap' + (a.danger ? ' danger' : '')} disabled={a.disabled}
        onClick={() => { onClose(); a.run() }}>
        <span className="lrow-i plain"><Icon name={a.icon} /></span>
        <span className="lrow-m"><span className="lrow-t">{a.name}</span>{a.hint && <span className="lrow-s">{a.hint}</span>}</span>
      </button>)}
    </div>
  </Sheet>
}

export function Switch({ checked, onChange, disabled, label }) {
  return <button type="button" role="switch" aria-checked={!!checked} aria-label={label} disabled={disabled}
    className={'sw' + (checked ? ' on' : '')} onClick={() => onChange(!checked)}><span className="knob" /></button>
}
export function Segmented({ options, value, onChange, className = '', label }) {
  const i = Math.max(0, options.findIndex(o => o.id === value))
  return <div className={'seg ' + className} role="radiogroup" aria-label={label} style={{ '--n': options.length, '--i': i }}>
    <span className="seg-sel" aria-hidden="true" />
    {options.map(o => <button key={o.id} type="button" role="radio" aria-checked={o.id === value} className={o.id === value ? 'on' : ''}
      onClick={() => onChange(o.id)}>{o.icon && <Icon name={o.icon} />}{o.name}</button>)}
  </div>
}
const fmtInput = v => numPlain(v, 2)
// Pole liczbowe: klawiatura dziesiętna, przecinek i kropka, puste = null. Zaznacza treść po wejściu.
export function NumberField({ value, onChange, decimal = true, unit, label, className = '', big = false, min = 0, max = 100000, autoFocus, ...rest }) {
  const [text, setText] = useState(fmtInput(value))
  const last = useRef(value)
  useEffect(() => {
    if (value !== last.current && value !== parseNum(text)) setText(fmtInput(value))
    last.current = value
  }, [value])   // eslint-disable-line react-hooks/exhaustive-deps
  const change = e => {
    let t = e.target.value.replace(/[^\d.,]/g, '')
    if (!decimal) t = t.replace(/[.,]/g, '')
    setText(t)
    const v = parseNum(t)
    const out = v == null ? null : Math.min(max, Math.max(min, v))
    last.current = out
    onChange(out)
  }
  return <label className={'numf' + (big ? ' big' : '') + ' ' + className}>
    {label && <span className="numf-l">{label}</span>}
    <span className="numf-box">
      <input type="text" inputMode={decimal ? 'decimal' : 'numeric'} autoComplete="off" enterKeyHint="done" value={text} onChange={change}
        onFocus={e => e.target.select()} autoFocus={autoFocus} {...rest} />
      {unit && <span className="numf-u">{unit}</span>}
    </span>
  </label>
}
export function Stepper({ value, onChange, step = 1, min = 0, max = 9999, label }) {
  const set = v => onChange(Math.min(max, Math.max(min, Math.round(v * 100) / 100)))
  return <div className="stp" role="group" aria-label={label}>
    <button type="button" aria-label={t('common.less')} disabled={value <= min} onClick={() => set(value - step)}><Icon name="minus" /></button>
    <span className="stp-v" aria-live="polite">{num(value, value % 1 ? 1 : 0)}</span>
    <button type="button" aria-label={t('common.more')} disabled={value >= max} onClick={() => set(value + step)}><Icon name="plus" /></button>
  </div>
}
export function SearchField({ value, onChange, placeholder, autoFocus, trailing, inputRef, ...rest }) {
  return <div className="searchf">
    <Icon name="magnifier" />
    <input ref={inputRef} type="search" className="field" value={value} placeholder={placeholder} autoFocus={autoFocus} enterKeyHint="search"
      autoComplete="off" autoCorrect="off" spellCheck="false" onChange={e => onChange(e.target.value)} {...rest} />
    {value && <button type="button" className="searchf-x" aria-label={t('common.clear')} onClick={() => onChange('')}><Icon name="xmark" /></button>}
    {trailing}
  </div>
}

export function Section({ title, footer, children, className = '' }) {
  return <section className={'sect ' + className}>
    {title && <h2 className="sect-t">{title}</h2>}
    <div className="sect-b">{children}</div>
    {footer && <p className="sect-f">{footer}</p>}
  </section>
}
export function Row({ icon, tint, title, subtitle, value, chevron = false, onClick, danger, children, disabled }) {
  const Tag = onClick ? 'button' : 'div'
  return <Tag type={onClick ? 'button' : undefined} className={'lrow' + (onClick ? ' tap' : '') + (danger ? ' danger' : '')} onClick={onClick} disabled={disabled}>
    {icon && <span className="lrow-i" style={tint ? { '--tint': tint } : undefined}><Icon name={icon} /></span>}
    <span className="lrow-m"><span className="lrow-t">{title}</span>{subtitle && <span className="lrow-s">{subtitle}</span>}</span>
    {value != null && <span className="lrow-v">{value}</span>}
    {children}
    {chevron && <span className="lrow-c"><Icon name="chevronRight" /></span>}
  </Tag>
}
export function EmptyState({ icon, title, text, children, compact = false }) {
  return <div className={'empty' + (compact ? ' compact' : '')}>
    {icon && <div className="ico"><Icon name={icon} /></div>}
    {title && <div className="empty-t">{title}</div>}
    {text && <div className="empty-x">{text}</div>}
    {children && <div className="empty-acts">{children}</div>}
  </div>
}
// Szkielet ładowania: szare bloki w kształcie tego, co przyjdzie (lista produktów, karta).
export function SkeletonRows({ n = 5 }) {
  return <div className="sect-b skel" aria-hidden="true">
    {Array.from({ length: n }, (_, i) => <div key={i} className="lrow"><span className="lrow-m">
      <span className="sk" style={{ width: 46 + (i * 37) % 40 + '%' }} /><span className="sk sm" style={{ width: 30 + (i * 23) % 25 + '%' }} /></span><span className="sk dot" /></div>)}
  </div>
}
export function Notice({ kind = 'info', icon, children, action }) {
  return <div className={'notice ' + kind} role={kind === 'bad' ? 'alert' : 'status'}>
    <Icon name={icon || (kind === 'bad' ? 'warning' : kind === 'off' ? 'cloudSlash' : 'info')} />
    <div className="notice-x">{children}</div>
    {action}
  </div>
}
export function Chips({ options, value, onChange, label, wrap = false }) {
  const ref = useRef(null)
  // wybrany element zawsze widać – także gdy pasek przewija się w bok (posiłki na wąskim telefonie)
  useEffect(() => { const el = ref.current?.querySelector('.on'); if (el && !wrap) ref.current.scrollLeft = Math.max(0, el.offsetLeft - ref.current.offsetLeft - 40) }, [value, wrap])
  return <div ref={ref} className={'chips' + (wrap ? ' fit' : '')} role="radiogroup" aria-label={label}>
    {options.map(o => <button key={o.id} type="button" role="radio" aria-checked={o.id === value} className={'chip' + (o.id === value ? ' on' : '')}
      onClick={() => onChange(o.id)}>{o.name}</button>)}
  </div>
}
// Nagłówek strony: duży tytuł (zakładka) albo pasek z „Wróć” (strona wepchnięta).
export function PageHeader({ title, sub, onBack, children }) {
  if (onBack) return <header className="nav">
    <button type="button" className="nav-back" onClick={onBack}><Icon name="chevronLeft" /><span>{t('common.back')}</span></button>
    <h1 className="nav-t">{title}</h1>
    <div className="nav-end">{children}</div>
  </header>
  return <header className="hdr">
    <div><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div>
    {children && <div className="hdr-actions">{children}</div>}
  </header>
}
