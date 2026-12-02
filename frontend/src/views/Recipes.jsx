// Przepisy i własne produkty: lista, edytor przepisu (składniki z wyszukiwarki, porcje, wartości
// na porcję) i edytor własnego produktu (tabela z etykiety). Bez udostępniania – to prywatne dane.
import { useMemo, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, Segmented, EmptyState, PageHeader, NumberField, Stepper, Confirm, Sheet, IconButton, Section, Notice } from '../components/ui.jsx'
import { MacroLine, EnergySplit } from '../components/meters.jsx'
import { ProductSheet } from '../components/product.jsx'
import Add from './Add.jsx'
import { useStore, live } from '../store.js'
import { recipeTotals, recipeAsProduct, customAsProduct, forGrams, kcalFromMacros, LABELS, mealForHour } from '../lib/nutri.js'
import { num, NBSP, count, PORCJA } from '../lib/format.js'
import { go, back } from '../lib/router.js'
import { newId } from '../lib/merge.js'
import { normalizeEan } from '../lib/scan-web.js'
import { t, rich } from '../i18n/index.js'

const TABS = ['przepisy', 'wlasne'].map(id => ({ id, get name() { return t(`recipes.tab.${id}`) } }))
const SKLADNIK = 'recipes.n.ingredient'

export default function Recipes({ tab = 'przepisy' }) {
  const st = useStore()
  const [sheet, setSheet] = useState(null)
  const recipes = live(st.recipes).sort((a, b) => (b.ulubiony ? 1 : 0) - (a.ulubiony ? 1 : 0) || a.nazwa.localeCompare(b.nazwa, 'pl'))
  const custom = live(st.custom).sort((a, b) => a.nazwa.localeCompare(b.nazwa, 'pl'))
  const meal = mealForHour(new Date().getHours())
  return <div className="page recipes">
    <PageHeader title={t('recipes.title')} sub={t('recipes.sub')}>
      <Button variant="tinted" size="sm" icon="plus" onClick={() => go(tab === 'przepisy' ? '/przepis/nowy' : '/produkt/nowy')}>{tab === 'przepisy' ? t('recipes.newRecipe') : t('recipes.newProduct')}</Button>
    </PageHeader>
    <Segmented options={TABS} value={tab} onChange={id => go(id === 'przepisy' ? '/przepisy' : '/przepisy/wlasne', { replace: true })} label={t('recipes.tabsAria')} className="page-seg" />
    {tab === 'przepisy' ? (recipes.length ? <div className="list">
      {recipes.map(r => {
        const p = recipeAsProduct(r), per = forGrams(p.na100, p.porcje[0].g)
        return <div key={r.id} className="item tap-host prow">
          <button type="button" className="tap-main prow-m" onClick={() => go('/przepis/' + r.id)}>
            <span className="prow-t">{r.ulubiony && <Icon name="starFill" className="fav-i" />}{r.nazwa}</span>
            <span className="prow-s">{count(r.skladniki.length, SKLADNIK)} · {count(r.porcje || 1, PORCJA)} · {rich('recipes.row.perServing', { kcal: num(per.kcal) })}</span>
            <MacroLine n={per} />
          </button>
          <button type="button" className="qadd" aria-label={t('recipes.row.addServingAria', { name: r.nazwa })} onClick={() => setSheet({ product: p })}><Icon name="plus" /></button>
        </div>
      })}</div>
      : <EmptyState icon="book" title={t('recipes.empty.title')} text={t('recipes.empty.text')}>
        <Button variant="primary" size="sm" icon="plus" onClick={() => go('/przepis/nowy')}>{t('recipes.empty.cta')}</Button></EmptyState>)
      : (custom.length ? <div className="list">
        {custom.map(c => { const p = customAsProduct(c)
          return <div key={c.id} className="item tap-host prow">
            <button type="button" className="tap-main prow-m" onClick={() => go('/produkt/' + c.id)}>
              <span className="prow-t">{c.nazwa}</span>
              <span className="prow-s">{c.marka ? c.marka + ' · ' : ''}{rich('recipes.custom.per100', { kcal: num(c.na100.kcal), unit: c.jednostka || 'g' })}</span>
              <MacroLine n={c.na100} />
            </button>
            <button type="button" className="qadd" aria-label={t('recipes.custom.addAria', { name: c.nazwa })} onClick={() => setSheet({ product: p })}><Icon name="plus" /></button>
          </div> })}</div>
        : <EmptyState icon="pencil" title={t('recipes.custom.empty.title')} text={t('recipes.custom.empty.text')}>
          <Button variant="primary" size="sm" icon="plus" onClick={() => go('/produkt/nowy')}>{t('recipes.custom.empty.cta')}</Button></EmptyState>)}
    {sheet?.product && <ProductSheet product={sheet.product} meal={meal} date={st.date} onClose={() => setSheet(null)} />}
  </div>
}

