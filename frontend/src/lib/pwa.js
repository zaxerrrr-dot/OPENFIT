// Service worker: rejestracja i aktualizacja „jednym stuknięciem”.
//
// Nowa wersja instaluje się w tle i CZEKA (public/sw.js nie przejmuje strony sam) – aplikacja pokazuje pasek
// „Jest nowa wersja – Odśwież”. Stuknięcie wysyła czekającemu workerowi {type:'skipWaiting'}; gdy przejmie
// kontrolę (controllerchange), strona przeładowuje się raz i działa już na nowych plikach. Bez paska nowa wersja
// wchodzi sama przy następnym uruchomieniu aplikacji (stary worker nie ma już kart).
// Sprawdzanie: przy starcie, przy każdym powrocie do aplikacji (nie częściej niż co 10 min) i co godzinę.
let registration = null
let reloading = false
let onReady = () => {}
let lastCheck = 0

const waiting = () => (registration && registration.waiting && navigator.serviceWorker.controller ? registration.waiting : null)
const announce = () => { if (waiting()) onReady(true) }

function watch(reg) {
  registration = reg
  announce()
  reg.addEventListener('updatefound', () => {
    const sw = reg.installing
    if (!sw) return
    sw.addEventListener('statechange', () => { if (sw.state === 'installed') announce() })
  })
}

export function checkForUpdate({ force = false } = {}) {
  if (!registration) return Promise.resolve()
  if (!force && Date.now() - lastCheck < 10 * 60e3) return Promise.resolve()
  lastCheck = Date.now()
  return registration.update().catch(() => {})
}

/** Stuknięcie „Odśwież”: aktywuje czekającą wersję i przeładowuje stronę, gdy ta przejmie kontrolę. */
export function applyUpdate() {
  const sw = waiting()
  if (!sw) { location.reload(); return }
  reloading = true
  sw.postMessage({ type: 'skipWaiting' })
  // gdyby przeglądarka nie zgłosiła zmiany kontrolera (stare WebView) – przeładuj mimo to
  setTimeout(() => location.reload(), 4000)
}

export function registerServiceWorker({ base, onUpdateReady }) {
  if (!('serviceWorker' in navigator)) return
  onReady = onUpdateReady || onReady
  const hadController = !!navigator.serviceWorker.controller
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // pierwsza instalacja (nie było kontrolera) nie wymaga przeładowania; aktualizacja – tak, raz
    if (reloading || hadController) { if (!window.__hfitReloaded) { window.__hfitReloaded = true; location.reload() } }
  })
  const start = () => navigator.serviceWorker.register(base + 'sw.js', base.startsWith('/') ? { scope: base } : undefined).then(reg => {
    watch(reg)
    lastCheck = Date.now()
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate() })
    setInterval(() => checkForUpdate({ force: true }), 60 * 60e3)
  }).catch(() => {})
  if (document.readyState === 'complete') start(); else window.addEventListener('load', start)
}
