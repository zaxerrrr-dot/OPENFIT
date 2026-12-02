// Asystent (Claude, tylko tekst): „wpisz, co zjadłeś” → karta z propozycją wpisów do zatwierdzenia.
// Ten plik to interfejs; zapytanie idzie przez api.parseMeal (POST /api/assistant/parse-meal,
// logika – agent F). Nic nie trafia do dziennika bez przycisku „Dodaj”. Model nie podaje kalorii:
// liczby są z bazy na serwerze właściciela, a pozycja bez dopasowania jest wyraźnie „szacunkiem”.
import { useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, Chips, PageHeader, Notice, Stepper, Sheet, IconButton } from '../components/ui.jsx'
import { MacroLine } from '../components/meters.jsx'
import { useStore } from '../store.js'
import { api } from '../lib/api.js'
import { MEALS, mealName, mealForHour, forGrams, toGrams, sum, isBase, unitsOf, entryFields } from '../lib/nutri.js'
import { num, NBSP, count, POZYCJA } from '../lib/format.js'
import { relLower, today } from '../lib/dates.js'
import { t } from '../i18n/index.js'
import { go, back } from '../lib/router.js'
import { newId } from '../lib/merge.js'

const examples = () => [t('assistant.example.1'), t('assistant.example.2'), t('assistant.example.3')]
// Komunikaty wg kodu błędu z kontraktu 1.0.0 (pole `error`); gdy serwer poda własny `message`, pokazujemy jego.
// Teksty: słownik assistant.err.<kod>.t / .x; tu tylko flagi (bez sieci, przycisk „Ustawienia”).
const ERR = {
  offline: { off: true }, nieskonfigurowany: { settings: true }, klucz: { settings: true }, wylaczony: { settings: true },
  'limit-zapytan': { settings: true }, 'limit-kwoty': { settings: true }, zajety: {}, przeciazenie: {}, polaczenie: {}, czas: {}, odmowa: {},
  501: {}, 503: { settings: true }, 429: { settings: true }, 502: {}
}
const errOf = code => (code != null && Object.prototype.hasOwnProperty.call(ERR, code) ? { ...ERR[code], t: t(`assistant.err.${code}.t`), x: t(`assistant.err.${code}.x`) } : null)
const errorFor = e => { const base = (e.offline && errOf('offline')) || errOf(e.code) || errOf(e.status) || { t: t('assistant.err.other.t'), x: t('assistant.err.other.x') }; return e.text && !e.offline ? { ...base, x: e.text } : base }
// pozycja propozycji → stan edytowalny (wybrany produkt, ilość, jednostka interfejsu)
// Wynik „z internetu” (format uzgadniany z agentem F – tu tolerancyjnie): pozycja bez dopasowania w bazie,
// ale z wartościami na 100 g i adresem źródła → działa jak produkt (ilość da się zmieniać), ma etykietę
// i link do źródła, a przy zatwierdzeniu można ją zapisać jako własny produkt.
const webUrl = it => it.url || it.zrodloUrl || (it.zrodloInfo && it.zrodloInfo.url) || null
const isWeb = it => it.zrodlo === 'internet' || (!!webUrl(it) && !it.dopasowanie)
const host = u => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return null } }
function webProduct(it) {
  if (!it.na100 || it.na100.kcal == null) return null
  const base = it.jednostka === 'ml' ? 'ml' : 'g'
  const per = !isBase(it.jednostka) && it.ilosc > 0 && it.grams > 0 ? [{ nazwa: it.portion || (it.jednostka === 'szt' ? 'sztuka' : 'porcja'), g: Math.round(it.grams / it.ilosc * 10) / 10 }] : []
  return { src: 'internet', id: null, nazwa: it.nazwaProduktu || it.nazwa, marka: it.marka || null, jednostka: base, na100: it.na100, porcje: per }
}
function toRow(it, i) {
  const web = isWeb(it) ? { url: webUrl(it), name: it.zrodloNazwa || (it.zrodloInfo && it.zrodloInfo.nazwa) || host(webUrl(it)) || 'internet' } : null
  const p = it.dopasowanie || (web ? webProduct(it) : null)
  // Jednostka w karcie: gramy (ml dla produktu w ml) – także gdy model podał porcję lub sztuki; ilość to wtedy
  // gramy policzone przez serwer. Porcje produktu zostają do wyboru w przełączniku przy pozycji.
  let unit = it.jednostka, qty = it.ilosc
  if (p) {
    unit = p.jednostka === 'ml' ? 'ml' : 'g'
    if (!isBase(it.jednostka)) {
      const porcja = (p.porcje || []).find(x => x.nazwa === it.portion) || (p.porcje || [])[0]
      qty = it.grams > 0 ? Math.round(it.grams) : porcja ? Math.round(porcja.g * (it.ilosc || 1)) : 100
    }
  }
  return { key: i, text: it.nazwa, product: p, kandydaci: it.kandydaci || [], qty, unit, szacunek: !p, wartosci: it.wartosci, grams: it.grams, portion: it.portion || null, niepewne: it.pewnosc === 'niska' || it.gramySkad === 'ai', web, keep: false, on: true }
}
// jednostka kontraktu „porcja” w języku interfejsu; nazwy porcji z baz zostają jak w bazie
const unitLabel = u => (u === 'porcja' ? t('common.unit.porcja') : u)
const rowValues = r => (r.product ? forGrams(r.product.na100, toGrams(r.product, r.qty, r.unit)) : (r.wartosci || { kcal: 0, bialko: 0, tluszcz: 0, wegle: 0 }))