export function RecipeEdit({ id }) {
  const st = useStore()
  const existing = id !== 'nowy' ? st.recipes.find(r => r.id === id && !r.deleted) : null
  const [r, setR] = useState(() => existing || { id: newId('p'), nazwa: '', porcje: 1, wagaGotowego: null, skladniki: [], ulubiony: false, note: null })
  const [sheet, setSheet] = useState(null)
  const [dirty, setDirty] = useState(false)
  const up = patch => { setR(x => ({ ...x, ...patch })); setDirty(true) }
  const { total, grams } = useMemo(() => recipeTotals(r), [r])
  const asProduct = useMemo(() => recipeAsProduct(r), [r])
  const per = forGrams(asProduct.na100, asProduct.porcje[0].g)
  const valid = r.nazwa.trim() && r.skladniki.length > 0
  const save = () => { st.save('recipes', { ...r, nazwa: r.nazwa.trim() }); setDirty(false); st.showToast(t('recipes.recipe.saved')); back('/przepisy') }
  if (id !== 'nowy' && !existing) return <div className="page narrow"><PageHeader title={t('recipes.recipe.title')} onBack={() => back('/przepisy')} /><EmptyState icon="book" title={t('recipes.recipe.missing.title')} text={t('recipes.missing.text')} /></div>

  if (sheet?.pick) return <Add pick={({ product, grams }) => { up({ skladniki: [...r.skladniki, { src: product.src ?? null, productId: product.id ?? null, name: product.nazwa, grams, na100: product.na100 }] }); setSheet(null) }} onClose={() => setSheet(null)} />

  return <div className="page narrow recipe-edit">
    <PageHeader title={existing ? t('recipes.recipe.title') : t('recipes.newRecipe')} onBack={() => (dirty ? setSheet({ leave: true }) : back('/przepisy'))}>
      <IconButton icon={r.ulubiony ? 'starFill' : 'star'} label={r.ulubiony ? t('product.fav.remove') : t('product.fav.add')} className={'quiet' + (r.ulubiony ? ' on-fav' : '')} onClick={() => up({ ulubiony: !r.ulubiony })} />
    </PageHeader>
    <label className="fieldl"><span className="numf-l">{t('recipes.name')}</span>
      <input className="field" value={r.nazwa} maxLength={120} placeholder={t('recipes.recipe.namePh')} onChange={e => up({ nazwa: e.target.value })} /></label>

    <h2 className="sect-t" style={{ marginTop: 20 }}>{t('recipes.ingredients')}</h2>
    {r.skladniki.length ? <div className="sect-b">
      {r.skladniki.map((s, i) => { const v = forGrams(s.na100, s.grams)
        return <div key={i} className="lrow ing">
          <span className="lrow-m"><span className="lrow-t">{s.name}</span><span className="lrow-s">{t('recipes.ing.line', { kcal: num(v.kcal), bs: t('common.short.bialko'), b: num(v.bialko), ts: t('common.short.tluszcz'), t: num(v.tluszcz), ws: t('common.short.wegle'), w: num(v.wegle) })}</span></span>
          <NumberField className="ing-g" value={s.grams} unit="g" aria-label={t('recipes.ing.amountAria', { name: s.name })} onChange={g => up({ skladniki: r.skladniki.map((x, j) => (j === i ? { ...x, grams: g || 0 } : x)) })} />
          <IconButton icon="xmark" label={t('recipes.ing.removeAria', { name: s.name })} className="quiet" onClick={() => up({ skladniki: r.skladniki.filter((_, j) => j !== i) })} />
        </div> })}
    </div> : <EmptyState compact icon="fork" title={t('recipes.ing.empty.title')} text={t('recipes.ing.empty.text')} />}
    <Button variant="tinted" icon="plus" onClick={() => setSheet({ pick: true })} style={{ marginTop: 10 }}>{t('recipes.ing.add')}</Button>

    <Section title={t('recipes.servings')} className="mt">
      <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('recipes.servings.count')}</span></span><Stepper value={r.porcje || 1} min={1} max={50} label={t('recipes.servings.countAria')} onChange={v => up({ porcje: v })} /></div>
      <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('recipes.cooked')}</span><span className="lrow-s">{t('recipes.cooked.hint', { g: num(r.skladniki.reduce((a, s) => a + (s.grams || 0), 0)) })}</span></span>
        <NumberField className="ing-g" value={r.wagaGotowego} unit="g" aria-label={t('recipes.cooked')} onChange={v => up({ wagaGotowego: v || null })} /></div>
    </Section>

    {r.skladniki.length > 0 && <section className="card recipe-sum" aria-label={t('recipes.sum.aria')}>
      <div className="nutri">
        <div className="nutri-k"><b>{num(per.kcal)}</b><span>{t('recipes.sum.kcalPerServing')}</span></div>
        <div className="nutri-m">{['bialko', 'tluszcz', 'wegle'].map((k, i) => <div key={k} className={['m-b', 'm-t', 'm-w'][i]}><span><i className="mdot" aria-hidden="true" />{LABELS[k]}</span><b>{num(per[k], 1)}{NBSP}g</b></div>)}</div>
      </div>
      <EnergySplit n={per} />
      <p className="muted small" style={{ marginTop: 10 }}>{t('recipes.sum.line', { g: num(asProduct.porcje[0].g), kcal: num(total.kcal), total: num(grams) })}</p>
    </section>}

    <div className="stack mt">
      <Button variant="primary" onClick={save} disabled={!valid}>{t('recipes.recipe.save')}</Button>
      {existing && <Button variant="tinted" icon="plus" onClick={() => setSheet({ add: true })}>{t('recipes.recipe.addServing')}</Button>}
      {existing && <Button variant="ghost" className="danger-text" icon="trash" onClick={() => setSheet({ del: true })}>{t('recipes.recipe.delete')}</Button>}
    </div>
    {sheet?.add && <ProductSheet product={asProduct} meal={mealForHour(new Date().getHours())} date={st.date} onClose={() => setSheet(null)} />}
    {sheet?.del && <Confirm title={t('recipes.recipe.del.title')} text={t('recipes.del.text')} onConfirm={() => { st.remove('recipes', r.id); st.showToast(t('recipes.recipe.deleted'), { name: t('common.undo'), run: () => st.restore('recipes', existing) }); back('/przepisy') }} onClose={() => setSheet(null)} />}
    {sheet?.leave && <Confirm title={t('recipes.leave.title')} text={t('recipes.leave.text')} confirm={t('recipes.leave.confirm')} onConfirm={() => back('/przepisy')} onClose={() => setSheet(null)} />}
  </div>
}

