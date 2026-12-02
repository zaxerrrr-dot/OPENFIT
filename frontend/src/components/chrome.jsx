// Rama aplikacji: dolna nawigacja (wyspa jak w Habcore Gym, na komputerze – boczny pasek),
// pasek stanu połączenia, komunikat „toast”.
import { useState } from 'react'
import Icon from './Icon.jsx'
import { BrandLockup } from './Brand.jsx'
import { TABS, go } from '../lib/router.js'
import { useStore, pendingCount } from '../store.js'
import { mealForHour } from '../lib/nutri.js'
import { count } from '../lib/format.js'
import { t } from '../i18n/index.js'

export const addPath = () => '/dodaj/' + mealForHour(new Date().getHours())

export function TabBar({ active }) {
  const tab = t => <button key={t.id} type="button" className={active === t.id ? 'on' : ''} aria-current={active === t.id ? 'page' : undefined} onClick={() => go(t.path)}>
    <Icon name={t.icon} /><span>{t.name}</span>
  </button>
  return <nav id="tabbar" aria-label={t('common.nav.main')}>
    <div className="side-brand"><BrandLockup size={34} /></div>
    {TABS.slice(0, 2).map(tab)}
    <button type="button" className="start" onClick={() => go(addPath())} aria-label={t('common.nav.add')}>
      <span className="cir"><Icon name="plus" /></span><span>{t('common.add')}</span>
    </button>
    {TABS.slice(2).map(tab)}
  </nav>
}

const ZMIANA = 'common.n.changeWaiting'
// Pasek pod górną krawędzią: tylko gdy jest o czym powiedzieć (brak sieci, błąd, zmiany w kolejce).
export function SyncBanner() {
  const sync = useStore(s => s.sync), online = useStore(s => s.online), pending = useStore(pendingCount)
  const syncNow = useStore(s => s.syncNow)
  if (online && sync !== 'offline' && sync !== 'error') return null
  const off = !online || sync === 'offline'
  return <div className={'conn-bar ' + (off ? 'off' : 'bad')} role="status">
    <div className="conn">
      <Icon name={off ? 'cloudSlash' : 'warning'} />
      <span className="conn-x">{off ? t('common.sync.offline') : t('common.sync.failed')}
        {pending > 0 ? t('common.sync.pending', { count: count(pending, ZMIANA) }) : off ? t('common.sync.worksOffline') : ''}</span>
      <button type="button" className="conn-a" onClick={() => syncNow()}>{t('common.retry')}</button>
    </div>
  </div>
}
// Nowa wersja aplikacji czeka w service workerze: jedno stuknięcie przełącza i przeładowuje (lib/pwa.js).
export function UpdateBar() {
  const ready = useStore(s => s.updateReady)
  const [busy, setBusy] = useState(false)
  if (!ready) return null
  const run = async () => { setBusy(true); const { applyUpdate } = await import('../lib/pwa.js'); applyUpdate() }
  return <div className="conn-bar upd" role="status">
    <div className="conn">
      <Icon name="download" />
      <span className="conn-x">{t('common.update.ready')}</span>
      <button type="button" className="conn-a" onClick={run} disabled={busy}>{busy ? t('common.update.busy') : t('common.update.apply')}</button>
    </div>
  </div>
}
export function Toast() {
  const toast = useStore(s => s.toast)
  if (!toast) return null
  return <div id="toast" role="status" aria-live="polite" key={toast.id}>
    <span>{toast.text}</span>
    {toast.action && <button type="button" onClick={() => { toast.action.run(); useStore.setState({ toast: null }) }}>{toast.action.name}</button>}
  </div>
}
