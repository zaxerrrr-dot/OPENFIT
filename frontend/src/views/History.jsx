// Historia: tydzień na jednym ekranie – kolumny kcal na tle celu, średnie, lista dni, waga.
// Kolumna i wiersz dnia prowadzą do tego dnia w dzienniku.
import { useMemo, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { IconButton, PageHeader, EmptyState, Button } from '../components/ui.jsx'
import { MacroLine, MACROS } from '../components/meters.jsx'
import { useStore, targetOn, readingOn, weights } from '../store.js'
import { WeightSheet, WeightRows } from '../components/weight.jsx'
import { sum, LABELS } from '../lib/nutri.js'
import { num, NBSP, count, DZIEN } from '../lib/format.js'
import { today, addDays, weekDays, weekStart, weekLabel, dayShort, dayNum, dayName, longDate, relLabel } from '../lib/dates.js'
import { go } from '../lib/router.js'
import { t } from '../i18n/index.js'

function WeekChart({ days, sel, onSel }) {
  const max = Math.max(1, ...days.map(d => Math.max(d.kcal, d.target || 0))) * 1.12
  const H = 150
  const tgt = days.find(d => d.target)?.target
  const sameTarget = days.every(d => !d.target || d.target === tgt)
  return <div className="wchart" role="group" aria-label={t('history.chart.aria')}>
    <div className="wchart-plot" style={{ height: H }}>
      {sameTarget && tgt > 0 && <div className="wchart-goal" style={{ bottom: tgt / max * H }}><span>{t('history.chart.goal', { goal: num(tgt) })}</span></div>}
      {days.map(d => <button key={d.date} type="button" className={'wcol' + (d.date === sel ? ' on' : '') + (d.future ? ' future' : '')} onClick={() => onSel(d.date)}
        aria-pressed={d.date === sel} aria-label={`${dayName(d.date)}, ${longDate(d.date)}: ${d.kcal ? num(d.kcal) + ' kcal' : t('history.noEntries')}${d.target ? t('history.chart.goalSuffix', { goal: num(d.target) }) : ''}`}>
        {!sameTarget && d.target > 0 && <i className="wcol-goal" style={{ bottom: d.target / max * H }} />}
        <i className="wcol-bar" style={{ height: Math.max(d.kcal ? 4 : 0, d.kcal / max * H) }} />
      </button>)}
    </div>
    <div className="wchart-x" aria-hidden="true">{days.map(d => <span key={d.date} className={d.date === sel ? 'on' : ''}>{dayShort(d.date)}<small>{dayNum(d.date)}</small></span>)}</div>
  </div>
}

// Karta wagi: wykres z 14 dni (od dwóch pomiarów), „Dodaj wagę” i ostatnie pomiary – ręczne da się poprawić i usunąć.
function WeightCard({ points, recent, onAdd, onEdit }) {
  const head = <div className="card-h"><h2>{t('common.weight.label')}</h2><Button variant="tinted" size="sm" icon="plus" onClick={onAdd}>{t('common.weight.addTitle')}</Button></div>
  if (!recent.length) return <section className="card weight" aria-label={t('common.weight.label')}>{head}
    <p className="muted small">{t('history.weight.empty')}</p></section>
  const last = recent[0]
  let chart = null, diffEl = null
  if (points.length >= 2) {
    const vals = points.map(p => p.v), lo = Math.min(...vals), hi = Math.max(...vals), span = Math.max(0.4, hi - lo)
    const W = 300, H = 64, x = i => 6 + i * (W - 12) / (points.length - 1), y = v => 8 + (hi - v) / span * (H - 16)
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' ')
    const first = points[0], end = points[points.length - 1], diff = end.v - first.v
    diffEl = <div className="weight-diff">{Math.abs(diff) < 0.05 ? t('history.weight.noChange') : <><Icon name={diff < 0 ? 'arrowDown' : 'arrowUp'} />{num(Math.abs(diff), 1)}{NBSP}kg</>}<small>{t('history.weight.since', { date: longDate(first.date) })}</small></div>
    chart = <svg className="spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={t('history.weight.chartAria', { from: num(first.v, 1), to: num(end.v, 1) })}>
      <path d={d} fill="none" /><circle cx={x(points.length - 1)} cy={y(end.v)} r="4" /></svg>
  }
  return <section className="card weight" aria-label={t('common.weight.label')}>
    {head}
    <div className="weight-row"><div className="weight-now"><b>{num(last.wartosc, 1)}</b><span>kg</span></div>{diffEl}</div>
    {chart}
    <h3 className="sect-t" style={{ marginTop: 14 }}>{t('history.weight.recent')}</h3>
    <WeightRows items={recent.slice(0, 5)} onEdit={onEdit} />
  </section>
}

