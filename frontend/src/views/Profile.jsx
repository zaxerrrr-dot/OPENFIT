// Profil i cel: ankieta przy pierwszym wejściu (krótkie kroki, każdy można pominąć), edycja profilu
// (#/profil) i propozycja celu z algorytmu (lib/algorytm-celow.js). Zasada: aplikacja PROPONUJE – cel zmienia
// się dopiero po „Zatwierdź”; ręczna edycja celu (#/cele) zawsze zostaje.
import { useMemo, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, PageHeader, NumberField, Segmented, Sheet, Notice } from '../components/ui.jsx'
import { EnergySplit } from '../components/meters.jsx'
import { BrandMark } from '../components/Brand.jsx'
import { WeightSheet } from '../components/weight.jsx'
import { useStore, profileOf, lastWeight, weightNudge } from '../store.js'
import { PRACA, TRENINGI, CELE, TEMPA, policzCel, brakiProfilu, bledyProfilu, wyjasnienie, opisOgraniczenia, opisUwagi } from '../lib/algorytm-celow.js'
import { LABELS } from '../lib/nutri.js'
import { num, numPlain, NBSP } from '../lib/format.js'
import { today, longDate, relLower } from '../lib/dates.js'
import { go, back } from '../lib/router.js'
import { APP } from '../lib/config.js'
import { t } from '../i18n/index.js'

const PLEC = [{ id: 'k', get name() { return t('profile.sex.k') } }, { id: 'm', get name() { return t('profile.sex.m') } }]
const MACRO = [['bialko', 'm-b'], ['tluszcz', 'm-t'], ['wegle', 'm-w']]
const PUSTY = { plec: null, rokUrodzenia: null, wzrost: null, waga: null, praca: 'siedzaca', treningi: 2, cel: 'utrzymac', tempo: 0.5, wagaDocelowa: null }
const tempoNazwa = (cel, tempo) => t('profile.pace.perWeek', { n: numPlain(tempo) })
const trenId = n => (TRENINGI.find(x => x.id >= (Number(n) || 0)) || TRENINGI[TRENINGI.length - 1]).id

// ---- pola ankiety (wspólne dla kroków ankiety i strony profilu) ----
function PoleOTobie({ p, up, err }) {
  return <>
    <span className="numf-l">{t('profile.sex')}</span>
    <Segmented options={PLEC} value={p.plec} onChange={plec => up({ plec })} label={t('profile.sex')} className={p.plec ? '' : 'seg-none'} />
    <p className="field-hint ank-hint">{t('profile.sex.hint')}</p>
    <NumberField label={t('profile.birthYear')} decimal={false} max={2100} value={p.rokUrodzenia} onChange={rokUrodzenia => up({ rokUrodzenia })} aria-label={t('profile.birthYear')} placeholder={t('profile.birthYear.placeholder')} />
    {err.rokUrodzenia && <p className="field-err">{err.rokUrodzenia}</p>}
  </>
}
function PoleCialo({ p, up, err, wagaLabel = t('common.weight.label') }) {
  return <>
    <div className="grid2">
      <NumberField label={t('profile.height')} unit="cm" decimal={false} max={300} value={p.wzrost} onChange={wzrost => up({ wzrost })} aria-label={t('profile.height.aria')} />
      <NumberField label={wagaLabel} unit="kg" max={500} value={p.waga} onChange={v => up({ waga: v == null ? null : Math.round(v * 10) / 10 })} aria-label={t('common.weight.aria')} />
    </div>
    {(err.wzrost || err.waga) && <p className="field-err">{err.wzrost || err.waga}</p>}
  </>
}
function PoleAktywnosc({ p, up }) {
  return <>
    <span className="numf-l">{t('profile.work')}</span>
    <div className="sect-b pick" role="radiogroup" aria-label={t('profile.work.aria')}>
      {PRACA.map(a => <button key={a.id} type="button" role="radio" aria-checked={p.praca === a.id} className="lrow tap" onClick={() => up({ praca: a.id })}>
        <span className="lrow-m"><span className="lrow-t">{a.name}</span><span className="lrow-s">{a.hint}</span></span>{p.praca === a.id && <span className="lrow-k"><Icon name="check" /></span>}</button>)}
    </div>
    <span className="numf-l mt-s">{t('profile.training')}</span>
    <div className="chips fit" role="radiogroup" aria-label={t('profile.training')}>
      {TRENINGI.map(x => <button key={x.id} type="button" role="radio" aria-checked={trenId(p.treningi) === x.id} aria-label={x.label} className={'chip nocap' + (trenId(p.treningi) === x.id ? ' on' : '')} onClick={() => up({ treningi: x.id })}>{x.name}</button>)}
    </div>
  </>
}
function PoleCel({ p, up, err, waga }) {
  return <>
    <span className="numf-l">{t('profile.goal')}</span>
    <Segmented options={CELE} value={p.cel} onChange={cel => up({ cel })} label={t('profile.goal')} />
    {p.cel !== 'utrzymac' && <>
      <span className="numf-l mt-s">{t('profile.pace')}</span>
      <div className="chips fit" role="radiogroup" aria-label={t('profile.pace')}>
        {TEMPA.map(x => <button key={x} type="button" role="radio" aria-checked={p.tempo === x} className={'chip nocap' + (p.tempo === x ? ' on' : '')} onClick={() => up({ tempo: x })}>{tempoNazwa(p.cel, x)}</button>)}
      </div>
      <p className="field-hint ank-hint">{p.tempo >= 0.75 ? t('profile.pace.fast') : p.tempo <= 0.25 ? t('profile.pace.slow') : t('profile.pace.medium')}</p>
      <NumberField label={t('profile.targetWeight')} unit="kg" max={500} value={p.wagaDocelowa} onChange={v => up({ wagaDocelowa: v })} aria-label={t('profile.targetWeight.aria')} placeholder={waga ? num(p.cel === 'schudnac' ? waga - 5 : waga + 3) : ''} />
      {err.wagaDocelowa && <p className="field-err">{err.wagaDocelowa}</p>}
    </>}
  </>
}

