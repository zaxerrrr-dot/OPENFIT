// Dodaj: szukaj / skanuj / ostatnie / ulubione / własne. Droga „≤ 3 dotknięcia”:
//   „+” przy posiłku → „+” przy produkcie z listy (dodaje 100 g / 100 ml)        = 2 dotknięcia,
//   „+” przy posiłku → produkt → „Dodaj”                                         = 3 dotknięcia.
// Lokalne wyniki (ostatnie, ulubione, własne) są zawsze na górze i działają bez sieci; baza
// odpowiada przez GET /api/search. W trybie wyboru (pick) ten sam ekran wybiera składnik przepisu.
import { useEffect, useMemo, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, SearchField, Segmented, Chips, EmptyState, SkeletonRows, Notice, PageHeader, Dialog } from '../components/ui.jsx'
import { ProductRow, ProductSheet, QuickKcalSheet, Scanner, PENDING_NOTE } from '../components/product.jsx'
import { useStore, recents, frequent, ownProducts } from '../store.js'
import { api } from '../lib/api.js'
import { MEALS, mealName, productKey } from '../lib/nutri.js'
import { fold, count, PRODUKT } from '../lib/format.js'
import { relLabel, today } from '../lib/dates.js'
import { go, back } from '../lib/router.js'
import { newId } from '../lib/merge.js'
import { t } from '../i18n/index.js'
import { utworzSzukacza, opoznienie, MIN_ZNAKOW, ostatnieFrazy, zapamietajFraze, usunFraze, pasujeLokalnie } from '../lib/search.js'

const named = (ns, ids) => ids.map(id => ({ id, get name() { return t(`${ns}.${id}`) } }))
const LISTS = named('add.list', ['ostatnie', 'czeste', 'ulubione', 'wlasne'])
const SORTS = named('add.sort', ['trafnosc', 'kcal', 'bialko'])
// lokalnie: fragment nazwy albo początek słowa z tolerancją jednej literówki (lib/search.js)
const matches = (p, words, query) => { const text = p.nazwa + ' ' + (p.marka || ''); const hay = fold(text); return words.every(w => hay.includes(w)) || pasujeLokalnie(text, query) }
// jedna wyszukiwarka na sesję karty: pamięć wyników przeżywa wyjście z ekranu „Dodaj” i powrót (tylko w pamięci)
const szukacz = utworzSzukacza((q, limit, signal) => api.search(q, limit, signal))