export default function History() {
  const st = useStore()
  const now = today()
  const [anchor, setAnchor] = useState(weekStart(st.date))
  const [sel, setSel] = useState(weekDays(anchor).includes(st.date) ? st.date : null)
  const days = useMemo(() => weekDays(anchor).map(date => {
    const entries = st.diary.filter(e => !e.deleted && e.date === date)
    const tot = sum(entries), target = targetOn(st, date)
    return { date, ...tot, n: entries.length, target: target ? target.kcal : 0, future: date > now }
  }), [anchor, st.diary, st.targets])   // eslint-disable-line react-hooks/exhaustive-deps
  const logged = days.filter(d => d.n > 0)
  const avg = k => (logged.length ? logged.reduce((a, d) => a + d[k], 0) / logged.length : 0)
  // bilans tygodnia: suma (zjedzone − cel) z dni z wpisami i celem; dni bez wpisów nie udają „zera kcal”
  const zCelem = logged.filter(d => d.target > 0)
  const bilans = zCelem.reduce((a, d) => a + d.kcal - d.target, 0)
  const wCelu = zCelem.filter(d => Math.abs(d.kcal - d.target) <= d.target * 0.1).length
  const [wsheet, setWsheet] = useState(null)
  const wpoints = useMemo(() => { const out = []; for (let k = 13; k >= 0; k--) { const d = addDays(now, -k); const v = readingOn(st, d, 'waga'); if (v != null) out.push({ date: d, v }) } return out }, [st.readings])   // eslint-disable-line react-hooks/exhaustive-deps
  const thisWeek = anchor === weekStart(now)
  const openDay = d => { st.setDate(d); go('/') }
  const selDay = days.find(d => d.date === sel)

  return <div className="page history">
    <PageHeader title={t('common.tab.history')} sub={thisWeek ? t('history.thisWeek') : weekLabel(anchor)}>
      {!thisWeek && <button type="button" className="btn sm tinted" onClick={() => { setAnchor(weekStart(now)); setSel(now) }}>{t('history.thisWeek')}</button>}
      <IconButton icon="chevronLeft" label={t('history.prevWeek')} onClick={() => { setAnchor(addDays(anchor, -7)); setSel(null) }} />
      <IconButton icon="chevronRight" label={t('history.nextWeek')} disabled={thisWeek} onClick={() => { setAnchor(addDays(anchor, 7)); setSel(null) }} />
    </PageHeader>
    <div className="cols">
      <div>
        <section className="card" aria-label={t('history.chart.aria')}>
          <div className="card-h"><h2>{t('history.calories')}</h2><span className="muted small">{selDay ? `${dayName(selDay.date)}: ${selDay.n ? num(selDay.kcal) + ' kcal' : t('history.noEntries')}` : t('history.tapDay')}</span></div>
          <WeekChart days={days} sel={sel} onSel={setSel} />
          {logged.length ? <div className="avg">
            <div className="avg-k"><span>{t('history.avg.daily')}</span><b>{num(avg('kcal'))}</b><small>{t('history.avg.sub', { days: count(logged.length, DZIEN) })}</small></div>
            <div className="avg-m">{MACROS.map(m => <div key={m.key} className={m.cls}><span><i className="mdot" aria-hidden="true" />{LABELS[m.key]}</span><b>{num(avg(m.key))}{NBSP}g</b></div>)}</div>
          </div> : null}
          {zCelem.length > 0 && <div className="week-sum" aria-label={t('history.week.aria')}>
            <div><span>{t('history.week.balance')}</span><b>{bilans > 0 ? '+' : bilans < 0 ? '−' : ''}{num(Math.abs(bilans))}{NBSP}kcal</b></div>
            <div><span>{t('history.week.inGoal')}</span><b>{t('history.week.inGoalValue', { n: wCelu, total: zCelem.length })}</b></div>
            <div><span>{t('history.week.fibre')}</span><b>{num(avg('blonnik'))}{NBSP}g</b></div>
          </div>}
        </section>
        <WeightCard points={wpoints} recent={weights(st)} onAdd={() => setWsheet('new')} onEdit={setWsheet} />
      </div>
      <div>
        {logged.length ? <><h2 className="sect-t">{t('history.days')}</h2>
          <div className="sect-b">
            {days.filter(d => !d.future).reverse().map(d => <button key={d.date} type="button" className={'lrow tap dayrow' + (d.date === sel ? ' sel' : '')} onClick={() => openDay(d.date)}>
              <span className="daybadge"><small>{dayShort(d.date)}</small><b>{dayNum(d.date)}</b></span>
              <span className="lrow-m"><span className="lrow-t">{d.n ? <>{num(d.kcal)}{NBSP}kcal{d.target > 0 && <span className="day-vs">{d.kcal > d.target ? t('history.day.over', { n: num(d.kcal - d.target) }) : t('history.day.left', { n: num(d.target - d.kcal) })}</span>}</> : <span className="muted">{t('history.noEntriesCap')}</span>}</span>
                {d.n > 0 && <MacroLine n={d} />}</span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>)}
          </div></>
          : <EmptyState icon="chart" title={t('history.empty.title')} text={t('history.empty.text')}>
            <Button variant="tinted" size="sm" onClick={() => openDay(now)}>{t('history.empty.go')}</Button></EmptyState>}
      </div>
    </div>
    {wsheet && <WeightSheet reading={wsheet === 'new' ? null : wsheet} onClose={() => setWsheet(null)} />}
  </div>
}
