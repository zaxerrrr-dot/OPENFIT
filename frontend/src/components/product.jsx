// Produkt w interfejsie: wiersz listy (z szybkim „+”), arkusz ilości (dodanie / edycja / wybór
// składnika) i skaner kodów. Wspólne dla ekranu Dodaj, dziennika, przepisów i asystenta.
import { useEffect, useMemo, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import { Button, Sheet, NumberField, Chips, IconButton, Notice } from './ui.jsx'
import { MacroLine, EnergySplit } from './meters.jsx'
import { useStore } from '../store.js'
import { KEYS, LABELS, MEALS, mealName, unitsOf, isBase, toGrams, forGrams, defaultAmount, entryUnit, productFromEntry, productKey, srcName } from '../lib/nutri.js'
import { num, NBSP, amountLabel } from '../lib/format.js'
import { nativeScan } from '../lib/platform.js'
import { scanVideo, decodeFile, normalizeEan } from '../lib/scan-web.js'
import { api } from '../lib/api.js'
import { t, LANGS } from '../i18n/index.js'
import { getDict } from '../i18n/core.js'

// jednostka kontraktu „porcja” w języku interfejsu; nazwy porcji z baz zostają jak w bazie
const unitLabel = u => (u === 'porcja' ? t('common.unit.porcja') : u)
// domyślna nazwa wpisu „szybkie kcal” – w dowolnym języku, w którym mogła zostać zapisana
const isDefaultQuickName = n => LANGS.some(l => getDict(l.id)['common.quickKcal'] === n)

// Krótka nazwa źródła w wierszu listy (dyskretnie, na końcu linii makro); pełna jest w arkuszu produktu.
const SRC_SHORT = { off: 'OFF', 'off-cache': 'OFF', usda: 'USDA', ciqual: 'Ciqual' }
// Wiersz produktu: nazwa, marka · kcal i makro NA 100 g (100 ml), źródło; po prawej szybkie „+ 100 g”.
export function ProductRow({ product, onOpen, onQuick, quickLabel, done, badge }) {
  const a = defaultAmount(product)
  const n = forGrams(product.na100, 100)
  const per = `/100${NBSP}${a.unit}`
  const src = !badge && SRC_SHORT[product.src]
  return <div className="item tap-host prow">
    <button type="button" className="tap-main prow-m" onClick={onOpen}>
      <span className="prow-t">{product.nazwa}{badge && <span className="tag">{badge}</span>}</span>
      <span className="prow-s">{product.marka ? product.marka + ' · ' : ''}<b>{num(n.kcal)}{NBSP}kcal</b>{NBSP}{per}</span>
      <span className="prow-x"><MacroLine n={n} />{src && <span className="prow-src" title={srcNameShort(product.src)}>{src}</span>}</span>
    </button>
    {onQuick && <button type="button" className="qadd-b" aria-label={quickLabel || t('product.row.quickAria', { name: product.nazwa, amount: amountLabel(a.qty, a.unit) })} onClick={() => onQuick(a)}>
      <span className={'qadd' + (done ? ' done' : '')}><Icon name={done ? 'check' : 'plus'} /></span><small>{done ? t('product.row.added') : amountLabel(a.qty, a.unit)}</small></button>}
  </div>
}
const srcNameShort = src => srcName(src, null)

// Szybkie kcal: wpis bez produktu – sama energia (makro opcjonalnie). Gdy wpiszesz makro, a kcal zostawisz
// puste, energia liczy się sama (4/9/4). Ten sam arkusz poprawia taki wpis.
export const isQuick = e => !!e && e.note === 'szybkie kcal'
// Znacznik w polu `note` wpisu zapisanego bez sieci (kod w danych – nie tekst interfejsu, zostaje po polsku).
export const PENDING_NOTE = 'do uzupe\u0142nienia'
export const isPending = e => !!e && (e.note || '').includes(PENDING_NOTE)
export function QuickKcalSheet({ entry = null, meal: meal0, date, onClose, onAdded }) {
  const st = useStore()
  const w = entry ? entry.wartosci : {}
  const [name, setName] = useState(entry && !isDefaultQuickName(entry.name) ? entry.name : '')
  const [kcal, setKcal] = useState(entry ? w.kcal : null)
  const [m, setM] = useState({ bialko: w.bialko || null, tluszcz: w.tluszcz || null, wegle: w.wegle || null })
  const [own, setOwn] = useState(!!entry)       // kcal wpisane ręcznie – makro już ich nie nadpisują
  const [meal, setMeal] = useState(entry ? entry.meal : meal0)
  const zMakro = Math.round((m.bialko || 0) * 4 + (m.tluszcz || 0) * 9 + (m.wegle || 0) * 4)
  const maMakro = m.bialko != null || m.tluszcz != null || m.wegle != null
  const upM = patch => { const next = { ...m, ...patch }; setM(next); if (!own) { const k = Math.round((next.bialko || 0) * 4 + (next.tluszcz || 0) * 9 + (next.wegle || 0) * 4); setKcal(k > 0 ? k : null) } }
  const valid = kcal > 0
  const roznica = own && maMakro && kcal > 0 && Math.abs(zMakro - kcal) > Math.max(25, kcal * 0.2)
  const submit = () => {
    if (!valid) return
    if (entry) {
      const n = { ...entry.wartosci, kcal: Math.round(kcal), bialko: m.bialko ?? 0, tluszcz: m.tluszcz ?? 0, wegle: m.wegle ?? 0 }
      st.save('diary', { ...entry, meal, name: name.trim() || t('common.quickKcal'), na100: n, wartosci: n })
      st.showToast(t('product.saved'))
    } else {
      const e = st.addQuick({ name, kcal, ...m }, { date, meal })
      st.showToast(t('common.addedTo', { meal: mealName(meal) }), { name: t('common.undo'), run: () => st.remove('diary', e.id) })
      onAdded?.(e)
    }
    onClose()
  }
  const del = () => { st.remove('diary', entry.id); st.showToast(t('product.deleted'), { name: t('common.undo'), run: () => st.restore('diary', entry) }); onClose() }
  return <Sheet title={entry ? t('product.quick.editTitle') : t('common.quickKcal')} onClose={onClose} footer={<>
    <Button variant="primary" onClick={submit} disabled={!valid}>{entry ? t('common.save') : valid ? t('product.addKcal', { kcal: num(kcal) }) : t('common.add')}</Button>
    {entry && <Button variant="ghost" className="danger-text" icon="trash" onClick={del}>{t('product.deleteEntry')}</Button>}
  </>}>
    <div className="psheet">
      {!entry && <p className="muted small" style={{ marginBottom: 12 }}>{t('product.quick.intro')}</p>}
      <NumberField big label={t('common.nut.kcal')} unit="kcal" decimal={false} max={20000} value={kcal} autoFocus={!entry} aria-label={t('product.quick.energyAria')} onChange={v => { setKcal(v); setOwn(v != null) }} />
      <label className="fieldl mt-s"><span className="numf-l">{t('product.quick.name')}</span>
        <input className="field" value={name} maxLength={120} placeholder={t('product.quick.namePh')} onChange={e => setName(e.target.value)} /></label>
      <span className="numf-l">{t('product.quick.macros')}</span>
      <div className="macro-grid" style={{ marginTop: 0 }}>
        {[['bialko', 'm-b'], ['tluszcz', 'm-t'], ['wegle', 'm-w']].map(([k, cls]) => <div key={k} className={'macro-f ' + cls}>
          <NumberField label={<><i className="mdot" aria-hidden="true" />{LABELS[k]}</>} unit="g" value={m[k]} max={2000} onChange={v => upM({ [k]: v })} aria-label={LABELS[k]} /></div>)}
      </div>
      <p className="field-hint macro-hint">{!own && maMakro ? t('product.quick.fromMacros', { kcal: num(zMakro) }) : t('product.quick.macrosOnly')}</p>
      {roznica && <Notice kind="info" icon="calculator" action={<button type="button" className="notice-a" onClick={() => { setKcal(zMakro); setOwn(false) }}>{t('product.quick.use', { kcal: num(zMakro) })}</button>}>{t('product.quick.mismatch', { est: num(zMakro), kcal: num(kcal) })}</Notice>}
      <div className="psheet-meal">
        <span className="numf-l">{t('common.meal')}</span>
        <Chips options={MEALS} value={meal} onChange={setMeal} label={t('common.meal')} />
      </div>
    </div>
  </Sheet>
}

const QUICK_G = [50, 100, 150, 200, 250]
// Arkusz ilości. mode: 'add' (do dziennika), 'edit' (wpis), 'pick' (składnik przepisu – zwraca gramy).
export function ProductSheet({ product: given, entry, mode = 'add', meal: meal0, date, initial, onClose, onPicked, onAdded }) {
  const st = useStore()
  const product = useMemo(() => given || productFromEntry(entry), [given, entry])
  const start = useMemo(() => entry ? { qty: entry.qty, unit: entryUnit(entry) } : (initial || defaultAmount(product)), [product, entry, initial])
  const [qty, setQty] = useState(start.qty)
  const [unit, setUnit] = useState(mode === 'pick' && !isBase(start.unit) ? start.unit : start.unit)
  const [meal, setMeal] = useState(entry ? entry.meal : meal0)
  const [more, setMore] = useState(false)
  const units = unitsOf(product)
  const grams = toGrams(product, qty || 0, unit)
  const n = forGrams(product.na100, grams)
  const fav = st.setting('ulubione', []).some(p => productKey(p) === productKey(product))
  const canFav = mode !== 'pick' && product.src !== 'ai' && (product.id != null)
  const valid = qty > 0 && grams > 0
  const pending = isPending(entry)
  const web = entry && (/^z internetu: (.+)$/.exec(entry.note || '') || [])[1] || (product.src === 'internet' ? 'internet' : null)

  const submit = () => {
    if (!valid) return
    if (mode === 'pick') { onPicked({ product, grams }); return onClose() }
    if (mode === 'edit') {
      st.updateEntry(entry, qty, unit, meal)
      st.showToast(t('product.saved'))
    } else {
      const e = st.addEntry(product, qty, unit, { date, meal })
      st.showToast(t('common.addedTo', { meal: mealName(meal) }), { name: t('common.undo'), run: () => st.remove('diary', e.id) })
      onAdded?.(e)
    }
    onClose()
  }
  const del = () => {
    st.remove('diary', entry.id)
    st.showToast(t('product.deleted'), { name: t('common.undo'), run: () => st.restore('diary', entry) })
    onClose()
  }
  const unitOpts = units.map(u => ({ id: u, name: unitLabel(u) }))
  const perPortion = !isBase(unit) ? (product.porcje || []).find(p => p.nazwa === unit) : null

  return <Sheet title={mode === 'edit' ? t('product.title.edit') : mode === 'pick' ? t('product.title.pick') : t('product.title.add')} onClose={onClose}
    headerEnd={canFav && <IconButton icon={fav ? 'starFill' : 'star'} label={fav ? t('product.fav.remove') : t('product.fav.add')} className={'quiet' + (fav ? ' on-fav' : '')}
      onClick={() => st.showToast(st.toggleFav(product) ? t('product.fav.added') : t('product.fav.removed'))} />}
    footer={<>
      <Button variant="primary" onClick={submit} disabled={!valid}>
        {mode === 'edit' ? t('common.save') : mode === 'pick' ? t('product.addIngredient') : t('product.addKcal', { kcal: num(n.kcal) })}
      </Button>
      {mode === 'edit' && <Button variant="ghost" className="danger-text" icon="trash" onClick={del}>{t('product.deleteEntry')}</Button>}
    </>}>
    <div className="psheet">
      <div className="psheet-name">{product.nazwa}</div>
      <div className="psheet-src">{product.marka ? product.marka + ' · ' : ''}<Icon name={web ? 'globe' : 'database'} />{web ? (/^https?:/.test(web) ? <a href={web} target="_blank" rel="noreferrer noopener">{t('product.webFrom', { host: web.replace(/^https?:\/\/(www\.)?/, '').split('/')[0] })}</a> : t('product.web')) : entry && entry.szacunek ? t('common.src.ai') : srcName(product.src, st.sources)}</div>
      {pending && <Notice kind="off">{t('product.pending')}</Notice>}

      <div className="amount">
        <NumberField big value={qty} onChange={setQty} label={t('product.amount')} unit={isBase(unit) ? unit : '×'} autoFocus={false} aria-label={t('product.amount')} />
        <div className="amount-u">
          <span className="numf-l">{t('product.unit')}</span>
          <Chips options={unitOpts} value={unit} label={t('product.unit')} onChange={u => { setUnit(u); setQty(isBase(u) ? (grams > 0 && !isBase(unit) ? Math.round(grams) : 100) : 1) }} />
        </div>
      </div>
      {isBase(unit)
        ? <div className="quick" role="group" aria-label={t('product.quickAmounts')}>{QUICK_G.map(v => <button key={v} type="button" className={'chip nocap' + (qty === v ? ' on' : '')} onClick={() => setQty(v)}>{v}{NBSP}{unit}</button>)}</div>
        : <div className="quick" role="group" aria-label={t('product.quickAmounts')}>{[0.5, 1, 1.5, 2, 3].map(v => <button key={v} type="button" className={'chip nocap' + (qty === v ? ' on' : '')} onClick={() => setQty(v)}>{num(v, v % 1 ? 1 : 0)}{NBSP}×</button>)}
          {perPortion && <span className="quick-n">1 {unitLabel(unit)} = {num(perPortion.g)}{NBSP}{product.jednostka || 'g'}</span>}</div>}

      <div className="nutri">
        <div className="nutri-k"><b>{num(n.kcal)}</b><span>kcal</span></div>
        <div className="nutri-m">
          {['bialko', 'tluszcz', 'wegle'].map((k, i) => <div key={k} className={['m-b', 'm-t', 'm-w'][i]}>
            <span><i className="mdot" aria-hidden="true" />{LABELS[k]}</span><b>{num(n[k], 1)}{NBSP}g</b></div>)}
        </div>
      </div>
      <EnergySplit n={n} />

      <button type="button" className="disclose" aria-expanded={more} onClick={() => setMore(!more)}>
        {t('product.allValues')}<Icon name={more ? 'chevronUp' : 'chevronDown'} /></button>
      {more && <table className="ntable">
        <thead><tr><th scope="col">{t('product.value')}</th><th scope="col">{amountLabel(qty || 0, unitLabel(unit))}</th><th scope="col">100{NBSP}{product.jednostka || 'g'}</th></tr></thead>
        <tbody>{KEYS.map(k => <tr key={k} className={k === 'cukry' || k === 'nasycone' ? 'sub' : ''}>
          <th scope="row">{LABELS[k]}</th>
          <td>{n[k] == null ? t('product.noData') : num(n[k], k === 'kcal' ? 0 : 1) + NBSP + (k === 'kcal' ? 'kcal' : 'g')}</td>
          <td>{product.na100[k] == null ? '–' : num(product.na100[k], k === 'kcal' ? 0 : 1)}</td></tr>)}</tbody>
      </table>}

      {mode !== 'pick' && <div className="psheet-meal">
        <span className="numf-l">{t('common.meal')}</span>
        <Chips options={MEALS} value={meal} onChange={setMeal} label={t('common.meal')} />
      </div>}
    </div>
  </Sheet>
}

// Skaner kodów: natywny (aplikacja iOS), w przeglądarce – kamera (lib/scan-web.js: BarcodeDetector albo zxing-wasm),
// zdjęcie kodu i ręczne wpisanie. onCode(ean) dostaje poprawny kod; resztę (zapytanie, nieznany kod, offline) robi ekran Dodaj.
const SLOW_MS = 6000   // po tylu ms bez odczytu podpowiedź „Zrób zdjęcie kodu”
export function Scanner({ onCode, onClose }) {
  const videoRef = useRef(null), fileRef = useRef(null), trackRef = useRef(null)
  const [error, setError] = useState(null)
  const [manual, setManual] = useState('')
  const [torch, setTorch] = useState(null)   // null = brak latarki, false/true = stan
  const [hint, setHint] = useState(null)
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    let stream = null, stopLoop = null, slowTimer = null, stopped = false
    const release = () => { stopLoop?.(); stopLoop = null; clearTimeout(slowTimer); stream?.getTracks().forEach(tr => tr.stop()); stream = null }
    const stop = () => { stopped = true; release(); document.removeEventListener('visibilitychange', onVis) }
    const found = ean => { stop(); try { navigator.vibrate?.(30) } catch { /* brak */ } onCode(ean) }
    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) return setError('unavailable')
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false }) }
      catch (e) { return setError(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'unavailable') }
      if (stopped) return release()
      const v = videoRef.current
      if (!v) return release()
      // iOS: bez tych atrybutów ustawionych przed play() wideo nie gra w miejscu (pełny ekran / czarny obraz)
      v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.setAttribute('muted', '')
      v.srcObject = stream
      const track = stream.getVideoTracks()[0]
      trackRef.current = track
      let caps = {}
      try { caps = track.getCapabilities?.() || {} } catch { /* brak */ }
      setTorch(caps.torch ? false : null)   // latarka tylko, gdy przeglądarka ją zgłasza (Safari na iOS zwykle nie)
      const adv = []
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) adv.push({ focusMode: 'continuous' })
      // lekki zoom: telefon dalej od kodu = ostry obraz (aparaty z dużą minimalną odległością ostrzenia)
      if (caps.zoom && caps.zoom.max >= 1.5) adv.push({ zoom: Math.max(caps.zoom.min || 1, Math.min(2, caps.zoom.max)) })
      for (const a of adv) { try { await track.applyConstraints({ advanced: [a] }) } catch { /* nieobsługiwane */ } }
      try { await v.play() } catch { /* pętla poczeka na klatki */ }
      if (stopped) return release()
      stopLoop = scanVideo(v, found)
      slowTimer = setTimeout(() => !stopped && setSlow(true), SLOW_MS)
    }
    // powrót do aplikacji (iOS zatrzymuje aparat w tle; ścieżka bywa potem „ended” albo wyciszona na stałe) – nowy strumień
    const onVis = () => {
      if (stopped || document.visibilityState !== 'visible') return
      const tr = stream?.getVideoTracks()[0]
      if (!tr || tr.readyState === 'ended' || tr.muted) { release(); start() }
    }
    ;(async () => {
      const nat = nativeScan()
      if (nat) {
        try { const r = await nat(); const ean = r && normalizeEan(r.value); if (ean) onCode(ean); else onClose() } catch { setError('unavailable') }
        return
      }
      document.addEventListener('visibilitychange', onVis)
      await start()
    })()
    return stop
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  const flip = async () => { try { await trackRef.current.applyConstraints({ advanced: [{ torch: !torch }] }); setTorch(!torch) } catch { setTorch(null) } }
  const typed = normalizeEan(manual)
  const fromPhoto = async e => {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!f) return
    setHint(null)
    try { const ean = await decodeFile(f); ean ? onCode(ean) : setHint(t('product.scan.photoNoCode')) } catch { setHint(t('product.scan.photoError')) }
  }
  return <Sheet title={t('product.scan.title')} onClose={onClose} full className="scan">
    {error
      ? <Notice kind={error === 'denied' ? 'bad' : 'info'} icon="camera">{error === 'denied'
        ? t('product.scan.denied')
        : t('product.scan.noCamera')}</Notice>
      : <div className="cam-wrap">
        <video ref={videoRef} playsInline muted autoPlay aria-label={t('product.scan.preview')} />
        <div className="cam-frame" aria-hidden="true"><i /></div>
        {torch !== null && <button type="button" className={'cam-torch' + (torch ? ' on' : '')} onClick={flip} aria-pressed={!!torch} aria-label={t('product.scan.torch')}><Icon name="torch" /></button>}
        <div className="cam-hint">{t('product.scan.hint')}</div>
      </div>}
    {!error && slow && <Notice kind="info" icon="camera" action={<button type="button" className="notice-a" onClick={() => fileRef.current?.click()}>{t('product.scan.takePhoto')}</button>}>{t('product.scan.slow')}</Notice>}
    <form className="scan-manual" onSubmit={e => { e.preventDefault(); if (typed) onCode(typed) }}>
      <label className="numf-l" htmlFor="ean-in">{t('product.scan.manual')}</label>
      <div className="scan-row">
        <input id="ean-in" className="field" inputMode="numeric" autoComplete="off" placeholder={t('product.scan.manualPh')} value={manual}
          onChange={e => { setManual(e.target.value.replace(/\D/g, '').slice(0, 13)); setHint(null) }} />
        <Button variant="primary" size="auto" type="submit" disabled={!typed}>{t('product.scan.search')}</Button>
      </div>
      {manual.length >= 8 && !typed && manual.length !== 12 && manual.length !== 13 ? null : manual.length >= 12 && !typed && <p className="field-err">{t('product.scan.badCheck')}</p>}
      {hint && <p className="field-err">{hint}</p>}
      <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={fromPhoto} />
      <Button variant="ghost" icon="image" onClick={() => fileRef.current?.click()}>{t('product.scan.pickPhoto')}</Button>
    </form>
  </Sheet>
}
export { api }
