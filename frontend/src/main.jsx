import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { applyTheme, watchSystemTheme } from './lib/theme.js'
import './lib/platform.js'
import { useStore } from './store.js'
import { initLang } from './i18n/index.js'

initLang(); applyTheme(); watchSystemTheme()
createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)

// Service worker tylko w zbudowanej aplikacji (w trybie dev przeszkadzałby w odświeżaniu). Nowa wersja czeka na
// stuknięcie „Odśwież” w pasku (components/chrome.jsx#UpdateBar) – lib/pwa.js.
if (import.meta.env.PROD) {
  import('./lib/pwa.js').then(pwa => pwa.registerServiceWorker({ base: import.meta.env.BASE_URL, onUpdateReady: () => useStore.setState({ updateReady: true }) }))
}

// Tryb atrapy: stan dostępny w konsoli i dla testów E2E (window.__hfit.getState()).
if (import.meta.env.VITE_MOCK) window.__hfit = useStore
