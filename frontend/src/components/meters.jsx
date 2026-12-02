// Mierniki dnia: pierścień kcal i paski makro. Zasady (wspólne dla obu):
//  – kolor niesie tylko znak (łuk, pasek, kropka legendy); liczby i nazwy są w kolorach tekstu;
//  – pasek/łuk kończy się na 100% celu – nadwyżka to osobny, nazwany stan („+120 ponad cel”
//    z ikoną), nigdy sam kolor;
//  – tor w kolorze o krok od tła karty, zaokrąglone końce, bez ramek.
import Icon from './Icon.jsx'
import { num, NBSP } from '../lib/format.js'
import { progress, LABELS } from '../lib/nutri.js'
import { t } from '../i18n/index.js'

export function Ring({ value, target, size = 172, stroke = 13, burned = 0, addBurned = false }) {
  const goal = target > 0 ? target + (addBurned ? burned : 0) : 0
  const { frac, over, left } = progress(value, goal)
  const r = (size - stroke) / 2, c = 2 * Math.PI * r
  const text = !goal ? t('common.ring.noGoal', { value: num(value) })
    : over > 0 ? t('common.ring.over', { value: num(value), goal: num(goal), over: num(over) }) : t('common.ring.left', { value: num(value), goal: num(goal), left: num(left) })
  return <div className={'ring' + (over > 0 ? ' over' : '')} style={{ width: size, height: size }} role="img" aria-label={text}>
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none" />
      {frac > 0 && <circle className="ring-arc" cx={size / 2} cy={size / 2} r={r} strokeWidth={stroke} fill="none"
        strokeLinecap="round" strokeDasharray={`${Math.max(0.001, frac * c)} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
    </svg>
    <div className="ring-c">
      {!goal ? <><b>{num(value)}</b><span>kcal</span></>
        : over > 0 ? <><b>+{num(over)}</b><span className="ring-over"><Icon name="warning" />{t('common.ring.overShort')}</span></>
          : <><b>{num(left)}</b><span>{t('common.ring.leftShort')}</span></>}
    </div>
  </div>
}

export const MACROS = [
  { key: 'bialko', cls: 'm-b' },
  { key: 'tluszcz', cls: 'm-t' },
  { key: 'wegle', cls: 'm-w' }
]
export function MacroBar({ k, cls, value, target, compact = false }) {
  const { frac, over } = progress(value, target)
  const name = LABELS[k]
  return <div className={'mbar ' + cls + (compact ? ' compact' : '')}>
    <div className="mbar-h">
      <span className="mbar-n"><i className="mdot" aria-hidden="true" />{name}</span>
      <span className="mbar-v"><b>{num(value)}</b>{target > 0 ? ` / ${num(target)}${NBSP}g` : `${NBSP}g`}</span>
    </div>
    <div className="mbar-track" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={target || 0} aria-valuenow={Math.round(value)}
      aria-valuetext={target > 0 ? t('common.macro.of', { value: num(value), target: num(target) }) : `${num(value)} g`}>
      <div className="mbar-fill" style={{ width: (target > 0 ? frac * 100 : 0) + '%' }} />
    </div>
    {over > 0.5 && <div className="mbar-over"><Icon name="warning" />{t('common.macro.over', { over: num(over) })}</div>}
  </div>
}
export function MacroBars({ totals, target, compact }) {
  return <div className={'mbars' + (compact ? ' compact' : '')}>
    {MACROS.map(m => <MacroBar key={m.key} k={m.key} cls={m.cls} value={totals[m.key]} target={target ? target[m.key] : 0} compact={compact} />)}
  </div>
}
// Linia makro w wierszu listy: „B 12 · T 5 · W 30” z kropkami w kolorach makro.
export function MacroLine({ n }) {
  return <span className="mline">
    {MACROS.map(m => <span key={m.key} className={m.cls}><i className="mdot" aria-hidden="true" />{num(n[m.key])}</span>)}
  </span>
}
// Pasek udziału energii z makro (B·4 / T·9 / W·4) – w arkuszu produktu i w celach.
export function EnergySplit({ n }) {
  const e = { bialko: (n.bialko || 0) * 4, tluszcz: (n.tluszcz || 0) * 9, wegle: (n.wegle || 0) * 4 }
  const total = e.bialko + e.tluszcz + e.wegle
  if (!(total > 0)) return null
  return <div className="esplit" role="img" aria-label={t('common.macro.split', { b: Math.round(e.bialko / total * 100), t: Math.round(e.tluszcz / total * 100), w: Math.round(e.wegle / total * 100) })}>
    {MACROS.map(m => e[m.key] > 0 && <span key={m.key} className={m.cls} style={{ flexGrow: e[m.key] }} />)}
  </div>
}
