// Dziś: pierścień kcal + paski makro, posiłki dnia, bilans ze spalonymi. Dzień wybiera się paskiem
// tygodnia albo strzałkami; każdy posiłek ma własne „+” (1. dotknięcie drogi „dodaj produkt”).
import { useMemo, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, IconButton, ActionSheet, Confirm, Sheet, EmptyState, NumberField } from '../components/ui.jsx'
import { Ring, MacroBars, MacroLine } from '../components/meters.jsx'
import { ProductSheet, QuickKcalSheet, isQuick, isPending } from '../components/product.jsx'
import { WeightNudge } from './Profile.jsx'
import { useStore, entriesOn, targetOn, readingOn, weights, noteOn, profileOf } from '../store.js'
import { WeightSheet, WeightRows, isManual } from '../components/weight.jsx'
import { MEALS, sum, byMeal } from '../lib/nutri.js'
import { num, NBSP, amountLabel, count, POZYCJA } from '../lib/format.js'
import { today, addDays, weekDays, dayShort, dayNum, relLabel, relLower, longDate, dayName, diffDays } from '../lib/dates.js'
import { go } from '../lib/router.js'
import { entryUnit } from '../lib/nutri.js'
import { t, rich } from '../i18n/index.js'

// jednostka kontraktu „porcja” w języku interfejsu; nazwy porcji z baz zostają jak w bazie
const unitLabel = u => (u === 'porcja' ? t('common.unit.porcja') : u)

export function WeekStrip({ date, onPick }) {
  const diary = useStore(s => s.diary), targets = useStore(s => s.targets)
  const now = today()
  const days = weekDays(date)
  return <div className="wstrip" role="tablist" aria-label={t('today.week.aria')}>
    {days.map(d => {
      const kcal = sum(diary.filter(e => !e.deleted && e.date === d)).kcal
      const tg = targetOn({ targets }, d)
      const frac = tg && tg.kcal > 0 ? Math.min(1, kcal / tg.kcal) : 0
      return <button key={d} type="button" role="tab" aria-selected={d === date} className={'wday' + (d === date ? ' on' : '') + (d === now ? ' now' : '') + (d > now ? ' future' : '')}
        aria-label={kcal ? t('today.week.day', { day: dayName(d), date: longDate(d), kcal: num(kcal) }) : t('today.week.dayEmpty', { day: dayName(d), date: longDate(d) })} onClick={() => onPick(d)}>
        <span className="wday-n">{dayShort(d)}</span>
        <span className="wday-d">{dayNum(d)}</span>
        <span className="wday-bar" aria-hidden="true"><i style={{ width: Math.round(frac * 100) + '%' }} /></span>
      </button>
    })}
  </div>
}

function BurnedSheet({ date, onClose, onWeight }) {
  const st = useStore()
  const auto = st.readings.some(r => !r.deleted && r.date === date && r.rodzaj === 'energia_aktywna' && r.zrodlo === 'apple_health')
  const [kcal, setKcal] = useState(readingOn(st, date, 'energia_aktywna'))
  const dayWeights = weights(st).filter(r => r.date === date)
  const add = st.setting('doliczaj_spalone', false)
  const save = () => { if (!auto) st.setReading(date, 'energia_aktywna', kcal); onClose() }
  return <Sheet title={t('today.burned.title')} onClose={onClose} footer={<Button variant="primary" onClick={save}>{auto ? t('common.done') : t('common.save')}</Button>}>
    <p className="muted small" style={{ marginBottom: 14 }}>{auto
      ? t('today.burned.auto')
      : t('today.burned.manual')}</p>
    <NumberField label={t('today.burned.field')} unit="kcal" decimal={false} value={kcal} onChange={setKcal} disabled={auto} />
    <label className="lrow solo">
      <span className="lrow-m"><span className="lrow-t">{t('today.burned.addToGoal')}</span><span className="lrow-s">{t('today.burned.addToGoalHint')}</span></span>
      <button type="button" role="switch" aria-checked={!!add} className={'sw' + (add ? ' on' : '')} onClick={() => st.setSetting('doliczaj_spalone', !add)}><span className="knob" /></button>
    </label>
    <h4 className="sect-t" style={{ marginTop: 20 }}>{dayWeights.length ? t('today.burned.weight') : t('today.burned.weightNone')}</h4>
    {dayWeights.length > 0 && <WeightRows items={dayWeights} onEdit={r => onWeight(r)} />}
    <Button variant="tinted" icon="plus" style={{ marginTop: dayWeights.length ? 10 : 0 }} onClick={() => onWeight(null)}>{t('today.addWeight')}</Button>
  </Sheet>
}