function Proposal({ rows, setRows, meal, date, note, onDone, onRetry }) {
  const st = useStore()
  const [swap, setSwap] = useState(null)
  const on = rows.filter(r => r.on)
  const total = sum(on.map(r => ({ wartosci: rowValues(r) })))
  const patch = (key, p) => setRows(rows.map(r => (r.key === key ? { ...r, ...p } : r)))
  const accept = () => {
    const made = on.map(r => r.web && r.product
      ? (() => {
        // „zapisz jako mój produkt”: własny produkt z wartościami ze źródła; wpis wskazuje wtedy na niego
        let prod = r.product
        if (r.keep) { const c = st.save('custom', { id: newId('w'), nazwa: prod.nazwa, marka: prod.marka, ean: null, jednostka: prod.jednostka, na100: prod.na100, porcje: prod.porcje, ulubiony: false }); prod = { ...prod, src: 'wlasne', id: c.id } }
        const e = st.addEntry(prod, r.qty, r.unit, { date, meal })
        return st.save('diary', { ...e, note: `z internetu: ${r.web.url || r.web.name}`.slice(0, 500) })
      })()
      : r.product ? st.addEntry(r.product, r.qty, r.unit, { date, meal })
      : st.save('diary', { id: newId('e'), date, meal, src: 'ai', productId: null, name: r.text, qty: r.qty, unit: r.unit === 'szt' ? 'szt' : isBase(r.unit) ? r.unit : 'porcja', portion: r.portion, grams: r.grams || 0,
        wartosci: { kcal: 0, bialko: 0, tluszcz: 0, wegle: 0, blonnik: null, cukry: null, nasycone: null, sol: null, ...r.wartosci }, szacunek: true }))
    st.showToast(t('assistant.added', { added: t('common.addedTo', { meal: mealName(meal) }), count: count(made.length, POZYCJA) }), { name: t('common.undo'), run: () => st.removeEntries(made) })
    onDone()
  }
  return <section className="card proposal" aria-label={t('assistant.proposal.aria')}>
    <div className="proposal-h"><Icon name="sparkles" /><b>{t('assistant.proposal.title')}</b><span>{t('assistant.proposal.ctx', { meal: mealName(meal), day: relLower(date) })}</span></div>
    {note && <p className="proposal-note"><Icon name="info" />{note}</p>}
    <ul className="proposal-l">
      {rows.map(r => {
        const v = rowValues(r)
        return <li key={r.key} className={r.on ? '' : 'off'}>
          <div className="prop-top">
            <label className="prop-check"><input type="checkbox" checked={r.on} onChange={e => patch(r.key, { on: e.target.checked })} aria-label={t('assistant.row.include', { name: r.product ? r.product.nazwa : r.text })} /><i aria-hidden="true"><Icon name="check" /></i></label>
            <div className="prop-m">
              <div className="prop-t">{r.product ? r.product.nazwa : r.text}{r.web ? <span className="tag web">{t('assistant.tag.web')}</span> : r.szacunek ? <span className="tag est">{t('assistant.tag.estimate')}</span> : r.niepewne && <span className="tag est">{t('assistant.tag.checkAmount')}</span>}</div>
              <div className="prop-s">{r.web ? t('assistant.row.webInfo') : r.product ? t('assistant.row.written', { text: r.text }) : t('assistant.row.estimateInfo')}</div>
              {r.web && (r.web.url ? <a className="prop-src" href={r.web.url} target="_blank" rel="noreferrer noopener"><Icon name="globe" />{t('assistant.source', { name: r.web.name })}</a> : <span className="prop-src"><Icon name="globe" />{t('assistant.source', { name: r.web.name })}</span>)}
            </div>
            <div className="prop-k"><b>{num(v.kcal)}</b><small>kcal</small></div>
          </div>
          {r.on && <div className="prop-ctl">
            <Stepper value={r.qty} step={isBase(r.unit) ? 10 : 0.5} min={isBase(r.unit) ? 5 : 0.5} label={t('assistant.amount')} onChange={qty => patch(r.key, { qty })} />
            {r.product && unitsOf(r.product).length > 1
              ? <select className="unit-sel" value={r.unit} aria-label={t('assistant.unit')} onChange={e => { const u = e.target.value; patch(r.key, { unit: u, qty: isBase(u) ? Math.round(toGrams(r.product, r.qty, r.unit)) || 100 : 1 }) }}>
                {unitsOf(r.product).map(u => <option key={u} value={u}>{unitLabel(u)}</option>)}</select>
              : <span className="unit-fix">{r.unit === 'szt' ? t('assistant.unit.pcs') : unitLabel(r.unit)}</span>}
            <MacroLine n={v} />
            {r.web && r.product && <label className="prop-keep"><input type="checkbox" checked={r.keep} onChange={e => patch(r.key, { keep: e.target.checked })} /><i aria-hidden="true"><Icon name="check" /></i>{t('assistant.row.keep')}</label>}
            {(r.kandydaci.length > 1 || (r.szacunek && !r.web)) && <button type="button" className="prop-swap" onClick={() => setSwap(r)}>{r.szacunek ? t('assistant.row.choose') : t('assistant.row.change')}</button>}
          </div>}
        </li>
      })}
    </ul>
    <div className="proposal-f">
      <div className="proposal-sum"><span>{t('assistant.total')}</span><b>{num(total.kcal)}{NBSP}kcal</b><MacroLine n={total} /></div>
      <Button variant="primary" icon="check" onClick={accept} disabled={!on.length}>{t('assistant.addTo', { meal: mealName(meal) })}</Button>
      <Button variant="ghost" className="dim" onClick={onRetry}>{t('assistant.fixText')}</Button>
    </div>
    {swap && <Sheet title={t('assistant.swap.title')} onClose={() => setSwap(null)}>
      <p className="muted small" style={{ marginBottom: 12 }}>{t('assistant.swap.written', { text: swap.text })}</p>
      <div className="sect-b">
        {swap.kandydaci.map(p => <button key={p.src + p.id} type="button" className="lrow tap" onClick={() => { const porcja = (p.porcje || [])[0]; patch(swap.key, { product: p, szacunek: false, unit: isBase(swap.unit) ? (p.jednostka || 'g') : porcja ? porcja.nazwa : (p.jednostka || 'g'), qty: !isBase(swap.unit) && !porcja ? 100 : swap.qty }); setSwap(null) }}>
          <span className="lrow-m"><span className="lrow-t">{p.nazwa}</span><span className="lrow-s">{p.marka ? p.marka + ' · ' : ''}{t('assistant.swap.per100', { kcal: num(p.na100.kcal), unit: p.jednostka || 'g' })}</span></span>
          {swap.product && swap.product.id === p.id && <span className="lrow-k"><Icon name="check" /></span>}
        </button>)}
        <button type="button" className="lrow tap" onClick={() => go('/dodaj/' + meal)}><span className="lrow-i plain"><Icon name="magnifier" /></span><span className="lrow-m"><span className="lrow-t">{t('assistant.swap.self')}</span></span></button>
      </div>
    </Sheet>}
  </section>
}