const linia = w => {
  const par = { rate: num(w.tempo, 2), tdee: num(w.tdee), fibre: num(w.blonnik) }
  return w.cel === 'utrzymac' ? t('profile.prop.line.keep', par) : w.cel === 'schudnac' ? t('profile.prop.line.lose', par) : t('profile.prop.line.gain', par)
}
// ---- propozycja: liczby, „skąd te liczby”, łagodne uwagi ----
export function ProposalView({ wynik, profil, stary = null, open = false }) {
  const [more, setMore] = useState(open)
  if (!wynik) return null
  const kroki = wyjasnienie(wynik, profil)
  // pokazujemy granicę, która faktycznie zadziałała ostatnia (minimum > BMR > 25%), bez wyliczanki wszystkich
  const o = wynik.ograniczenia
  const widoczne = o.filter(k => !(k === 'deficyt-25' && (o.includes('bmr') || o.includes('minimum'))) && !(k === 'bmr' && o.includes('minimum')) && !(k === 'minimum' && wynik.uwagi.includes('niskie-zapotrzebowanie')))
  const uwagi = [...widoczne.map(k => opisOgraniczenia(k, wynik, profil)), ...wynik.uwagi.map(opisUwagi)].filter(Boolean)
  const zmienil = stary && stary.kcal > 0 && stary.kcal !== wynik.kcal
  return <div className="prop" aria-label={t('profile.prop.aria')}>
    <div className="prop-k"><b>{num(wynik.kcal)}</b><span>{zmienil ? t('profile.prop.perDayNow', { now: num(stary.kcal) }) : t('profile.prop.perDay')}</span></div>
    <div className="prop-m">
      {MACRO.map(([k, cls]) => <div key={k} className={cls}><span><i className="mdot" aria-hidden="true" />{LABELS[k]}</span><b>{num(wynik[k])}{NBSP}g</b>
        {stary && stary[k] != null && stary[k] !== wynik[k] ? <small>{t('profile.prop.now', { n: num(stary[k]) })}</small> : <small>{Math.round(wynik[k] * (k === 'tluszcz' ? 9 : 4) / wynik.kcal * 100)}%</small>}</div>)}
    </div>
    <EnergySplit n={wynik} />
    <p className="prop-line">{linia(wynik)}</p>
    {uwagi.map(u => <Notice key={u} kind="info">{u}</Notice>)}
    <button type="button" className="disclose" aria-expanded={more} onClick={() => setMore(!more)}>{t('profile.prop.why')}<Icon name={more ? 'chevronUp' : 'chevronDown'} /></button>
    {more && <div className="prop-why">
      {kroki.map(k => <div key={k.nazwa} className="why"><div><b>{k.nazwa}</b><span>{k.opis}</span></div><em>{k.wartosc}</em></div>)}
      <p className="muted small">{t('profile.prop.disclaimer')}</p>
    </div>}
  </div>
}

