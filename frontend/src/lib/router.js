// Mały router na hashach (działa z base './', w PWA i w aplikacji Capacitor bez konfiguracji serwera).
// Trasa = '#/segment/segment'; zakładki dolnej nawigacji to trasy pierwszego poziomu.
import { useSyncExternalStore } from 'react'
import { t } from '../i18n/core.js'
const read = () => (typeof location === 'undefined' ? '/' : (location.hash.replace(/^#/, '') || '/'))
const sub = fn => { window.addEventListener('hashchange', fn); return () => window.removeEventListener('hashchange', fn) }
export function useRoute() {
  const path = useSyncExternalStore(sub, read, () => '/')
  const parts = path.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent)
  return { path, parts }
}
export function go(path, { replace = false } = {}) {
  const url = '#' + path
  if (replace) history.replaceState(null, '', url), window.dispatchEvent(new HashChangeEvent('hashchange'))
  else location.hash = path
}
// „Wróć”: cofamy historię, a gdy strona była otwarta wprost (odświeżenie, link) – idziemy do rodzica
let depth = 0
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => { depth++ })
export function back(fallback = '/') { if (depth > 0) { depth -= 2; history.back() } else go(fallback, { replace: true }) }
export const TABS = [
  { id: 'dzis', path: '/', key: 'today', icon: 'house' },
  { id: 'historia', path: '/historia', key: 'history', icon: 'chart' },
  { id: 'przepisy', path: '/przepisy', key: 'recipes', icon: 'book' },
  { id: 'wiecej', path: '/wiecej', key: 'more', icon: 'more' }
].map(x => Object.defineProperty(x, 'name', { enumerable: true, get: () => t('common.tab.' + x.key) }))
