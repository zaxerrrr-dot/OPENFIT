// Cele: kcal i makro na zwykły dzień, osobny cel na dni treningowe (wzorzec tygodnia), kalkulator
// z wagi/wzrostu/wieku. Makro wpisuje się w gramach; obok widać, ile to energii i procent.
import { useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, PageHeader, NumberField, Section, Switch, Notice } from '../components/ui.jsx'
import { EnergySplit } from '../components/meters.jsx'
import { useStore, lastWeight, profileOf, proposalFor } from '../store.js'
import { DEFAULT_TARGET, DEFAULT_SPLIT, splitOf, macrosFromKcal, balanceMacros, kcalOfMacros, macrosFromWeight } from '../lib/goals.js'
import { GRANICE, brakiProfilu } from '../lib/algorytm-celow.js'
import { LABELS } from '../lib/nutri.js'
import { num, NBSP } from '../lib/format.js'
import { today, dayShort, dayName } from '../lib/dates.js'
import { go, back } from '../lib/router.js'
import { t } from '../i18n/index.js'

// dni tygodnia od poniedziałku (numer jak w Date.getDay); nazwy wg języka z lib/dates.js – 1.01.2024 to poniedziałek
const DNI = [1, 2, 3, 4, 5, 6, 0]
const refDay = d => `2024-01-0${d || 7}`
const MACRO = [['bialko', 4, 'm-b'], ['tluszcz', 9, 'm-t'], ['wegle', 4, 'm-w']]

// Makro ustawiają się same z celu kcal: domyślnie 25/30/45% energii, a po ręcznej zmianie gramów – w proporcjach
// użytkownika (lib/goals.js). Proporcje pamiętamy osobno od gramów, żeby wpisywanie kcal cyfra po cyfrze ich nie gubiło.
const fiberFor = kcal => Math.round(kcal * GRANICE.blonnikNa1000 / 1000)
function TargetFields({ t: tg, onChange, weight = null, profil = null }) {
  const split = useRef(splitOf(tg) || DEFAULT_SPLIT)
  const auto = useRef(false)   // ostatnia zmiana gramów przyszła z przeliczenia kcal, nie od użytkownika
  useEffect(() => {
    if (auto.current) { auto.current = false; return }
    split.current = splitOf(tg) || split.current
  }, [tg.bialko, tg.tluszcz, tg.wegle])   // eslint-disable-line react-hooks/exhaustive-deps
  // błonnik idzie za kcal (14 g na 1000 kcal), dopóki nie wpiszesz własnej wartości
  const fiberAuto = tg.blonnik == null || tg.blonnik === fiberFor(tg.kcal || 0)
  const setKcal = v => { auto.current = true; onChange({ kcal: v, ...(v > 0 ? macrosFromKcal(v, split.current) : {}), ...(fiberAuto ? { blonnik: v > 0 ? fiberFor(v) : null } : {}) }) }
  const fromMacros = kcalOfMacros(tg)
  const diff = (tg.kcal || 0) - fromMacros
  const pct = k => Math.round((split.current[k] || 0) * 100)
  return <>
    <NumberField big label={t('common.nut.kcal')} unit="kcal" decimal={false} value={tg.kcal} onChange={setKcal} aria-label={t('goals.energyAria')} />
    <div className="macro-grid">
      {MACRO.map(([k, f, cls]) => <div key={k} className={'macro-f ' + cls}>
        <NumberField label={<><i className="mdot" aria-hidden="true" />{LABELS[k]}</>} unit="g" decimal={false} value={tg[k]} onChange={v => onChange({ [k]: v })} aria-label={LABELS[k]} />
        <span className="macro-pct">{tg.kcal > 0 && tg[k] != null ? t('goals.pctEnergy', { pct: Math.round(tg[k] * f / tg.kcal * 100) }) : NBSP}</span>
      </div>)}
    </div>
    <EnergySplit n={tg} />
    <p className="field-hint macro-hint">{t('goals.macroHint', { b: pct('bialko'), t: pct('tluszcz'), w: pct('wegle') })}</p>
    {weight > 0 && tg.kcal > 0 && <Button variant="tinted" size="sm" icon="scale" style={{ marginTop: 10 }} onClick={() => onChange(macrosFromWeight(tg.kcal, weight, profil))}>
      {t('goals.fromWeight', { kg: num(weight, 1) })}</Button>}
    {tg.kcal > 0 && Math.abs(diff) > 5 && <Notice kind="info" icon="calculator" action={<button type="button" className="notice-a" onClick={() => { auto.current = true; onChange(balanceMacros(tg)) }}>{t('goals.balance')}</button>}>
      {diff > 0 ? t('goals.macroShort', { kcal: num(fromMacros), diff: num(diff) }) : t('goals.macroOver', { kcal: num(fromMacros), diff: num(-diff) })}</Notice>}
    <NumberField label={t('common.nut.blonnik')} unit="g" decimal={false} value={tg.blonnik} onChange={v => onChange({ blonnik: v })} className="mt-s" />
    <p className="field-hint macro-hint">{fiberAuto ? t('goals.fiberAuto') : t('goals.fiberOwn')}</p>
  </>
}