const FIELDS = [['kcal', 'kcal', true], ['tluszcz', 'g', true], ['nasycone', 'g', false], ['wegle', 'g', true], ['cukry', 'g', false], ['blonnik', 'g', false], ['bialko', 'g', true], ['sol', 'g', false]]
export function CustomEdit({ id, query }) {
  const st = useStore()
  const existing = id !== 'nowy' ? st.custom.find(c => c.id === id && !c.deleted) : null
  const [c, setC] = useState(() => existing || { id: newId('w'), nazwa: query.get('nazwa') || '', marka: null, ean: query.get('ean') || null, jednostka: 'g', ulubiony: false,
    na100: { kcal: null, bialko: null, tluszcz: null, wegle: null, blonnik: null, cukry: null, nasycone: null, sol: null }, porcje: [] })
  const [sheet, setSheet] = useState(null)
  const up = patch => setC(x => ({ ...x, ...patch }))
  // Energia wpisuje się sama z makro (4/9/4), dopóki nie podasz jej ręcznie – etykieta zwykle ma obie liczby,
  // ale przy produkcie „z głowy” wystarczy samo makro.
  const [ownKcal, setOwnKcal] = useState(() => !!existing || false)
  const setN = (k, v) => {
    const next = { ...c.na100, [k]: v }
    if (k === 'kcal') setOwnKcal(v != null)
    else if (!ownKcal && ['bialko', 'tluszcz', 'wegle'].includes(k)) next.kcal = next.bialko != null && next.tluszcz != null && next.wegle != null ? kcalFromMacros(next) : null
    up({ na100: next })
  }
  const n = c.na100
  const filled = n.kcal != null && n.bialko != null && n.tluszcz != null && n.wegle != null
  const est = filled ? kcalFromMacros(n) : null
  const mismatch = est != null && n.kcal > 0 && Math.abs(est - n.kcal) / n.kcal > 0.2 && Math.abs(est - n.kcal) > 25
  const eanBad = c.ean && !normalizeEan(c.ean)
  const valid = c.nazwa.trim() && filled && !eanBad && c.porcje.every(p => p.nazwa.trim() && p.g > 0)
  const save = () => { st.save('custom', { ...c, nazwa: c.nazwa.trim(), marka: (c.marka || '').trim() || null, ean: c.ean ? normalizeEan(c.ean) : null }); st.showToast(t('recipes.product.saved')); back('/przepisy/wlasne') }
  if (id !== 'nowy' && !existing) return <div className="page narrow"><PageHeader title={t('recipes.product.title')} onBack={() => back('/przepisy/wlasne')} /><EmptyState icon="pencil" title={t('recipes.product.missing.title')} text={t('recipes.missing.text')} /></div>
  return <div className="page narrow custom-edit">
    <PageHeader title={existing ? t('recipes.product.title') : t('recipes.newProduct')} onBack={() => back('/przepisy/wlasne')} />
    <label className="fieldl"><span className="numf-l">{t('recipes.name')}</span><input className="field" value={c.nazwa} maxLength={120} placeholder={t('recipes.product.namePh')} onChange={e => up({ nazwa: e.target.value })} /></label>
    <div className="grid2">
      <label className="fieldl"><span className="numf-l">{t('recipes.product.brand')}</span><input className="field" value={c.marka || ''} maxLength={80} onChange={e => up({ marka: e.target.value })} /></label>
      <label className="fieldl"><span className="numf-l">{t('recipes.product.ean')}</span><input className="field" inputMode="numeric" value={c.ean || ''} onChange={e => up({ ean: e.target.value.replace(/\D/g, '').slice(0, 13) || null })} aria-invalid={!!eanBad} /></label>
    </div>
    {eanBad && <p className="field-err">{t('recipes.product.eanBad')}</p>}
    <div className="fieldl"><span className="numf-l">{t('recipes.product.per')}</span>
      <Segmented options={[{ id: 'g', name: '100 g' }, { id: 'ml', name: '100 ml' }]} value={c.jednostka} onChange={j => up({ jednostka: j })} label={t('recipes.product.unitAria')} /></div>

    <h2 className="sect-t" style={{ marginTop: 20 }}>{t('recipes.product.labelTitle', { unit: c.jednostka })}</h2>
    <div className="sect-b label-table">
      {FIELDS.map(([k, u, req]) => <div key={k} className={'lrow' + (k === 'cukry' || k === 'nasycone' ? ' sub' : '')}>
        <span className="lrow-m"><span className="lrow-t">{LABELS[k]}{req ? '' : <span className="opt"> · {t('common.optional')}</span>}</span></span>
        <NumberField className="ing-g" value={n[k]} unit={u} aria-label={LABELS[k]} decimal={k !== 'kcal'} onChange={v => setN(k, v)} />
      </div>)}
    </div>
    {!ownKcal && filled && <p className="sect-f">{t('recipes.product.fromMacros', { kcal: num(est) })}</p>}
    {!filled && !ownKcal && <p className="sect-f">{t('recipes.product.macrosHint')}</p>}
    {mismatch && <Notice kind="info" icon="calculator" action={<button type="button" className="notice-a" onClick={() => { setOwnKcal(false); up({ na100: { ...n, kcal: est } }) }}>{t('recipes.product.use', { kcal: num(est) })}</button>}>{t('recipes.product.mismatch', { est: num(est), kcal: num(n.kcal) })}</Notice>}

    <h2 className="sect-t" style={{ marginTop: 20 }}>{t('recipes.servings')}</h2>
    {c.porcje.length > 0 && <div className="sect-b">
      {c.porcje.map((p, i) => <div key={i} className="lrow ing">
        <input className="field inrow" value={p.nazwa} maxLength={60} placeholder={t('recipes.portion.namePh')} aria-label={t('recipes.portion.nameAria')} onChange={e => up({ porcje: c.porcje.map((x, j) => (j === i ? { ...x, nazwa: e.target.value } : x)) })} />
        <NumberField className="ing-g" value={p.g} unit={c.jednostka} aria-label={t('recipes.portion.sizeAria')} onChange={g => up({ porcje: c.porcje.map((x, j) => (j === i ? { ...x, g } : x)) })} />
        <IconButton icon="xmark" label={t('recipes.portion.remove')} className="quiet" onClick={() => up({ porcje: c.porcje.filter((_, j) => j !== i) })} />
      </div>)}
    </div>}
    <Button variant="tinted" icon="plus" style={{ marginTop: c.porcje.length ? 10 : 0 }} onClick={() => up({ porcje: [...c.porcje, { nazwa: c.porcje.length ? '' : t('common.unit.porcja'), g: null }] })}>{t('recipes.portion.add')}</Button>
    <p className="sect-f">{t('recipes.portion.hint')}</p>

    <div className="stack mt">
      <Button variant="primary" onClick={save} disabled={!valid}>{t('recipes.product.save')}</Button>
      {existing && <Button variant="ghost" className="danger-text" icon="trash" onClick={() => setSheet({ del: true })}>{t('recipes.product.delete')}</Button>}
    </div>
    {sheet?.del && <Confirm title={t('recipes.product.del.title')} text={t('recipes.del.text')} onConfirm={() => { st.remove('custom', c.id); st.showToast(t('recipes.product.deleted'), { name: t('common.undo'), run: () => st.restore('custom', existing) }); back('/przepisy/wlasne') }} onClose={() => setSheet(null)} />}
  </div>
}