export default function Assistant({ meal: meal0 }) {
  const st = useStore()
  const [meal, setMeal] = useState(MEALS.some(m => m.id === meal0) ? meal0 : mealForHour(new Date().getHours()))
  const [text, setText] = useState('')
  const [phase, setPhase] = useState('write')    // write | thinking | review | error
  const [sent, setSent] = useState('')
  const [rows, setRows] = useState([])
  const [error, setError] = useState(null)
  const [note, setNote] = useState(null)
  const taRef = useRef(null)
  const date = st.date
  useEffect(() => { if (phase === 'write') taRef.current?.focus() }, [phase])

  const send = async () => {
    const txt = text.trim()
    if (!txt) return
    setSent(txt); setPhase('thinking'); setError(null)
    try {
      const r = await api.parseMeal(txt, date, meal)
      const items = (r && r.items) || []
      if (!items.length) { setError({ t: t('assistant.err.empty.t'), x: t('assistant.err.empty.x') }); return setPhase('error') }
      setRows(items.map(toRow)); setNote(r.uwagi || null); if (r.meal && MEALS.some(m => m.id === r.meal) && !meal0) setMeal(r.meal); setPhase('review')
    } catch (e) { setError(errorFor(e)); setPhase('error') }
  }
  return <div className="page assistant narrow">
    <PageHeader title={t('assistant.title')} onBack={() => back('/')}>
      <IconButton icon="gear" label={t('assistant.settingsAria')} className="quiet" onClick={() => go('/wiecej/asystent')} />
    </PageHeader>
    <Chips options={MEALS} value={meal} onChange={setMeal} label={t('common.meal')} />
    {date !== today() && <p className="hint"><Icon name="calendar" /> {t('assistant.otherDay', { day: relLower(date) })}</p>}

    {phase !== 'write' && <div className="bubble me">{sent}</div>}
    {phase === 'thinking' && <div className="bubble ai thinking" role="status"><span className="dots" aria-hidden="true"><i /><i /><i /></span>{t('assistant.thinking')}</div>}
    {phase === 'error' && error && <Notice kind={error.off ? 'off' : 'bad'} action={error.settings
      ? <button type="button" className="notice-a" onClick={() => go('/wiecej/asystent')}>{t('assistant.settings')}</button>
      : <button type="button" className="notice-a" onClick={send}>{t('common.retry')}</button>}><b>{error.t}</b><br />{error.x}</Notice>}
    {phase === 'review' && <Proposal rows={rows} setRows={setRows} meal={meal} date={date} note={note} onDone={() => go('/', { replace: true })} onRetry={() => setPhase('write')} />}
    {phase === 'error' && <Button variant="ghost" onClick={() => setPhase('write')}>{t('assistant.fixText')}</Button>}

    {phase === 'write' && <>
      <div className="ai-intro">
        <span className="ai-intro-i"><Icon name="sparkles" /></span>
        <h2>{t('assistant.intro.title')}</h2>
        <p>{t('assistant.intro.text')}</p>
      </div>
      <form className="composer" onSubmit={e => { e.preventDefault(); send() }}>
        <textarea ref={taRef} className="field area" rows={3} maxLength={1000} value={text} placeholder={t('assistant.placeholder')} aria-label={t('assistant.textAria')}
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send() }} />
        <div className="composer-f">
          <span className="muted small">{text.length > 800 ? `${text.length} / 1000` : ''}</span>
          <Button variant="primary" size="auto" icon="send" type="submit" disabled={!text.trim()}>{t('assistant.send')}</Button>
        </div>
      </form>
      <div className="examples" aria-label={t('assistant.examplesAria')}>
        {examples().map(x => <button key={x} type="button" className="chip nocap" onClick={() => { setText(x); taRef.current?.focus() }}>{x}</button>)}
      </div>
      <p className="disclosure"><Icon name="shield" />{t('assistant.disclosure')}</p>
    </>}
  </div>
}