const WODA_KROK = 250
function WaterSheet({ date, onClose }) {
  const st = useStore()
  const ml = readingOn(st, date, 'woda') || 0
  const cel = st.setting('cel_wody', 2000)
  return <Sheet title={t('today.water.title')} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>{t('common.done')}</Button>}>
    <NumberField big label={t('today.water.drunk')} unit="ml" decimal={false} max={20000} value={ml || null} aria-label={t('today.water.drunkAria')} onChange={v => st.addWater(date, (v || 0) - ml)} />
    <div className="quick" role="group" aria-label={t('today.water.addGroup')}>
      {[150, 250, 330, 500].map(v => <button key={v} type="button" className="chip nocap" onClick={() => st.addWater(date, v)}>+{v}{NBSP}ml</button>)}
      {ml > 0 && <button type="button" className="chip nocap" onClick={() => st.addWater(date, -Math.min(ml, WODA_KROK))}>−{Math.min(ml, WODA_KROK)}{NBSP}ml</button>}
    </div>
    <NumberField label={t('today.water.goal')} unit="ml" decimal={false} max={10000} value={cel} className="mt-s" aria-label={t('today.water.goalAria')} onChange={v => st.setSetting('cel_wody', v > 0 ? v : 2000)} />
    <p className="muted small" style={{ marginTop: 10 }}>{t('today.water.hint')}</p>
  </Sheet>
}
function NoteSheet({ date, onClose }) {
  const st = useStore()
  const [text, setText] = useState(noteOn(st, date))
  const had = !!noteOn(st, date)
  const save = () => { st.setNote(date, text); st.showToast(text.trim() ? t('today.note.saved') : t('today.note.deleted')); onClose() }
  return <Sheet title={t('today.note.title', { day: relLower(date), date: longDate(date) })} onClose={onClose} footer={<>
    <Button variant="primary" onClick={save} disabled={!text.trim() && !had}>{t('common.save')}</Button>
    {had && <Button variant="ghost" className="danger-text" icon="trash" onClick={() => { const prev = noteOn(st, date); st.setNote(date, ''); st.showToast(t('today.note.deleted'), { name: t('common.undo'), run: () => st.setNote(date, prev) }); onClose() }}>{t('today.note.delete')}</Button>}
  </>}>
    <textarea className="field note-in" rows={5} maxLength={2000} autoFocus value={text} placeholder={t('today.note.placeholder')} aria-label={t('today.note.aria')} onChange={e => setText(e.target.value)} />
    <p className="muted small" style={{ marginTop: 8 }}>{t('today.note.private')}</p>
  </Sheet>
}

function CopySheet({ title, entries, fromDate, meal, onClose }) {
  const st = useStore()
  const now = today()
  const [to, setTo] = useState(fromDate === now ? addDays(now, 1) : now)
  const [toMeal, setToMeal] = useState(meal || null)
  const days = [addDays(now, -1), now, addDays(now, 1), addDays(now, 2)].filter(d => meal || d !== fromDate)
  const run = () => {
    const made = st.copyEntries(entries, to, meal ? toMeal : null)
    st.showToast(t('today.copy.toast', { count: count(made.length, POZYCJA), day: relLower(to) }), { name: t('common.undo'), run: () => st.removeEntries(made) })
    onClose()
  }
  return <Sheet title={title} onClose={onClose} footer={<Button variant="primary" onClick={run} disabled={!entries.length || (to === fromDate && toMeal === meal)}>{t('today.copy.submit', { count: count(entries.length, POZYCJA) })}</Button>}>
    <span className="numf-l">{t('today.copy.toDay')}</span>
    <div className="chips fit" role="radiogroup" aria-label={t('today.copy.dayAria')}>
      {days.map(d => <button key={d} type="button" role="radio" aria-checked={d === to} className={'chip nocap' + (d === to ? ' on' : '')} onClick={() => setTo(d)}>{t('today.copy.dayChip', { day: relLabel(d), date: longDate(d) })}</button>)}
    </div>
    <label className="datef"><span className="numf-l">{t('today.copy.otherDay')}</span><input type="date" className="field" value={to} onChange={e => e.target.value && setTo(e.target.value)} /></label>
    {meal && <><span className="numf-l" style={{ marginTop: 14 }}>{t('today.copy.toMeal')}</span>
      <div className="chips fit" role="radiogroup" aria-label={t('common.meal')}>
        {MEALS.map(m => <button key={m.id} type="button" role="radio" aria-checked={m.id === toMeal} className={'chip nocap' + (m.id === toMeal ? ' on' : '')} onClick={() => setToMeal(m.id)}>{m.name}</button>)}
      </div></>}
  </Sheet>
}