export default function Goals() {
  const st = useStore()
  const live = st.targets.filter(x => !x.deleted)
  const base0 = live.find(x => x.rodzaj === 'domyslny')
  const tr0 = live.find(x => x.rodzaj === 'trening')
  const [base, setBase] = useState(() => base0 || { ...DEFAULT_TARGET, kcal: null, bialko: null, tluszcz: null, wegle: null, blonnik: null })
  const [tr, setTr] = useState(() => tr0 || null)
  const profil = profileOf(st)
  const propozycja = proposalFor(st)
  const zProfilu = propozycja && base0 && base0.kalkulator && base0.kalkulator.wersja === 2 && base0.kcal === propozycja.kcal
  const waga = (lastWeight(st) || {}).wartosc || null   // ostatni pomiar (ręczny albo z Apple Zdrowia)
  const [dirty, setDirty] = useState(false)
  const upB = p => { setBase(x => ({ ...x, ...p })); setDirty(true) }
  const upT = p => { setTr(x => ({ ...x, ...p })); setDirty(true) }
  const valid = base.kcal > 0 && (!tr || (tr.kcal > 0 && (tr.dniTygodnia || []).length > 0))
  const save = () => {
    st.save('targets', { ...base, id: 'domyslny', rodzaj: 'domyslny', od: base.od ?? null })
    if (tr) st.save('targets', { ...tr, id: 'trening', rodzaj: 'trening', od: tr.od ?? null })
    else if (tr0) st.remove('targets', 'trening')
    setDirty(false); st.showToast(t('goals.saved')); back('/')
  }
  const toggleDay = d => upT({ dniTygodnia: (tr.dniTygodnia || []).includes(d) ? tr.dniTygodnia.filter(x => x !== d) : [...(tr.dniTygodnia || []), d] })
  return <div className="page narrow goals">
    <PageHeader title={t('goals.title')} onBack={() => back('/wiecej')} />
    {!base0 && <Notice kind="info" icon="target" action={<button type="button" className="notice-a" onClick={() => go('/profil')}>{t('goals.calc')}</button>}>
      {t('goals.intro')}</Notice>}
    <section className="card">
      <div className="card-h"><h2>{t('goals.normalDay')}</h2><Button variant="tinted" size="sm" icon="calculator" onClick={() => go('/profil')}>{profil && !brakiProfilu(profil).length ? t('goals.calcFromProfile') : t('goals.calcGoal')}</Button></div>
      {base0 && propozycja && <p className="field-hint goal-src">{zProfilu ? t('goals.srcProfile', { kg: num(propozycja.waga, 1), kcal: num(propozycja.tdee) }) : t('goals.srcManual', { kcal: num(propozycja.kcal) })}</p>}
      <TargetFields t={base} onChange={upB} weight={waga} profil={profil} />
    </section>

    <Section footer={t('goals.training.footer')}>
      <div className="lrow"><span className="lrow-i" style={{ '--tint': 'var(--orange)' }}><Icon name="dumbbell" /></span>
        <span className="lrow-m"><span className="lrow-t">{t('goals.training.switch')}</span><span className="lrow-s">{t('goals.training.sub')}</span></span>
        <Switch checked={!!tr} label={t('goals.training.switch')} onChange={on => { setTr(on ? (tr0 || { ...base, id: 'trening', rodzaj: 'trening', kcal: base.kcal ? base.kcal + 300 : null, wegle: base.wegle != null ? base.wegle + 75 : null, dniTygodnia: [1, 3, 5] }) : null); setDirty(true) }} /></div>
    </Section>
    {tr && <section className="card">
      <div className="card-h"><h2>{t('goals.training.day')}</h2></div>
      <span className="numf-l">{t('goals.training.days')}</span>
      <div className="dow" role="group" aria-label={t('goals.training.days')}>
        {DNI.map(d => <button key={d} type="button" aria-pressed={(tr.dniTygodnia || []).includes(d)} aria-label={dayName(refDay(d))} className={(tr.dniTygodnia || []).includes(d) ? 'on' : ''} onClick={() => toggleDay(d)}>{dayShort(refDay(d))}</button>)}
      </div>
      {!(tr.dniTygodnia || []).length && <p className="field-err">{t('goals.training.needDay')}</p>}
      <TargetFields t={tr} onChange={upT} weight={waga} profil={profil} />
    </section>}
    {dirty && <div className="savebar"><Button variant="primary" onClick={save} disabled={!valid}>{t('goals.save')}</Button></div>}
  </div>
}