// ---- ankieta na start ----
const KROKI = [
  { id: 'ty', get title() { return t('profile.onb.ty.title') }, get lead() { return t('profile.onb.ty.lead') } },
  { id: 'cialo', get title() { return t('profile.onb.cialo.title') }, get lead() { return t('profile.onb.cialo.lead') } },
  { id: 'ruch', get title() { return t('profile.onb.ruch.title') }, get lead() { return t('profile.onb.ruch.lead') } },
  { id: 'cel', get title() { return t('profile.onb.cel.title') }, get lead() { return t('profile.onb.cel.lead') } },
  { id: 'plan', get title() { return t('profile.onb.plan.title') }, get lead() { return t('profile.onb.plan.lead') } }
]
export function Onboarding() {
  const st = useStore()
  const waga0 = (lastWeight(st) || {}).wartosc || null
  const [p, setP] = useState(() => ({ ...PUSTY, ...(profileOf(st) || {}), ...(waga0 ? { waga: waga0 } : {}) }))
  const [i, setI] = useState(0)
  const [tried, setTried] = useState(false)
  const up = patch => setP(x => ({ ...x, ...patch }))
  const err = bledyProfilu(p)
  const krok = KROKI[i]
  const wynik = useMemo(() => policzCel(p), [p])
  const ok = krok.id === 'ty' ? (p.plec && p.rokUrodzenia != null && !err.rokUrodzenia)
    : krok.id === 'cialo' ? (p.wzrost > 0 && p.waga > 0 && !err.wzrost && !err.waga)
      : krok.id === 'cel' ? !err.wagaDocelowa : true
  const czysty = () => ({ ...p, treningi: trenId(p.treningi), tempo: p.cel === 'utrzymac' ? null : p.tempo, wagaDocelowa: p.cel === 'utrzymac' ? null : p.wagaDocelowa })
  const zapiszWage = () => { if (!lastWeight(st) && p.waga > 0) st.saveWeight({ date: today(), time: '', kg: p.waga }) }
  const next = () => { if (!ok) return setTried(true); setTried(false); setI(i + 1); window.scrollTo(0, 0) }
  const skip = () => {
    // zapisujemy to, co już wpisano (bez błędnych pól) – ankietę dokończysz w „Więcej → Profil i cel”
    const part = Object.fromEntries(Object.entries(czysty()).filter(([k, v]) => v != null && !err[k]))
    if (p.plec || p.rokUrodzenia || p.wzrost || p.waga) st.saveProfile(part)
    st.setSetting('ankieta', { pominieto: new Date().toISOString() })
    st.showToast(t('profile.onb.skipToast'))
  }
  const finish = manual => {
    const prof = czysty()
    zapiszWage()
    if (manual || !wynik) { st.saveProfile(prof); st.setSetting('ankieta', { zakonczono: new Date().toISOString() }); go('/cele'); return }
    st.applyProposal(wynik, prof)
    st.setSetting('ankieta', { zakonczono: new Date().toISOString() })
    st.showToast(t('profile.goalSet', { kcal: num(wynik.kcal) }))
    go('/', { replace: true })
  }
  return <main className="ank" aria-label={t('profile.onb.aria')}>
    <div className="ank-box">
      <header className="ank-top">
        {i > 0 ? <button type="button" className="nav-back" onClick={() => { setI(i - 1); setTried(false) }}><Icon name="chevronLeft" /><span>{t('common.back')}</span></button> : <BrandMark size={34} />}
        <div className="ank-dots" role="img" aria-label={t('profile.onb.step', { i: i + 1, n: KROKI.length })}>{KROKI.map((k, j) => <i key={k.id} className={j === i ? 'on' : j < i ? 'done' : ''} />)}</div>
        <button type="button" className="ank-skip" onClick={skip}>{t('profile.onb.skip')}</button>
      </header>
      <h1>{krok.title}</h1>
      <p className="ank-lead">{krok.lead}</p>
      <div className="ank-body">
        {krok.id === 'ty' && <PoleOTobie p={p} up={up} err={tried || p.rokUrodzenia > 999 ? err : {}} />}
        {krok.id === 'cialo' && <PoleCialo p={p} up={up} err={tried ? err : {}} />}
        {krok.id === 'ruch' && <PoleAktywnosc p={p} up={up} />}
        {krok.id === 'cel' && <PoleCel p={p} up={up} err={err} waga={p.waga} />}
        {krok.id === 'plan' && (wynik ? <ProposalView wynik={wynik} profil={czysty()} /> : <Notice kind="info">{t('profile.onb.noData')}</Notice>)}
        {tried && !ok && krok.id === 'ty' && !p.plec && <p className="field-err">{t('profile.onb.err.sex')}</p>}
        {tried && !ok && krok.id === 'ty' && p.plec && p.rokUrodzenia == null && <p className="field-err">{t('profile.onb.err.birthYear')}</p>}
        {tried && !ok && krok.id === 'cialo' && !(p.wzrost > 0 && p.waga > 0) && <p className="field-err">{t('profile.onb.err.body')}</p>}
      </div>
      <div className="ank-foot stack">
        {krok.id === 'plan'
          ? <><Button variant="primary" disabled={!wynik} onClick={() => finish(false)}>{wynik ? t('profile.approveKcal', { kcal: num(wynik.kcal) }) : t('profile.approve')}</Button>
            <Button variant="ghost" onClick={() => finish(true)}>{t('profile.onb.manual')}</Button></>
          : <Button variant="primary" onClick={next}>{t('profile.onb.next')}</Button>}
      </div>
      <p className="login-foot"><Icon name="lock" />{t('profile.onb.foot', { app: APP.name })}</p>
    </div>
  </main>
}