function MealCard({ meal, entries, date, onEntry, onMenu }) {
  const tot = sum(entries)
  const add = () => go(`/dodaj/${meal.id}`)
  if (!entries.length) return <div className="meal empty-meal">
    <button type="button" className="meal-h tap" onClick={add} aria-label={t('today.meal.addTo', { meal: meal.name })}>
      <span className="meal-i"><Icon name={meal.icon} /></span>
      <span className="meal-n">{meal.name}</span>
      <span className="meal-add"><Icon name="plus" /></span>
    </button>
  </div>
  return <section className="meal" aria-label={meal.name}>
    <div className="meal-h">
      <span className="meal-i"><Icon name={meal.icon} /></span>
      <div className="meal-m">
        <h2 className="meal-n">{meal.name}</h2>
        <div className="meal-s"><b>{num(tot.kcal)}{NBSP}kcal</b><MacroLine n={tot} /></div>
      </div>
      <IconButton icon="more" label={t('today.meal.more', { meal: meal.name })} className="quiet" onClick={onMenu} />
      <button type="button" className="meal-add" onClick={add} aria-label={t('today.meal.addTo', { meal: meal.name })}><Icon name="plus" /></button>
    </div>
    <ul className="meal-l">
      {entries.map(e => <li key={e.id}>
        <button type="button" className="entry" onClick={() => onEntry(e)}>
          <span className="entry-m">
            <span className="entry-t">{e.name}{e.szacunek && <span className="tag est">{t('today.tag.estimate')}</span>}{/^z internetu/.test(e.note || '') && <span className="tag web">{t('today.tag.web')}</span>}{isPending(e) && <span className="tag warn">{t('today.tag.pending')}</span>}</span>
            <span className="entry-s">{isQuick(e) ? t('today.entry.quick') : <>{amountLabel(e.qty, unitLabel(entryUnit(e)))}{e.unit !== 'g' && e.unit !== 'ml' ? ` · ${num(e.grams)}${NBSP}g` : ''}</>}</span>
          </span>
          <span className="entry-k">{num(e.wartosci.kcal)}<small>kcal</small></span>
        </button>
      </li>)}
    </ul>
  </section>
}

