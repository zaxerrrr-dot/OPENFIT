/* OpenFIT – service worker (agent C).
 *
 * Trzyma WYŁĄCZNIE powłokę aplikacji (HTML, JS, CSS, fonty, ikony). Odpowiedzi /api/* nigdy nie
 * trafiają do pamięci podręcznej – produkty z wyszukiwarki i bazy nie mogą leżeć na urządzeniu.
 * Offline aplikacja działa na IndexedDB (dziennik + migawki ostatnich/ulubionych/własnych).
 * Wylogowanie: strona wysyła {type:'wipe'} – usuwamy wszystkie pamięci podręczne.
 * Aktualizacja: nowa wersja instaluje się w tle i czeka; strona pokazuje pasek „Jest nowa wersja – Odśwież”
 * i po stuknięciu wysyła {type:'skipWaiting'} (src/lib/pwa.js).
 */
const BUILD = '__BUILD__'
const SHELL = /*SHELL*/[]
const CACHE = 'hfit-shell-' + BUILD

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['./', './index.html', './manifest.json', './fit-favicon.png', './fit-icon-180.png', './fit-icon-192.png', ...SHELL]).catch(() => {})))
  // Bez skipWaiting(): nowa wersja czeka, aż użytkownik stuknie „Odśwież” w pasku aplikacji (wiadomość
  // {type:'skipWaiting'}) albo zamknie aplikację. Dzięki temu otwarta strona nigdy nie zostaje ze starym kodem
  // i nową pamięcią podręczną naraz. Pierwsza instalacja (nie ma czego zastępować) aktywuje się od razu sama.
})

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()))
})

self.addEventListener('message', e => {
  if (e.data && e.data.type === 'skipWaiting') { self.skipWaiting(); return }
  if (e.data && e.data.type === 'wipe') {
    e.waitUntil(caches.keys().then(keys => Promise.all(keys.map(k => caches.delete(k)))))
  }
})

self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  // API: zawsze sieć, nigdy pamięć podręczna.
  if (url.pathname.includes('/api/') || url.pathname.endsWith('/health')) return
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('./index.html', { ignoreSearch: true })))
    return
  }
  // powłoka: najpierw pamięć podręczna; plik pobrany z sieci (np. po wylogowaniu, które ją czyści) wraca do niej
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(res => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)) }
    return res
  })))
})
