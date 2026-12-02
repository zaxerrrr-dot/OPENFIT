// Motyw: jak w Habcore Gym – ciemny domyślnie, jasny przez data-theme="light". „Automatyczny”
// idzie za systemem. Wybór trzymany na urządzeniu (to wygoda tego ekranu, nie dane konta).
import { t } from '../i18n/core.js'
const KEY = 'hfit-motyw'
export const THEMES = ['auto', 'light', 'dark'].map(id => ({ id, get name() { return t('common.theme.' + id) } }))
export function getTheme() { try { return localStorage.getItem(KEY) || 'auto' } catch { return 'auto' } }
export function applyTheme(choice = getTheme()) {
  const sysLight = typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: light)').matches
  const light = choice === 'light' || (choice === 'auto' && sysLight)
  const root = document.documentElement
  if (light) root.setAttribute('data-theme', 'light'); else root.removeAttribute('data-theme')
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', light ? '#f2f2f7' : '#000000')
}
export function setTheme(choice) { try { localStorage.setItem(KEY, choice) } catch { /* tryb prywatny */ } applyTheme(choice) }
export function watchSystemTheme() {
  if (typeof matchMedia !== 'function') return
  matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => applyTheme())
}