export default function Today() {
  const st = useStore()
  const date = st.date, now = today()
  const entries = useMemo(() => entriesOn(st, date), [st.diary, date])   // eslint-disable-line react-hooks/exhaustive-deps
  const meals = useMemo(() => byMeal(entries), [entries])
  const totals = useMemo(() => sum(entries), [entries])
  const target = targetOn(st, date)
  const burned = readingOn(st, date, 'energia_aktywna') || 0
  const waga = readingOn(st, date, 'waga')
  const addBurned = st.setting('doliczaj_spalone', false)
  const woda = readingOn(st, date, 'woda') || 0
  const celWody = st.setting('cel_wody', 2000)
  const notatka = noteOn(st, date)
  const profil = profileOf(st)
  const [extra, setExtra] = useState(false)
  const [sheet, setSheet] = useState(null)
  const yesterday = entriesOn(st, addDays(date, -1))
  const loadingFirst = st.sync === 'syncing' && !st.lastSync && !st.diary.length && !st.targets.length

  const dayMenu = [
    { name: t('today.menu.copyDay'), icon: 'copy', disabled: !entries.length, run: () => setSheet({ copy: { title: t('today.menu.copyDayTitle'), entries, fromDate: date } }) },
    { name: diffDays(date, now) === 0 ? t('today.menu.pasteYesterday') : t('today.menu.pastePrev'), icon: 'history', disabled: !yesterday.length,
      hint: yesterday.length ? t('today.menu.prevHint', { count: count(yesterday.length, POZYCJA), kcal: num(sum(yesterday).kcal) }) : t('today.menu.prevEmpty'),
      run: () => { const made = st.copyEntries(yesterday, date); st.showToast(t('today.pasted', { count: count(made.length, POZYCJA) }), { name: t('common.undo'), run: () => st.removeEntries(made) }) } },
    { name: t('today.burned.title'), icon: 'flame', run: () => setSheet({ burned: true }) },
    { name: notatka ? t('today.menu.noteEdit') : t('today.menu.noteAdd'), icon: 'pencil', run: () => setSheet({ note: true }) },
    { name: t('today.menu.goals'), icon: 'target', run: () => go('/cele') },
    { name: t('today.menu.clear'), icon: 'trash', danger: true, disabled: !entries.length, run: () => setSheet({ clear: true }) }
  ]
  const mealMenu = m => [
    { name: t('today.mealMenu.copy'), icon: 'copy', run: () => setSheet({ copy: { title: t('today.mealMenu.copyTitle', { meal: m.name }), entries: meals[m.id], fromDate: date, meal: m.id } }) },
    { name: t('today.mealMenu.saveRecipe'), icon: 'book', run: () => {
      const r = st.save('recipes', { id: 'p-' + Date.now().toString(36), nazwa: t('today.mealMenu.recipeName', { meal: m.name, date: longDate(date) }), porcje: 1, wagaGotowego: null, ulubiony: false, note: null,
        skladniki: meals[m.id].map(e => ({ src: e.src ?? null, productId: e.productId ?? null, name: e.name, grams: e.grams, na100: e.na100 })) })
      go('/przepis/' + r.id)
    } },
    { name: t('today.mealMenu.delete'), icon: 'trash', danger: true, run: () => {
      const list = meals[m.id]; st.removeEntries(list)
      st.showToast(t('today.mealMenu.deleted', { meal: m.name }), { name: t('common.undo'), run: () => list.forEach(e => st.restore('diary', e)) })
    } }
  ]
  const goal = target && target.kcal > 0 ? target.kcal + (addBurned ? burned : 0) : 0

  return <div className="page today">
    <header className="hdr day-hdr">
      <div>
        <h1>{relLabel(date)}</h1>
        <div className="sub">{Math.abs(diffDays(date, now)) <= 1 ? t('today.hdr.sub', { day: dayName(date), date: longDate(date) }) : longDate(date)}</div>
      </div>
      <div className="hdr-actions">
        {date !== now && <button type="button" className="btn sm tinted" onClick={() => st.setDate(now)}>{t('common.today')}</button>}
        <IconButton icon="chevronLeft" label={t('today.hdr.prev')} onClick={() => st.setDate(addDays(date, -1))} />
        <IconButton icon="chevronRight" label={t('today.hdr.next')} onClick={() => st.setDate(addDays(date, 1))} />
        <IconButton icon="more" label={t('today.hdr.more')} onClick={() => setSheet({ menu: dayMenu, title: t('today.copy.dayChip', { day: relLabel(date), date: longDate(date) }) })} />
      </div>
    </header>
    <WeekStrip date={date} onPick={st.setDate} />

    <WeightNudge />
    <div className="today-cols">
      <div className="today-side">
        <section className="card summary" aria-label={t('today.summary.aria')}>
          {loadingFirst ? <div className="summary-skel" aria-hidden="true"><span className="sk ring-sk" /><span className="sk" /><span className="sk" /><span className="sk" /></div> : <>
            <div className="summary-top">
              <div className="stat"><span className="stat-l"><Icon name="fork" />{t('today.summary.eaten')}</span><b>{num(totals.kcal)}</b><span className="stat-u">kcal</span></div>
              <Ring value={totals.kcal} target={target ? target.kcal : 0} burned={burned} addBurned={addBurned} />
              <button type="button" className="stat tap" onClick={() => setSheet({ burned: true })} aria-label={t('today.summary.burnedAria', { kcal: num(burned) })}>
                <span className="stat-l"><Icon name="flame" />{t('today.summary.burned')}</span><b>{burned ? num(burned) : '–'}</b><span className="stat-u">kcal</span></button>
            </div>
            {target
              ? <button type="button" className="goal-line" onClick={() => go('/cele')}>
                {t('today.goal.line', { kcal: num(goal) })}{target.rodzaj === 'trening' ? t('today.goal.training') : ''}{addBurned && burned ? t('today.goal.withBurned', { kcal: num(burned) }) : ''}<Icon name="chevronRight" /></button>
              : <button type="button" className="goal-line set" onClick={() => go(profil ? '/cele' : '/profil')}><Icon name="target" />{profil ? t('today.goal.set') : t('today.goal.calc')}<Icon name="chevronRight" /></button>}
            <MacroBars totals={totals} target={target} />
            <div className="water">
              <button type="button" className="water-m" onClick={() => setSheet({ water: true })} aria-label={t('today.water.aria', { value: num(woda), goal: num(celWody) })}>
                <span className="water-l"><Icon name="drop" />{rich('today.water.line', { value: num(woda), goal: num(celWody) })}</span>
                <span className="water-bar" aria-hidden="true"><i style={{ width: Math.min(100, Math.round(woda / celWody * 100)) + '%' }} /></span>
              </button>
              <button type="button" className="water-add" onClick={() => st.addWater(date, WODA_KROK)} aria-label={t('today.water.addAria', { ml: WODA_KROK })}><Icon name="plus" />{WODA_KROK}{NBSP}ml</button>
            </div>
            <div className="summary-foot">
              <span>{t('common.nut.blonnik')} <b>{num(totals.blonnik)}{target && target.blonnik ? ` / ${num(target.blonnik)}` : ''}{NBSP}g</b></span>
              {date <= now && (waga != null
                ? <button type="button" className="foot-btn" onClick={() => { const r = weights(st).find(x => x.date === date); setSheet(r && isManual(r) ? { weight: r } : { weight: 'new' }) }} aria-label={t('today.weight.aria', { kg: num(waga, 1) })}>{t('common.weight.label')} <b>{num(waga, 1)}{NBSP}kg</b><Icon name="pencil" /></button>
                : <button type="button" className="foot-btn add" onClick={() => setSheet({ weight: 'new' })}><Icon name="plus" />{t('today.addWeight')}</button>)}
            </div>
            {entries.length > 0 && <>
              <button type="button" className="disclose" aria-expanded={extra} onClick={() => setExtra(!extra)}>{t('today.extra.toggle')}<Icon name={extra ? 'chevronUp' : 'chevronDown'} /></button>
              {extra && <div className="extra" aria-label={t('today.extra.aria')}>
                {['cukry', 'nasycone', 'sol'].map(k => <div key={k}><span>{t(`common.nut.${k}.plain`)}</span><b>{num(totals[k], 1)}{NBSP}g</b></div>)}
                <p className="muted small">{t('today.extra.hint')}</p>
              </div>}
            </>}
          </>}
        </section>
        <button type="button" className="ai-entry" onClick={() => go('/asystent')}>
          <span className="ai-entry-i"><Icon name="sparkles" /></span>
          <span className="ai-entry-m"><b>{t('today.ai.title')}</b><span>{t('today.ai.sub')}</span></span>
          <Icon name="chevronRight" />
        </button>
      </div>

      <div className="today-main">
        {!entries.length && !loadingFirst && <EmptyState compact icon="fork" title={date === now ? t('today.empty.today') : t('today.empty.other')}
          text={t('today.empty.text')}>
          {yesterday.length > 0 && <Button variant="tinted" size="sm" icon="history" onClick={dayMenu[1].run}>{t('today.empty.paste')}</Button>}
        </EmptyState>}
        <div className="meals">
          {MEALS.map(m => <MealCard key={m.id} meal={m} entries={meals[m.id] || []} date={date}
            onEntry={e => setSheet(isQuick(e) ? { quick: e } : { entry: e })} onMenu={() => setSheet({ menu: mealMenu(m), title: m.name })} />)}
        </div>
        {notatka && <button type="button" className="daynote" onClick={() => setSheet({ note: true })} aria-label={t('today.note.editAria')}>
          <Icon name="pencil" /><span>{notatka}</span></button>}
      </div>
    </div>

    {sheet?.menu && <ActionSheet title={sheet.title} actions={sheet.menu} onClose={() => setSheet(null)} />}
    {sheet?.entry && <ProductSheet mode="edit" entry={sheet.entry} date={date} onClose={() => setSheet(null)} />}
    {sheet?.quick && <QuickKcalSheet entry={sheet.quick} date={date} onClose={() => setSheet(null)} />}
    {sheet?.water && <WaterSheet date={date} onClose={() => setSheet(null)} />}
    {sheet?.note && <NoteSheet date={date} onClose={() => setSheet(null)} />}
    {sheet?.copy && <CopySheet {...sheet.copy} onClose={() => setSheet(null)} />}
    {sheet?.burned && <BurnedSheet date={date} onClose={() => setSheet(null)} onWeight={r => setSheet({ weight: r || 'new' })} />}
    {sheet?.weight && <WeightSheet reading={sheet.weight === 'new' ? null : sheet.weight} date={date} onClose={() => setSheet(null)} />}
    {sheet?.clear && <Confirm title={t('today.clear.title')} text={t('today.clear.text', { count: count(entries.length, POZYCJA) })} confirm={t('today.menu.clear')}
      onConfirm={() => { st.removeEntries(entries); st.showToast(t('today.clear.done'), { name: t('common.undo'), run: () => entries.forEach(e => st.restore('diary', e)) }) }} onClose={() => setSheet(null)} />}
  </div>
}