// ---- strona „Profil i cel” ----
export default function ProfileEdit() {
  const st = useStore()
  const zapisany = profileOf(st)
  const pomiar = lastWeight(st)
  const [p, setP] = useState(() => ({ ...PUSTY, ...(zapisany || {}) }))
  const [dirty, setDirty] = useState(false)
  const [wsheet, setWsheet] = useState(false)
  const up = patch => { setP(x => ({ ...x, ...patch })); setDirty(true) }
  const err = bledyProfilu(p)
  const bledne = Object.keys(err).length > 0
  const prof = { ...p, treningi: trenId(p.treningi), tempo: p.cel === 'utrzymac' ? null : p.tempo, wagaDocelowa: p.cel === 'utrzymac' ? null : p.wagaDocelowa }
  const wynik = useMemo(() => (bledne ? null : policzCel(prof, { waga: pomiar ? pomiar.wartosc : null })), [p, pomiar])   // eslint-disable-line react-hooks/exhaustive-deps
  const stary = st.targets.find(x => x.id === 'domyslny' && !x.deleted) || null
  const braki = brakiProfilu(p)
  const aktualny = wynik && stary && ['kcal', 'bialko', 'tluszcz', 'wegle'].every(k => stary[k] === wynik[k])
  const zapiszProfil = () => { st.saveProfile(prof); setDirty(false); st.showToast(t('profile.saved')) }
  const zatwierdz = () => { st.applyProposal(wynik, prof); if (!st.setting('ankieta')) st.setSetting('ankieta', { zakonczono: new Date().toISOString() }); setDirty(false); st.showToast(t('profile.goalSet', { kcal: num(wynik.kcal) })); back('/wiecej') }
  return <div className="page narrow profile">
    <PageHeader title={t('profile.title')} onBack={() => back('/wiecej')} />
    {!zapisany && <Notice kind="info" icon="target">{t('profile.intro')}</Notice>}
    <section className="card"><div className="card-h"><h2>{t('profile.about')}</h2></div>
      <PoleOTobie p={p} up={up} err={err} />
      <div className="mt-s" />
      {pomiar
        ? <><NumberField label={t('profile.height')} unit="cm" decimal={false} max={300} value={p.wzrost} onChange={wzrost => up({ wzrost })} aria-label={t('profile.height.aria')} />
          {err.wzrost && <p className="field-err">{err.wzrost}</p>}
          <div className="lrow solo inset"><span className="lrow-m"><span className="lrow-t">{t('profile.weightNow', { kg: num(pomiar.wartosc, 1) })}</span><span className="lrow-s">{t('profile.lastMeasure', { when: relLower(pomiar.date), date: longDate(pomiar.date) })}</span></span>
            <Button variant="tinted" size="sm" icon="plus" onClick={() => setWsheet(true)}>{t('common.weight.addTitle')}</Button></div></>
        : <PoleCialo p={p} up={up} err={err} />}
    </section>
    <section className="card"><div className="card-h"><h2>{t('profile.activity')}</h2></div><PoleAktywnosc p={p} up={up} /></section>
    <section className="card"><div className="card-h"><h2>{t('profile.goal')}</h2></div><PoleCel p={p} up={up} err={err} waga={pomiar ? pomiar.wartosc : p.waga} /></section>

    <section className="card" aria-label={t('profile.proposal.aria')}>
      <div className="card-h"><h2>{t('profile.proposal')}</h2>{aktualny && !dirty && <span className="tag ok"><Icon name="check" />{t('profile.proposal.current')}</span>}</div>
      {wynik ? <ProposalView wynik={wynik} profil={prof} stary={aktualny ? null : stary} />
        : <p className="muted small">{bledne ? t('profile.fixFields') : t('profile.missing', { list: braki.map(b => ({ plec: t('profile.missing.plec'), rokUrodzenia: t('profile.missing.rokUrodzenia'), wzrost: t('profile.missing.wzrost'), waga: t('profile.missing.waga') }[b])).join(', ') })}</p>}
      <div className="stack mt-s">
        {wynik && !(aktualny && !dirty) && <Button variant="primary" onClick={zatwierdz}>{aktualny ? t('profile.saveProfile') : t('profile.approveKcal', { kcal: num(wynik.kcal) })}</Button>}
        {dirty && !bledne && (!wynik || !aktualny) && <Button variant="tinted" onClick={zapiszProfil}>{t('profile.saveOnlyProfile')}</Button>}
        <Button variant="ghost" icon="pencil" onClick={() => go('/cele')}>{t('profile.setManually')}</Button>
      </div>
    </section>
    <p className="sect-f">{t('profile.foot')}</p>
    {wsheet && <WeightSheet onClose={() => setWsheet(false)} />}
  </div>
}