export default function Add({ meal: meal0, pick = null, onClose }) {
  const st = useStore()
  const [meal, setMeal] = useState(MEALS.some(m => m.id === meal0) ? meal0 : 'przekaska')
  const [q, setQ] = useState('')
  const [list, setList] = useState('ostatnie')
  const [remote, setRemote] = useState({ state: 'idle', items: [], poprawione: null })
  const [sort, setSort] = useState('trafnosc')
  const [frazy, setFrazy] = useState(ostatnieFrazy)
  const [sheet, setSheet] = useState(null)
  const [added, setAdded] = useState([])        // wpisy dodane w tej wizycie (licznik + „Gotowe”)
  const [doneKeys, setDoneKeys] = useState({})
  const inputRef = useRef(null)
  const [retry, setRetry] = useState(0)
  const date = st.date
  const query = q.trim()

  const rec = useMemo(() => recents(st), [st.diary])              // eslint-disable-line react-hooks/exhaustive-deps
  const favs = st.setting('ulubione', [])
  const own = useMemo(() => ownProducts(st), [st.custom, st.recipes])   // eslint-disable-line react-hooks/exhaustive-deps

  // Wyszukiwanie w bazie: wynik z pamięci sesji od razu; inaczej zapytanie chwilę po ostatnim znaku (krótki
  // prefiks czeka dłużej), a zapytanie, które przestało być potrzebne, jest anulowane (lib/search.js).
  useEffect(() => {
    if (query.length < MIN_ZNAKOW) { szukacz.anuluj(); setRemote({ state: 'idle', items: [], poprawione: null }); return }
    const hit = szukacz.zPamieci(query)
    if (hit) { setRemote({ state: 'ok', ...hit }); return }
    let alive = true
    setRemote(r => ({ ...r, state: 'loading' }))
    const timer = setTimeout(async () => {
      try { const r = await szukacz.szukaj(query); if (alive) setRemote({ state: 'ok', ...r }) }
      catch (e) { if (alive && !e.aborted) setRemote({ state: e.offline ? 'offline' : 'error', items: [], poprawione: null }) }
    }, opoznienie(query))
    return () => { alive = false; clearTimeout(timer) }
  }, [query, retry])
  useEffect(() => () => szukacz.anuluj(), [])
  useEffect(() => { setSort('trafnosc') }, [query])

  const local = useMemo(() => {
    if (!query) return []
    const words = fold(query).split(/\s+/).filter(Boolean)
    const seen = new Set(), out = []
    const push = (p, badge, amount) => { const k = productKey(p); if (!seen.has(k) && matches(p, words, query)) { seen.add(k); out.push({ product: p, badge, amount }) } }
    favs.forEach(p => push(p, t('add.badge.fav')))
    own.forEach(p => push(p, p.src === 'przepis' ? t('add.badge.recipe') : t('add.badge.own')))
    rec.forEach(r => push(r.product, t('add.badge.recent')))
    return out.slice(0, 8)
  }, [query, favs, own, rec])
  const localKeys = new Set(local.map(x => productKey(x.product)))
  const remoteItems = useMemo(() => {
    const list = remote.items.filter(p => !localKeys.has(productKey(p)))
    if (sort === 'kcal') return [...list].sort((a, b) => (a.na100.kcal ?? 1e9) - (b.na100.kcal ?? 1e9))
    if (sort === 'bialko') return [...list].sort((a, b) => (b.na100.bialko ?? -1) - (a.na100.bialko ?? -1))
    return list
  }, [remote.items, sort, local])   // eslint-disable-line react-hooks/exhaustive-deps
  // fraza trafia do „ostatnio szukanych” dopiero, gdy coś z jej wyników otwarto albo dodano
  const remember = () => { if (query.length >= MIN_ZNAKOW) setFrazy(zapamietajFraze(query)) }

  // arkusz zawsze startuje od 100 g / 100 ml (lib/nutri.js defaultAmount); porcje są w przełączniku jednostek
  const open = product => { remember(); setSheet({ product }) }
  const quick = (product, a) => {
    if (pick) return open(product)
    remember()
    const e = st.addEntry(product, a.qty, a.unit, { date, meal })
    setAdded(x => [...x, e]); setDoneKeys(d => ({ ...d, [productKey(product)]: true }))
    st.showToast(t('common.addedTo', { meal: mealName(meal) }), { name: t('common.undo'), run: () => { st.remove('diary', e.id); setAdded(x => x.filter(y => y.id !== e.id)); setDoneKeys(d => ({ ...d, [productKey(product)]: false })) } })
  }
  const row = ({ product, badge }, i) => <ProductRow key={productKey(product) + i} product={product} badge={badge}
    done={doneKeys[productKey(product)]}
    onOpen={() => open(product)} onQuick={pick ? null : a => quick(product, a)} />

  const onCode = async ean => {
    setSheet({ lookup: ean })
    const mine = own.find(p => p.ean === ean) || favs.find(p => p.ean === ean)
    if (mine) return setSheet({ product: mine })
    try { setSheet({ product: await api.barcode(ean) }) }
    catch (e) { setSheet(e.offline ? { offlineCode: ean } : e.status === 404 ? { unknown: ean } : { codeError: ean }) }
  }
  const addPending = ean => {
    const zero = { kcal: 0, bialko: 0, tluszcz: 0, wegle: 0, blonnik: null, cukry: null, nasycone: null, sol: null }
    const e = st.save('diary', { id: newId('e'), date, meal, src: null, productId: null, name: t('add.pending.name', { code: ean }), qty: 1, unit: 'porcja', portion: t('add.pending.portion'), grams: 0, na100: zero, wartosci: zero, note: `${PENDING_NOTE}; ean ${ean}` })
    setAdded(x => [...x, e]); setSheet(null)
    st.showToast(t('add.pending.saved'))
  }
  const close = () => (onClose ? onClose() : back('/'))
  const freq = useMemo(() => frequent(st), [st.diary])   // eslint-disable-line react-hooks/exhaustive-deps
  const shown = list === 'ostatnie' ? rec.map(r => ({ product: r.product })) : list === 'czeste' ? freq.map(r => ({ product: r.product, badge: `${r.uses}×` })) : list === 'ulubione' ? favs.map(p => ({ product: p })) : own.map(p => ({ product: p, badge: p.src === 'przepis' ? t('add.badge.recipe') : null }))

  return <div className={'page add narrow' + (pick ? ' in-sheet' : '')}>
    <PageHeader title={pick ? t('add.titlePick') : t('add.title')} onBack={close}>
      {!pick && added.length > 0 && <button type="button" className="nav-done" onClick={close}>{t('add.doneCount', { n: added.length })}</button>}
    </PageHeader>
    {!pick && <div className="add-ctx">
      <Chips options={MEALS} value={meal} onChange={setMeal} label={t('common.meal')} />
      {date !== today() && <span className="add-day"><Icon name="calendar" />{relLabel(date)}</span>}
    </div>}

    <div className="add-search">
      <SearchField inputRef={inputRef} value={q} onChange={setQ} placeholder={t('add.search')} aria-label={t('add.search')} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
        trailing={<button type="button" className="scan-btn" onClick={() => setSheet({ scan: true })} aria-label={t('add.scanAria')}><Icon name="scanFrame" /></button>} />
    </div>
    {!pick && !query && <div className="add-quick four">
      <button type="button" className="qtile" onClick={() => setSheet({ scan: true })}><Icon name="barcode" /><span>{t('add.tile.scan')}</span></button>
      <button type="button" className="qtile" onClick={() => setSheet({ quick: true })}><Icon name="bolt" /><span>{t('common.quickKcal')}</span></button>
      <button type="button" className="qtile" onClick={() => go('/asystent/' + meal)}><Icon name="sparkles" /><span>{t('add.tile.describe')}</span></button>
      <button type="button" className="qtile" onClick={() => go('/produkt/nowy')}><Icon name="pencil" /><span>{t('add.tile.own')}</span></button>
    </div>}
    {!query && frazy.length > 0 && <div className="recent-q" aria-label={t('add.recent')}>
      <span className="recent-q-l"><Icon name="clock" />{t('add.recent')}</span>
      <div className="chips">
        {frazy.map(f => <button key={f} type="button" className="chip nocap" onClick={() => { setQ(f); inputRef.current?.focus() }}>{f}</button>)}
        <button type="button" className="chip nocap ghost" onClick={() => { frazy.forEach(usunFraze); setFrazy([]) }}>{t('common.clear')}</button>
      </div>
    </div>}

    {!query ? <>
      <Segmented options={LISTS} value={list} onChange={setList} label={t('add.listsAria')} className="add-seg" />
      {shown.length ? <div className="list plist">{shown.map(row)}</div>
        : list === 'ostatnie' ? <EmptyState icon="clock" title={t('add.empty.recent.title')} text={t('add.empty.recent.text')} />
          : list === 'czeste' ? <EmptyState icon="repeat" title={t('add.empty.frequent.title')} text={t('add.empty.frequent.text')} />
          : list === 'ulubione' ? <EmptyState icon="star" title={t('add.empty.fav.title')} text={t('add.empty.fav.text')} />
            : <EmptyState icon="pencil" title={t('add.empty.own.title')} text={t('add.empty.own.text')}>
              <Button variant="tinted" size="sm" icon="plus" onClick={() => go('/produkt/nowy')}>{t('add.ownAdd')}</Button></EmptyState>}
    </> : <div aria-live="polite">
      {local.length > 0 && <><h2 className="sect-t">{t('add.yours')}</h2><div className="list plist">{local.map(row)}</div></>}
      <h2 className="sect-t" style={{ marginTop: local.length ? 18 : 0 }}>{t('add.fromDb')}{remote.state === 'ok' && remoteItems.length ? ` · ${count(remoteItems.length, PRODUKT)}` : ''}</h2>
      {remote.state === 'ok' && remote.poprawione && <p className="hint fix"><Icon name="info" />{t('add.showingFor', { q: remote.poprawione })}</p>}
      {remote.state === 'ok' && remote.items.length >= 3 && <Chips options={SORTS} value={sort} onChange={setSort} label={t('add.sortAria')} />}
      {query.length < MIN_ZNAKOW ? <p className="hint">{t('add.minChars')}</p>
        : remote.state === 'loading' && !remoteItems.length ? <SkeletonRows n={5} />
          : remote.state === 'offline' ? <Notice kind="off">{t('add.offline')}</Notice>
            : remote.state === 'error' ? <Notice kind="bad" action={<button type="button" className="notice-a" onClick={() => setRetry(n => n + 1)}>{t('common.retry')}</button>}>{t('add.error')}</Notice>
              : remoteItems.length ? <div className={'list plist' + (remote.state === 'loading' ? ' stale' : '')}>{remoteItems.map((p, i) => row({ product: p }, i))}</div>
                : !local.length ? <EmptyState icon="magnifier" title={t('add.notFound.title', { q: query })} text={t('add.notFound.text')}>
                  <Button variant="tinted" size="sm" icon="plus" onClick={() => go('/produkt/nowy?nazwa=' + encodeURIComponent(query))}>{t('add.ownAdd')}</Button></EmptyState>
                  : <p className="hint">{t('add.nothingMore', { q: remote.poprawione || query })}</p>}
    </div>}

    {sheet?.product && <ProductSheet mode={pick ? 'pick' : 'add'} product={sheet.product} initial={sheet.initial} meal={meal} date={date}
      onPicked={pick} onAdded={e => setAdded(x => [...x, e])} onClose={() => setSheet(null)} />}
    {sheet?.quick && <QuickKcalSheet meal={meal} date={date} onAdded={e => setAdded(x => [...x, e])} onClose={() => setSheet(null)} />}
    {sheet?.scan && <Scanner onCode={onCode} onClose={() => setSheet(null)} />}
    {sheet?.lookup && <Dialog title={t('add.lookup.title')} text={t('add.lookup.text', { code: sheet.lookup })} onClose={() => setSheet(null)}><div className="spin big" aria-hidden="true" /></Dialog>}
    {sheet?.unknown && <Dialog title={t('add.unknown.title')} text={t('add.unknown.text', { code: sheet.unknown })} onClose={() => setSheet(null)}>
      <Button variant="primary" icon="plus" onClick={() => go('/produkt/nowy?ean=' + sheet.unknown)}>{t('add.ownAdd')}</Button>
      <Button variant="tinted" icon="scanFrame" onClick={() => setSheet({ scan: true })}>{t('add.rescan')}</Button>
      <Button variant="ghost" className="dim" onClick={() => setSheet(null)}>{t('common.cancel')}</Button>
    </Dialog>}
    {sheet?.offlineCode && <Dialog title={t('common.sync.offline')} text={t('add.offlineCode.text', { code: sheet.offlineCode })} onClose={() => setSheet(null)}>
      {!pick && <Button variant="primary" onClick={() => addPending(sheet.offlineCode)}>{t('add.savePending')}</Button>}
      <Button variant="ghost" className="dim" onClick={() => setSheet(null)}>{t('common.cancel')}</Button>
    </Dialog>}
    {sheet?.codeError && <Dialog title={t('add.codeError.title')} text={t('add.codeError.text')} onClose={() => setSheet(null)}>
      <Button variant="primary" onClick={() => onCode(sheet.codeError)}>{t('add.tryAgain')}</Button>
      <Button variant="ghost" className="dim" onClick={() => setSheet(null)}>{t('common.cancel')}</Button>
    </Dialog>}
  </div>
}
