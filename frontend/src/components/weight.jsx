// Waga wpisywana ręcznie (PWA, przeglądarka, a na iPhonie obok pomiarów z Apple Zdrowia): arkusz dodania /
// edycji (kg z jednym miejscem po przecinku, data – domyślnie dziś, opcjonalna godzina) i lista pomiarów.
import { useState } from 'react'
import Icon from './Icon.jsx'
import { Button, Sheet, NumberField } from './ui.jsx'
import { useStore, lastWeight } from '../store.js'
import { num, NBSP } from '../lib/format.js'
import { today, relLabel, relLower, longDate } from '../lib/dates.js'
import { t } from '../i18n/index.js'

const pad = n => String(n).padStart(2, '0')
export const timeOf = at => { if (!at) return ''; const d = new Date(at); return `${pad(d.getHours())}:${pad(d.getMinutes())}` }
export const isManual = r => r.zrodlo === 'reczny'
export const validWeight = kg => kg != null && kg >= 20 && kg <= 400

export function WeightSheet({ reading = null, date: date0, onClose }) {
  const st = useStore()
  const prev = lastWeight(st)
  const [kg, setKg] = useState(reading ? reading.wartosc : prev ? prev.wartosc : null)
  const [date, setDate] = useState(reading ? reading.date : (date0 && date0 <= today() ? date0 : today()))
  const [time, setTime] = useState(reading ? timeOf(reading.at) : '')
  const ok = validWeight(kg) && date && date <= today()
  const save = () => {
    st.saveWeight({ id: reading ? reading.id : null, date, time, kg })
    st.showToast(reading ? t('common.weight.fixed') : t('common.weight.saved', { kg: num(kg, 1) }))
    onClose()
  }
  const del = () => {
    st.remove('readings', reading.id)
    st.showToast(t('common.weight.deleted'), { name: t('common.undo'), run: () => st.restore('readings', reading) })
    onClose()
  }
  return <Sheet title={reading ? t('common.weight.editTitle') : t('common.weight.addTitle')} onClose={onClose} footer={<>
    <Button variant="primary" onClick={save} disabled={!ok}>{reading ? t('common.save') : t('common.weight.saveNew')}</Button>
    {reading && <Button variant="ghost" className="danger-text" icon="trash" onClick={del}>{t('common.weight.delete')}</Button>}
  </>}>
    <NumberField big label={t('common.weight.label')} unit="kg" value={kg} max={400} aria-label={t('common.weight.aria')} autoFocus
      onChange={v => setKg(v == null ? null : Math.round(v * 10) / 10)} />
    {kg != null && !validWeight(kg) && <p className="field-err">{t('common.weight.range')}</p>}
    <div className="grid2 mt-s">
      <label className="fieldl"><span className="numf-l">{t('common.weight.date')}</span><input className="field" type="date" value={date} max={today()} aria-label={t('common.weight.dateAria')} onChange={e => e.target.value && setDate(e.target.value)} /></label>
      <label className="fieldl"><span className="numf-l">{t('common.weight.time')}</span><input className="field" type="time" value={time} aria-label={t('common.weight.timeAria')} onChange={e => setTime(e.target.value)} /></label>
    </div>
    <p className="muted small">{reading ? t('common.weight.manualHint') : prev ? t('common.weight.lastHint', { kg: num(prev.wartosc, 1), when: relLower(prev.date), date: longDate(prev.date) }) : t('common.weight.firstHint')} {t('common.weight.goalsHint')}</p>
  </Sheet>
}

// Wiersze pomiarów: ręczne otwierają arkusz poprawki, te z Apple Zdrowia są tylko do odczytu.
export function WeightRows({ items, onEdit }) {
  return <div className="sect-b wrows">
    {items.map(r => { const manual = isManual(r); const Tag = manual ? 'button' : 'div'
      return <Tag key={r.id} type={manual ? 'button' : undefined} className={'lrow' + (manual ? ' tap' : '')} onClick={manual ? () => onEdit(r) : undefined}
        aria-label={manual ? t('common.weight.editAria', { kg: num(r.wartosc, 1), date: longDate(r.date) }) : undefined}>
        <span className="lrow-m"><span className="lrow-t"><b>{num(r.wartosc, 1)}{NBSP}kg</b><span className={'tag' + (manual ? '' : ' web')}>{manual ? t('common.weight.manual') : t('common.weight.health')}</span></span>
          <span className="lrow-s">{relLabel(r.date)}, {longDate(r.date)}{r.at && manual ? ` · ${timeOf(r.at)}` : ''}</span></span>
        {manual && <span className="lrow-c"><Icon name="pencil" /></span>}
      </Tag> })}
  </div>
}
