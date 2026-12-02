// Ekran zgody łącznika MCP (agent M). Same żądania do własnego API (connect-src 'self'); po decyzji przejście na adres
// powrotu asystenta (claude.ai / chatgpt.com / pętla zwrotna), który API sprawdziło przy authorize.
// Strona jest poza Reactem i Vite, więc ma własny mały słownik pl/en. Język: zapisany w aplikacji (localStorage
// hfit-jezyk) → pierwszy z języków przeglądarki, który obsługujemy → polski. Nazwa aplikacji tu na sztywno.
(() => {
  const APP = 'OpenFIT'
  const T = {
    pl: {
      title: `Połącz asystenta – ${APP}`, loading: 'Wczytywanie…', loginTitle: 'Zaloguj się, aby połączyć asystenta',
      identifier: 'Nazwa konta lub e-mail', password: 'Hasło', signIn: 'Zaloguj się',
      passkey1: 'Logujesz się kluczem dostępu?', passkey2: 'Otwórz aplikację w nowej karcie', passkey3: ', zaloguj się i wróć tutaj – potem', passkey4: 'odśwież',
      account: `Konto ${APP}:`, returnTo: 'Po zgodzie wrócisz do:',
      loopback: 'Uwaga: ten adres to program na Twoim komputerze. Zgódź się tylko, jeśli sam(a) właśnie podłączasz np. Claude Code.',
      canTitle: 'Asystent będzie mógł',
      can1: `wyszukiwać produkty w bazie ${APP} (kilka wyników na zapytanie, z dziennym limitem),`,
      can2: 'czytać Twój dziennik, cele, własne produkty i przepisy,',
      can3: 'dodawać, poprawiać i usuwać wpisy w dzienniku oraz dodawać własne produkty.',
      cannot: `Nie zobaczy: hasła, innych kont ani ustawień konta. Kalorie liczy ${APP}, nie asystent. Połączenie odłączysz w aplikacji: Więcej → Połącz z Claude / ChatGPT.`,
      allowWrite: 'Pozwól zapisywać w dzienniku', validFor: 'Połączenie ważne', allow: 'Zezwól', deny: 'Odmów',
      assistant: 'Asystent', wants: n => `${n} chce połączyć się z Twoim kontem`, client: k => ` („${k}”)`,
      year: '1 rok', days: n => `${n} dni`,
      noRequest: `Brak prośby o połączenie. Zacznij od dodania ${APP} w aplikacji Claude albo ChatGPT.`,
      loadFailed: 'Nie udało się wczytać prośby o połączenie.', failed: 'Coś poszło nie tak. Spróbuj ponownie z aplikacji asystenta.',
      badLogin: 'Błędna nazwa lub hasło.', loginFailed: 'Nie udało się zalogować.', offline: `Brak połączenia z serwerem ${APP}.`
    },
    en: {
      title: `Connect an assistant – ${APP}`, loading: 'Loading…', loginTitle: 'Sign in to connect an assistant',
      identifier: 'Account name or e-mail', password: 'Password', signIn: 'Sign in',
      passkey1: 'Sign in with a passkey?', passkey2: 'Open the app in a new tab', passkey3: ', sign in and come back here – then', passkey4: 'refresh',
      account: `${APP} account:`, returnTo: 'After you allow, you’ll return to:',
      loopback: 'Note: this address is a program on your computer. Allow only if you are connecting e.g. Claude Code yourself right now.',
      canTitle: 'The assistant will be able to',
      can1: `search foods in the ${APP} database (a few results per query, with a daily limit),`,
      can2: 'read your diary, goals, your own foods and recipes,',
      can3: 'add, edit and delete diary entries and add your own foods.',
      cannot: `It won’t see your password, other accounts or account settings. Calories are calculated by ${APP}, not the assistant. You can disconnect in the app: More → Connect to Claude / ChatGPT.`,
      allowWrite: 'Allow writing to the diary', validFor: 'Connection valid for', allow: 'Allow', deny: 'Deny',
      assistant: 'An assistant', wants: n => `${n} wants to connect to your account`, client: k => ` (“${k}”)`,
      year: '1 year', days: n => `${n} days`,
      noRequest: `No connection request. Start by adding ${APP} in the Claude or ChatGPT app.`,
      loadFailed: 'Couldn’t load the connection request.', failed: 'Something went wrong. Try again from the assistant app.',
      badLogin: 'Wrong name or password.', loginFailed: 'Couldn’t sign in.', offline: `Couldn’t reach the ${APP} server.`
    }
  }
  const jezyk = () => {
    try { const z = localStorage.getItem('hfit-jezyk'); if (T[z]) return z } catch { /* tryb prywatny */ }
    for (const raw of (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language])) {
      const b = String(raw || '').toLowerCase().split('-')[0]
      if (T[b]) return b
    }
    return 'pl'
  }
  const LANG = jezyk()
  const L = T[LANG]
  document.documentElement.lang = LANG
  document.title = L.title
  for (const el of document.querySelectorAll('[data-t]')) { const v = L[el.dataset.t]; if (typeof v === 'string') el.textContent = v }
  const BASE = location.pathname.replace(/polacz\.html$/, '')
  const id = new URLSearchParams(location.search).get('r') || ''
  const $ = s => document.getElementById(s)
  const NAZWY = { claude: 'Claude', chatgpt: 'ChatGPT', other: L.assistant }
  const pokaz = (sekcja) => { for (const s of ['ladowanie', 'logowanie', 'zgoda']) $(s).hidden = s !== sekcja }
  const blad = msg => { $('blad').textContent = msg; $('blad').hidden = !msg }
  const api = (p, opt = {}) => fetch(BASE + p, { credentials: 'same-origin', ...opt, headers: { 'Content-Type': 'application/json', 'Accept-Language': LANG, ...(opt.headers || {}) } })
  $('link-aplikacja').href = BASE

  async function start() {
    blad('')
    pokaz('ladowanie')
    if (!/^[A-Za-z0-9_-]{10,64}$/.test(id)) { pokaz(''); return blad(L.noRequest) }
    const me = await api('api/me')
    if (me.status === 401) return pokaz('logowanie')
    const r = await api('api/oauth/requests/' + encodeURIComponent(id))
    if (!r.ok) { pokaz(''); const b = await r.json().catch(() => ({})); return blad(b.message || L.loadFailed) }
    const d = await r.json()
    $('tytul-zgody').textContent = L.wants(NAZWY[d.asystent] || L.assistant) + (d.asystent === 'other' ? L.client(d.klient) : '')
    $('konto').textContent = d.konto
    $('adres-powrotu').textContent = d.adresPowrotu
    $('ostrzezenie-petla').hidden = !d.petlaZwrotna
    $('wiersz-zapis').hidden = !d.zapis
    $('punkt-zapis').hidden = !d.zapis
    $('zapis').addEventListener('change', () => { $('punkt-zapis').hidden = !$('zapis').checked })
    $('dni').replaceChildren(...d.dniWybor.map(n => { const o = document.createElement('option'); o.value = n; o.textContent = n === 365 ? L.year : L.days(n); o.selected = n === d.dni; return o }))
    pokaz('zgoda')
  }

  async function decyzja(rodzaj) {
    for (const b of ['zezwol', 'odmow']) $(b).disabled = true
    blad('')
    const r = await api(`api/oauth/requests/${encodeURIComponent(id)}/${rodzaj}`, { method: 'POST', body: JSON.stringify(rodzaj === 'approve' ? { zapis: $('zapis').checked, dni: Number($('dni').value) } : {}) })
    const b = await r.json().catch(() => ({}))
    if (r.ok && b.redirect) return location.assign(b.redirect)
    for (const x of ['zezwol', 'odmow']) $(x).disabled = false
    blad(b.message || L.failed)
  }

  $('formularz-logowania').addEventListener('submit', async e => {
    e.preventDefault()
    blad('')
    const f = new FormData(e.target)
    const r = await api('api/login', { method: 'POST', body: JSON.stringify({ identifier: f.get('identifier'), password: f.get('password') }) })
    if (r.ok) return start()
    const b = await r.json().catch(() => ({}))
    blad(r.status === 401 ? L.badLogin : b.message || L.loginFailed)
  })
  $('odswiez').addEventListener('click', start)
  $('zezwol').addEventListener('click', () => decyzja('approve'))
  $('odmow').addEventListener('click', () => decyzja('deny'))
  start().catch(() => { pokaz(''); blad(L.offline) })
})()