// ---- propozycja przeliczenia celu po zmianie wagi (ekran „Dziś”) ----
export function WeightNudge() {
  const st = useStore()
  const n = useMemo(() => weightNudge(st), [st.readings, st.settings, st.targets])   // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState(false)
  if (!n) return null
  const profil = profileOf(st)
  const mniej = n.roznica < 0
  return <>
    <div className="nudge" role="status">
      <span className="nudge-i"><Icon name="scale" /></span>
      <div className="nudge-m"><b>{mniej ? t('profile.nudge.less', { kg: num(Math.abs(n.roznica), 1) }) : t('profile.nudge.more', { kg: num(Math.abs(n.roznica), 1) })}</b>
        <span>{t('profile.nudge.new', { kcal: num(n.nowy.kcal), now: num(n.stary.kcal) })}</span></div>
      <button type="button" className="notice-a" onClick={() => setOpen(true)}>{t('profile.nudge.see')}</button>
    </div>
    {open && <Sheet title={t('profile.nudge.title')} onClose={() => setOpen(false)} footer={<>
      <Button variant="primary" onClick={() => { st.applyProposal(n.nowy, profil); st.showToast(t('profile.goalSet', { kcal: num(n.nowy.kcal) })); setOpen(false) }}>{t('profile.approveKcal', { kcal: num(n.nowy.kcal) })}</Button>
      <Button variant="ghost" className="dim" onClick={() => { st.postponeProposal(n.na); setOpen(false) }}>{t('profile.nudge.later')}</Button>
    </>}>
      <p className="muted small" style={{ marginBottom: 14 }}>{t('profile.nudge.text', { from: num(n.z, 1), to: num(n.na, 1) })}</p>
      <ProposalView wynik={n.nowy} profil={profil} stary={n.stary} />
    </Sheet>}
  </>
}
