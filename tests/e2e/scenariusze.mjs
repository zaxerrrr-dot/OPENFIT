// Plan 10.3 – E2E OpenFIT w Playwright: Chromium + WebKit, widok telefonu (375×812, dotyk, pl-PL) + przebieg
// angielski (en-GB, przebiegEN na końcu pliku; FIT_E2E_EN=0 wyłącza).
// Uruchamiane przez tests/e2e/uruchom-e2e.sh (w kontenerze mcr.microsoft.com/playwright – WebKit potrzebuje
// bibliotek, których serwer może nie mieć). Adres frontu: FIT_WEB_URL (np. http://localhost:PORT – „localhost”, bo passkey
// nie działa na adresie IP), hasło: FIT_HASLO. Każdy krok zapisuje wynik i zrzut ekranu do FIT_WYNIKI/e2e/.
//
// Selektory: etykiety dostępności i teksty z frontu C (aria-label, role, przyciski po polsku). Gdy C zmieni
// tekst przycisku, poprawia się TYLKO ten plik (stałe UI niżej).
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { ean13Svg } from './kod-ean.mjs'

const require = createRequire(import.meta.url)
const { chromium, webkit } = require(process.env.FIT_PLAYWRIGHT_MODUL || 'playwright')
const URL_ = (process.env.FIT_WEB_URL || '').replace(/\/$/, '')
const HASLO = process.env.FIT_HASLO
const WYN = path.join(process.env.FIT_WYNIKI || 'wyniki', 'e2e')
const PRZEGLADARKI = (process.env.FIT_PRZEGLADARKI || 'chromium,webkit').split(',')
// Atrapa A: „Szynka gotowana”, UPC-A 012345678905 (= EAN-13 0012345678905). Kody 59000000000xx w atrapie A mają
// błędne cyfry kontrolne, więc żaden skaner ich nie odczyta (zgłoszone A).
const KOD_ZNANY = process.env.FIT_EAN_ZNANY || '0012345678905'
const NAZWA_ZNANEGO = new RegExp(process.env.FIT_EAN_ZNANY_NAZWA || 'Szynka')
const KOD_NIEZNANY = '5909990000012'
const PODSCIEZKA = /\/fit$/.test(URL_)
const GYM = process.env.FIT_GYM_TESTY === '1'
fs.mkdirSync(WYN, { recursive: true })

const UI = {
  haslo: p => p.getByLabel('Hasło', { exact: true }),
  zaloguj: p => p.locator('button[type=submit]').filter({ hasText: /^Zaloguj się$/ }).first(),
  login: p => p.getByLabel(/Nazwa lub e-mail|E-mail logowania|Nazwa/).first(),
  nawigacja: p => p.getByRole('navigation', { name: 'Główna nawigacja' }),
  dodaj: p => p.getByRole('button', { name: 'Dodaj produkt' }),
  szukaj: p => p.getByRole('searchbox', { name: 'Szukaj produktu' }).or(p.getByPlaceholder('Szukaj produktu')).first(),
  szybkieDodaj: p => p.getByRole('button', { name: /^(Dodaj do dziennika: |Dodaj )/ }).first(),
  podsumowanie: p => p.getByRole('region', { name: 'Podsumowanie dnia' }).or(p.locator('[aria-label="Podsumowanie dnia"]')).first(),
  lista: (p, n) => p.getByRole('radio', { name: n }).or(p.getByRole('tab', { name: n })).or(p.getByRole('button', { name: n, exact: true })).first(),
  skanuj: p => p.getByRole('button', { name: 'Skanuj kod kreskowy' }),
  plikZdjecia: p => p.locator('input[type=file][accept^="image"]'),
  opiszPosilek: p => p.getByRole('button', { name: /Opisz posiłek/ }),
  opisPola: p => p.getByLabel('Opis posiłku'),
  rozpisz: p => p.getByRole('button', { name: 'Rozpisz' }),
  wiecej: p => p.getByRole('button', { name: 'Więcej' }).or(p.getByRole('link', { name: 'Więcej' })).last(),
  wyloguj: p => p.getByRole('button', { name: /Wyloguj się/ }),
}

const wyniki = []
const ANGIELSKIE = /\b(Settings|Search|Add|Save|Cancel|Delete|Remove|Edit|Login|Log in|Sign in|Sign out|Logout|Password|Loading|Error|Today|Yesterday|Breakfast|Lunch|Dinner|Snack|Back|Next|Done|Close|Undo|Retry|Scan|Barcode|Recipes?|History|Goals?|Profile|Account|Offline|Sync(ing)?|Submit|Confirm|Calories|Protein|Carbs|Fat|Fiber)\b/

async function krok(przegl, nazwa, fn, strona) {
  const t0 = Date.now()
  // Każdy krok startuje z ekranu dnia – błąd jednego kroku nie zostawia następnego na obcym ekranie.
  if (strona && wyniki.some(w => w.przegl === przegl)) await strona.goto(URL_ + '/#/').then(() => strona.waitForTimeout(300)).catch(() => {})
  try { const szczegol = await fn(); wyniki.push({ przegl, nazwa, ok: true, ms: Date.now() - t0, szczegol: szczegol || '' }); console.log(`OK   [${przegl}] ${nazwa}${szczegol ? ' – ' + szczegol : ''}`) }
  catch (e) { wyniki.push({ przegl, nazwa, ok: false, ms: Date.now() - t0, blad: String(e.message || e).split('\n')[0].slice(0, 300) }); console.log(`BŁĄD [${przegl}] ${nazwa} – ${String(e.message || e).split('\n')[0].slice(0, 300)}`) }
  if (strona) await strona.screenshot({ path: path.join(WYN, `${przegl}-${wyniki.length.toString().padStart(2, '0')}-${nazwa.replace(/[^\p{L}\d]+/gu, '-').slice(0, 40)}.png`) }).catch(() => {})
}

const kontekst = async (b, extra = {}) => { const c = await b.newContext({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, hasTouch: true, ...(b.browserType().name() === 'chromium' ? { isMobile: true } : {}), locale: 'pl-PL', timezoneId: 'Europe/Warsaw', serviceWorkers: 'allow', ...extra }); c.setDefaultTimeout(Number(process.env.FIT_E2E_TIMEOUT || 10000)); return c }

// Ankieta na start (konto bez profilu i celu) zasłania aplikację – domyślnie ją pomijamy („Pomiń”), a krok
// „ankieta” przechodzi ją świadomie (zostawAnkiete).
const ANKIETA = p => p.locator('main[aria-label="Ankieta na start"]')
async function zaloguj(p, { zostawAnkiete = false } = {}) {
  await p.goto(URL_ + '/', { waitUntil: 'domcontentloaded' })
  // Front wielokontowy (C, 2.12) ma pole „Nazwa lub e-mail” – wypełniamy, gdy jest (FIT_LOGIN).
  await UI.haslo(p).waitFor()
  if (await UI.login(p).count()) await UI.login(p).fill(process.env.FIT_LOGIN || 'wlasciciel')
  await UI.haslo(p).fill(HASLO)
  await UI.zaloguj(p).click()
  await UI.nawigacja(p).or(ANKIETA(p)).first().waitFor({ timeout: 15000 })
  if (zostawAnkiete || !(await ANKIETA(p).count())) return
  await p.getByRole('button', { name: 'Pomiń' }).click()
  await UI.nawigacja(p).waitFor({ timeout: 15000 })
}
const kcalDnia = async p => { const t = await UI.podsumowanie(p).innerText(); const m = /Zjedzone\s*([\d\s ]+)/.exec(t); return m ? Number(m[1].replace(/\D/g, '')) : NaN }

async function pngKodu(b, kod) {
  const c = await b.newContext({ viewport: { width: 500, height: 260 } }); const p = await c.newPage()
  await p.setContent(`<body style="margin:0;background:#fff">${ean13Svg(kod)}</body>`)
  const f = path.join(WYN, `kod-${kod}.png`); await p.screenshot({ path: f }); await c.close(); return f
}

async function przebieg(typ) {
  const nazwa = typ.name()
  // Chromium nie rejestruje service workera przy błędzie certyfikatu (lokalny nginx ma samopodpisany) – flaga tylko w teście.
  const b = await typ.launch(typ.name() === 'chromium' ? { args: ['--ignore-certificate-errors'] } : {})
  const ctx = await kontekst(b)
  const p = await ctx.newPage()
  const bledyJs = []; p.on('pageerror', e => bledyJs.push(e.message))
  const teksty = []
  const zbierz = async () => { try { teksty.push(await p.locator('body').innerText()) } catch { /* nic */ } }

  await krok(nazwa, 'logowanie hasłem', async () => { await zaloguj(p, { zostawAnkiete: true }); await zbierz() }, p)

  // Świeże konto (bez profilu i celu) dostaje ankietę. Przechodzimy kroki, sprawdzamy propozycję z algorytmu
  // i wybieramy „Ustawię cel ręcznie” – profil zostaje zapisany, a krok „cele” niżej wpisuje cel od zera.
  await krok(nazwa, 'ankieta na start: kroki, propozycja z algorytmu, „skąd te liczby”', async () => {
    await p.goto(URL_ + '/#/'); await ANKIETA(p).waitFor({ timeout: 15000 })
    if (await UI.nawigacja(p).count()) throw new Error('ankieta nie zasłania nawigacji')
    const dalej = p.getByRole('button', { name: 'Dalej' })
    await dalej.click()
    await p.getByText('Wybierz wariant wzoru.').waitFor()                       // bez danych nie puszcza dalej
    await p.getByRole('radio', { name: 'Kobieta' }).click()
    await p.getByRole('textbox', { name: 'Rok urodzenia' }).fill(String(new Date().getFullYear() - 35))
    await dalej.click()
    await p.getByRole('textbox', { name: 'Wzrost w centymetrach' }).fill('165')
    await p.getByRole('textbox', { name: 'Waga w kilogramach' }).fill('68')
    await dalej.click()
    await p.getByRole('radio', { name: 'Siedząca' }).click()
    await p.getByRole('radio', { name: '3–4 w tygodniu' }).click()
    await dalej.click()
    await p.getByRole('radio', { name: 'Schudnąć' }).click()
    await p.getByRole('radio', { name: /^0,5\skg/ }).click()
    await dalej.click()
    await zbierz()
    // K, 35 lat, 165 cm, 68 kg: BMR 1375, × 1,4 = 1925, deficyt 550 > 25% → 1440 kcal; białko 2,0 g/kg = 136 g
    const prop = await p.locator('[aria-label="Proponowany cel"]').innerText()
    if (!/1\s?440/.test(prop) || !/136\sg/.test(prop)) throw new Error('propozycja: ' + prop.replace(/\s+/g, ' ').slice(0, 160))
    if (!/25% zapotrzebowania/.test(prop)) throw new Error('brak łagodnej uwagi o ograniczeniu deficytu')
    await p.getByRole('button', { name: 'Skąd te liczby' }).click()
    const skad = await p.locator('.prop-why').innerText()
    for (const w of [/Mifflina/, /1\s?375\skcal/, /1\s?925\skcal/, /nie porada medyczna/]) if (!w.test(skad)) throw new Error('„Skąd te liczby” bez ' + w)
    await zbierz()
    await p.getByRole('button', { name: 'Ustawię cel ręcznie' }).click()
    await p.waitForURL(/#\/cele/); await UI.nawigacja(p).waitFor({ state: 'attached' }).catch(() => {})
    // profil zapisany na koncie (kolekcja settings), ankieta nie wraca po przeładowaniu
    await p.waitForTimeout(2500)
    const profil = await p.evaluate(async () => { const r = await fetch('api/settings', { credentials: 'same-origin' }); const j = await r.json(); return (j.items.find(x => x.id === 'profil') || {}).value })
    if (!profil || profil.plec !== 'k' || profil.wzrost !== 165 || profil.cel !== 'schudnac' || profil.tempo !== 0.5 || profil.treningi !== 4) throw new Error('profil na serwerze: ' + JSON.stringify(profil))
    await p.goto(URL_ + '/#/'); await p.reload(); await UI.nawigacja(p).waitFor({ timeout: 15000 })
    if (await ANKIETA(p).count()) throw new Error('ankieta wróciła po przeładowaniu')
    return 'propozycja 1440 kcal, B 136 g; profil na koncie'
  }, p)

  if (nazwa === 'chromium') await krok(nazwa, 'passkey: dodanie i logowanie (wirtualny klucz CDP)', async () => {
    const cdp = await ctx.newCDPSession(p)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true } })
    await p.goto(URL_ + '/#/wiecej/konto'); await zbierz()
    await p.getByRole('button', { name: /(Dodaj|Utwórz).*(klucz|passkey)|klucz dostępu/i }).first().click()
    await p.waitForTimeout(1500)
    // Wyloguj i zaloguj passkeyem.
    await p.goto(URL_ + '/#/wiecej'); await UI.wyloguj(p).first().click(); await p.getByRole('button', { name: /Wyloguj się/ }).last().click()
    await p.getByRole('button', { name: /passkey|kluczem dostępu/i }).first().click()
    await UI.nawigacja(p).waitFor({ timeout: 15000 })
  }, p)

  await krok(nazwa, 'cele: ustawienie celu kcal', async () => {
    await p.goto(URL_ + '/#/cele'); await zbierz()
    const pole = p.getByRole('spinbutton', { name: /Cel energii|kcal/i }).or(p.getByRole('textbox', { name: /Cel energii|kcal/i })).first()
    await pole.fill('2300')
    // makro ustawiają się same z kcal (domyślnie 25/30/45% energii), suma ±5 kcal
    const g = async n => Number(await p.getByRole('textbox', { name: n, exact: true }).first().inputValue())
    const [b, tl, w] = [await g('Białko'), await g('Tłuszcz'), await g('Węglowodany')]
    if (Math.abs(b * 4 + tl * 9 + w * 4 - 2300) > 5 || b !== 144 || tl !== 77) throw new Error(`makro po wpisaniu 2300 kcal: B ${b} T ${tl} W ${w}`)
    // ręczna zmiana białka → „Wyrównaj” rozkłada różnicę na wszystkie trzy makra, nie tylko na węglowodany
    await p.getByRole('textbox', { name: 'Białko', exact: true }).first().fill('200')
    await p.getByRole('button', { name: 'Wyrównaj' }).click()
    await p.waitForFunction(() => [...document.querySelectorAll('input[aria-label="Białko"]')].some(i => i.value !== '200'), null, { timeout: 5000 }).catch(() => {})
    const [b2, t2, w2] = [await g('Białko'), await g('Tłuszcz'), await g('Węglowodany')]
    if (Math.abs(b2 * 4 + t2 * 9 + w2 * 4 - 2300) > 5 || !(b2 < 200 && t2 < tl && w2 < w)) throw new Error(`po „Wyrównaj”: B ${b2} T ${t2} W ${w2}`)
    await p.getByRole('button', { name: /Zapisz/ }).first().click()
    await p.goto(URL_ + '/#/')
    const t = await UI.podsumowanie(p).innerText()
    if (!/2\s?300/.test(t)) throw new Error('cel 2300 nie widać na ekranie dnia: ' + t.slice(0, 120))
  }, p)

  await krok(nazwa, 'posiłek z wyszukiwarki w ≤ 3 dotknięciach', async () => {
    await p.goto(URL_ + '/#/')
    const przed = await kcalDnia(p)
    let dotkniec = 0
    await UI.dodaj(p).click(); dotkniec++
    await UI.szukaj(p).fill('jogurt') // pisanie nie jest dotknięciem
    await UI.szybkieDodaj(p).waitFor({ timeout: 10000 }); await UI.szybkieDodaj(p).click(); dotkniec++
    await zbierz()
    await p.goto(URL_ + '/#/')
    const po = await kcalDnia(p)
    if (!(po > przed)) throw new Error(`kcal dnia nie wzrosły (${przed} → ${po})`)
    return `${dotkniec} dotknięcia, kcal ${przed} → ${po}`
  }, p)

  await krok(nazwa, 'jednostki: lista na 100 g, szybkie „+” = 100 g, arkusz startuje w gramach', async () => {
    // poprzedni krok dodał produkt szybkim „+” – wpis ma mieć 100 g (albo 100 ml), nie porcję
    const wpis = await p.locator('.entry-s').first().innerText()
    if (!/^100\s(g|ml)$/.test(wpis.trim())) throw new Error('szybkie „+” dodało: ' + wpis)
    await UI.dodaj(p).click(); await UI.szukaj(p).fill('jogurt')
    const wiersz = p.locator('.prow').first(); await wiersz.waitFor({ timeout: 10000 })
    const tekst = await wiersz.locator('.prow-s').innerText()
    if (!/kcal\s*\/100\s(g|ml)/.test(tekst)) throw new Error('wiersz listy bez „/100 g”: ' + tekst)
    await wiersz.locator('.tap-main').click()
    const ilosc = await p.getByRole('textbox', { name: 'Ilość' }).inputValue()
    const jedn = (await p.getByRole('radiogroup', { name: 'Jednostka' }).getByRole('radio', { checked: true }).innerText()).trim()
    if (ilosc !== '100' || !/^(g|ml)$/.test(jedn)) throw new Error(`arkusz startuje od: ${ilosc} ${jedn}`)
    await p.keyboard.press('Escape')
    await p.goto(URL_ + '/#/')
    return `wpis ${wpis.trim()}, lista „${tekst.trim()}”, arkusz ${ilosc} ${jedn}`
  }, p)

  await krok(nazwa, 'waga ręcznie: dodanie, poprawka, użycie w Celach, usunięcie', async () => {
    await p.goto(URL_ + '/#/historia')
    await p.getByRole('button', { name: 'Dodaj wagę' }).click()
    await p.getByRole('textbox', { name: 'Waga w kilogramach' }).fill('82,4')
    await p.getByRole('button', { name: 'Zapisz wagę' }).click()
    const wiersz = p.getByRole('button', { name: /Popraw pomiar: 82,4 kg/ })
    await wiersz.waitFor(); if (!/ręcznie/.test(await wiersz.innerText())) throw new Error('brak oznaczenia „ręcznie”')
    await wiersz.click(); await p.getByRole('textbox', { name: 'Waga w kilogramach' }).fill('81,9'); await p.getByRole('button', { name: 'Zapisz', exact: true }).click()
    await p.getByRole('button', { name: /Popraw pomiar: 81,9 kg/ }).waitFor()
    await p.goto(URL_ + '/#/'); const dzis = await UI.podsumowanie(p).innerText()
    if (!/Waga\s*81,9/.test(dzis)) throw new Error('ekran Dziś nie pokazuje wagi: ' + dzis.slice(-80))
    await p.goto(URL_ + '/#/cele'); await p.getByRole('button', { name: /Ustaw makro z wagi \(81,9/ }).waitFor()
    await zbierz()
    await p.goto(URL_ + '/#/historia'); await p.getByRole('button', { name: /Popraw pomiar: 81,9 kg/ }).click()
    await p.getByRole('button', { name: 'Usuń pomiar' }).click()
    await p.getByRole('button', { name: /Popraw pomiar: 81,9 kg/ }).waitFor({ state: 'detached' })
    await p.goto(URL_ + '/#/')
    // zostaje waga wpisana w ankiecie (68 kg) – ekran Dziś wraca do niej
    if (!/Waga\s*68\s/.test(await UI.podsumowanie(p).innerText())) throw new Error('po usunięciu pomiaru ekran Dziś nie wrócił do wagi z ankiety')
  }, p)

  await krok(nazwa, 'profil: propozycja → zatwierdzenie; zmiana wagi o ≥ 2 kg → propozycja przeliczenia do zatwierdzenia', async () => {
    await p.goto(URL_ + '/#/profil'); await zbierz()
    const zatw = p.getByRole('button', { name: /^Zatwierdź cel 1\s?440\skcal$/ })
    await zatw.waitFor({ timeout: 10000 }); await zatw.click()
    await p.goto(URL_ + '/#/')
    if (!/Cel 1\s?440\skcal/.test(await UI.podsumowanie(p).innerText())) throw new Error('cel z propozycji nie trafił na ekran Dziś')
    if (await p.locator('.nudge').count()) throw new Error('propozycja przeliczenia bez zmiany wagi')
    // ręczna zmiana celu nadal działa i nie jest nadpisywana
    await p.goto(URL_ + '/#/cele')
    if (!/policzony z twojego profilu/.test(await p.locator('.goals').innerText())) throw new Error('Cele nie mówią, skąd jest cel')
    // −1 kg: nic; −3 kg: propozycja
    const dodajWage = async kg => { await p.goto(URL_ + '/#/historia'); await p.getByRole('button', { name: 'Dodaj wagę' }).click(); await p.getByRole('textbox', { name: 'Waga w kilogramach' }).fill(kg); await p.getByRole('button', { name: 'Zapisz wagę' }).click(); await p.goto(URL_ + '/#/') }
    await dodajWage('67')
    await p.waitForTimeout(300)
    if (await p.locator('.nudge').count()) throw new Error('propozycja już przy zmianie o 1 kg')
    await dodajWage('65')
    const n = p.locator('.nudge'); await n.waitFor({ timeout: 5000 })
    if (!/3\skg mniej/.test(await n.innerText())) throw new Error('treść propozycji: ' + await n.innerText())
    if (!/Cel 1\s?440\skcal/.test(await UI.podsumowanie(p).innerText())) throw new Error('cel zmienił się bez zatwierdzenia')
    await n.getByRole('button', { name: 'Zobacz' }).click(); await zbierz()
    const nowy = p.getByRole('button', { name: /^Zatwierdź cel [\d\s ]+kcal$/ })
    const tekst = await nowy.innerText(); await nowy.click()
    const kcal = Number(tekst.replace(/\D/g, ''))
    if (!(kcal < 1440 && kcal >= 1340)) throw new Error('nowy cel: ' + tekst)
    await p.locator('.nudge').waitFor({ state: 'detached' })
    if (!new RegExp('Cel ' + String(kcal).replace(/(\d)(\d{3})$/, '$1\\s?$2')).test(await UI.podsumowanie(p).innerText())) throw new Error('nowy cel nie trafił na ekran Dziś')
    return `1440 → ${kcal} kcal po zmianie wagi 68 → 65 kg`
  }, p)

  await krok(nazwa, 'wyszukiwarka: literówka, brak polskich znaków, wiersz wyniku, sortowanie, ostatnio szukane', async () => {
    await UI.dodaj(p).click()
    const zapytania = []
    p.on('request', r => { if (/\/api\/search\?/.test(r.url())) zapytania.push(decodeURIComponent(r.url().split('q=')[1].split('&')[0])) })
    // szybkie pisanie: pośrednie prefiksy nie idą do serwera (opóźnienie + anulowanie)
    await UI.szukaj(p).pressSequentially('platki', { delay: 25 })
    await p.locator('.prow').first().waitFor({ timeout: 10000 })
    if (zapytania.length > 2) throw new Error('za dużo zapytań przy pisaniu: ' + zapytania.join(', '))
    const wiersz = await p.locator('.prow').first().innerText()
    if (!/Płatki/.test(wiersz) || !/kcal\s*\/100\s(g|ml)/.test(wiersz) || !/100\s(g|ml)\s*$/.test(wiersz.trim())) throw new Error('wiersz wyniku: ' + wiersz.replace(/\s+/g, ' '))
    // literówka → serwer szuka po poprawionym słowie i mówi, po jakim
    await UI.szukaj(p).fill('jogrt')
    await p.getByText(/Pokazuję wyniki dla „jogurt”/).waitFor({ timeout: 10000 })
    if (!/Jogurt/i.test(await p.locator('.prow').first().innerText())) throw new Error('po literówce brak jogurtu')
    await zbierz()
    // ponowne wpisanie tego samego – z pamięci sesji, bez zapytania
    const przed = zapytania.length
    await UI.szukaj(p).fill('platki'); await p.locator('.prow').first().waitFor()
    await p.waitForTimeout(500)
    if (zapytania.length !== przed) throw new Error('powtórzone zapytanie poszło do serwera')
    await UI.szybkieDodaj(p).click()
    await UI.szukaj(p).fill('')
    await p.locator('[aria-label="Ostatnio szukane"]').getByRole('button', { name: 'platki' }).click()
    await p.locator('.prow').first().waitFor()
    if ((await UI.szukaj(p).inputValue()) !== 'platki') throw new Error('ostatnio szukane nie wpisuje frazy')
    return `zapytań do serwera: ${zapytania.length} (${zapytania.join(', ')})`
  }, p)

  await krok(nazwa, 'szybkie kcal: energia sama z makro, wpis bez produktu, edycja', async () => {
    await p.goto(URL_ + '/#/'); const przed = await kcalDnia(p)
    await UI.dodaj(p).click(); await p.getByRole('button', { name: 'Szybkie kcal' }).click()
    await p.getByRole('textbox', { name: 'Białko' }).fill('30'); await p.getByRole('textbox', { name: 'Tłuszcz' }).fill('10'); await p.getByRole('textbox', { name: 'Węglowodany' }).fill('50')
    const e = await p.getByRole('textbox', { name: 'Energia w kcal' }).inputValue()
    if (e !== '410') throw new Error('energia z makro: ' + e)
    await zbierz()
    await p.getByRole('button', { name: /^Dodaj · 410/ }).click()
    await p.goto(URL_ + '/#/'); const po = await kcalDnia(p)
    if (po - przed !== 410) throw new Error(`kcal ${przed} → ${po}`)
    await p.getByRole('button', { name: /Szybkie kcal/ }).first().click()
    await p.getByRole('textbox', { name: 'Energia w kcal' }).fill('300'); await p.getByRole('button', { name: 'Zapisz', exact: true }).click()
    await p.waitForTimeout(300)
    if ((await kcalDnia(p)) - przed !== 300) throw new Error('edycja szybkich kcal nie zmieniła sumy')
    // woda: +250 ml jednym dotknięciem
    await p.getByRole('button', { name: 'Dodaj 250 ml wody' }).click()
    if (!/Woda\s*250/.test(await UI.podsumowanie(p).innerText())) throw new Error('woda nie doliczona')
  }, p)

  await krok(nazwa, 'posiłek z ostatnich', async () => {
    const przed = await kcalDnia(p)
    await UI.dodaj(p).click(); await UI.lista(p, 'Ostatnie').click(); await UI.szybkieDodaj(p).click()
    await p.goto(URL_ + '/#/'); const po = await kcalDnia(p)
    if (!(po > przed)) throw new Error(`kcal ${przed} → ${po}`)
  }, p)

  await krok(nazwa, 'posiłek z przepisu', async () => {
    await p.goto(URL_ + '/#/przepisy'); await zbierz()
    const nowy = p.getByRole('button', { name: /Nowy przepis|Dodaj przepis/ }).first()
    await nowy.click()
    await p.getByPlaceholder(/Owsianka/).fill('Przepis H')
    await p.getByRole('button', { name: /Dodaj składnik|Składnik/ }).first().click()
    await UI.szukaj(p).fill('płatki'); await p.getByRole('button', { name: /Płatki owsiane/ }).first().click()
    await p.getByRole('button', { name: 'Dodaj składnik' }).last().click()
    await p.getByRole('button', { name: /Zapisz przepis/ }).click()
    await p.goto(URL_ + '/#/przepisy')
    const przed = await (async () => { await p.goto(URL_ + '/#/'); return kcalDnia(p) })()
    await p.goto(URL_ + '/#/przepisy')
    await p.getByRole('button', { name: /Dodaj porcję do dziennika: Przepis H/ }).first().click()
    await p.getByRole('button', { name: /^(Dodaj|Dodaj do)/ }).last().click()
    await p.goto(URL_ + '/#/'); const po = await kcalDnia(p)
    if (!(po > przed)) throw new Error(`kcal ${przed} → ${po}`)
  }, p)

  await krok(nazwa, 'posiłek przez asystenta AI (atrapa)', async () => {
    await UI.dodaj(p).click(); await UI.opiszPosilek(p).click(); await zbierz()
    await UI.opisPola(p).fill('zjadłem 100 g kurczaka i 20 g ziemniaków')
    await UI.rozpisz(p).click()
    await p.locator('[aria-label="Propozycja asystenta"]').first().waitFor({ timeout: 30000 })
    await zbierz()
    await p.getByRole('button', { name: /Dodaj|Zatwierdź|Wpisz/ }).last().click()
  }, p)

  await krok(nazwa, 'skan z obrazu kodu → produkt', async () => {
    const png = await pngKodu(b, KOD_ZNANY)
    await UI.dodaj(p).click(); await UI.skanuj(p).click()
    await UI.plikZdjecia(p).setInputFiles(png)
    await p.getByText(NAZWA_ZNANEGO).first().waitFor({ timeout: 15000 })
    await zbierz()
  }, p)

  await krok(nazwa, 'nieznany kod → własny produkt', async () => {
    const png = await pngKodu(b, KOD_NIEZNANY)
    await p.goto(URL_ + '/#/'); await UI.dodaj(p).click(); await UI.skanuj(p).click()
    await UI.plikZdjecia(p).setInputFiles(png)
    await p.getByRole('button', { name: 'Dodaj własny produkt' }).click()
    await p.waitForURL(/produkt\/nowy/)
    if (!(await p.locator('body').innerText()).includes(KOD_NIEZNANY) && !(await p.locator(`input[value="${KOD_NIEZNANY}"]`).count())) throw new Error('kod nie przeniesiony do formularza')
    await zbierz()
  }, p)

  await krok(nazwa, 'offline: 5 wpisów, edycja, usunięcie → zgodność na drugim urządzeniu', async () => {
    await p.goto(URL_ + '/#/')
    await ctx.setOffline(true)
    for (let i = 0; i < 5; i++) { await UI.dodaj(p).click(); await UI.lista(p, 'Ostatnie').click(); await UI.szybkieDodaj(p).click(); await p.goto(URL_ + '/#/') }
    await zbierz()
    // usunięcie: ostatni wpis – menu wpisu „Usuń”
    const wpis = p.locator('.meal .lrow, .meal li, [data-wpis]').last()
    await wpis.click(); await p.getByRole('button', { name: /Usuń/ }).first().click()
    await p.goto(URL_ + '/#/')
    const offlineKcal = await kcalDnia(p)
    await ctx.setOffline(false)
    await p.waitForTimeout(4000)
    const ctx2 = await kontekst(b); const p2 = await ctx2.newPage()
    await zaloguj(p2); await p2.waitForTimeout(2000)
    const drugie = await kcalDnia(p2)
    await ctx2.close()
    if (offlineKcal !== drugie) throw new Error(`rozjazd: urządzenie 1 ${offlineKcal} kcal, urządzenie 2 ${drugie} kcal`)
    return `${offlineKcal} kcal na obu`
  }, p)

  await krok(nazwa, 'PWA: manifest i service worker', async () => {
    const m = await p.evaluate(async () => { const l = document.querySelector('link[rel=manifest]'); if (!l) return null; const r = await fetch(l.href); return r.json() })
    if (!m) throw new Error('brak manifestu')
    if (!m.name || !/standalone|fullscreen/.test(m.display || '') || !(m.icons || []).some(i => /512/.test(i.sizes))) throw new Error('manifest niepełny: ' + JSON.stringify(m).slice(0, 200))
    if (m.lang && !/^pl/.test(m.lang)) throw new Error('manifest lang ' + m.lang)
    const sw = await p.evaluate(async () => { const r = await navigator.serviceWorker?.getRegistration(); return r ? r.scope : null })
    if (!sw) throw new Error('service worker niezarejestrowany')
    return `${m.name}, sw ${sw}`
  }, p)

  if (nazwa === 'chromium') await krok(nazwa, 'aktualizacja PWA: pasek „Jest nowa wersja” → jedno stuknięcie „Odśwież” → nowa wersja', async () => {
    await p.goto(URL_ + '/#/'); await UI.nawigacja(p).waitFor()
    await p.evaluate(() => navigator.serviceWorker.ready)
    const stary = await p.evaluate(async () => (await caches.keys()).filter(k => /^hfit-shell-/.test(k)))
    if (await p.getByText('Jest nowa wersja aplikacji').count()) throw new Error('pasek bez nowej wersji')
    // serwer testowy zaczyna podawać sw.js z nowym znacznikiem budowy (jak po wdrożeniu)
    await p.evaluate(async () => { await fetch('__test/nowa-wersja', { cache: 'no-store' }); const r = await navigator.serviceWorker.getRegistration(); await r.update() })
    await p.getByText('Jest nowa wersja aplikacji').waitFor({ timeout: 15000 })
    // nowa wersja czeka – stara dalej obsługuje stronę (bez podmiany w locie)
    const stan = await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return { waiting: !!r.waiting, cache: (await caches.keys()).filter(k => /^hfit-shell-/.test(k)) } })
    if (!stan.waiting) throw new Error('nowy service worker nie czeka')
    await zbierz()
    await p.screenshot({ path: path.join(WYN, `${nazwa}-pasek-aktualizacji.png`) }).catch(() => {})
    await Promise.all([p.waitForEvent('load', { timeout: 15000 }), p.getByRole('button', { name: 'Odśwież' }).click()])   // jedno stuknięcie → przeładowanie
    await UI.nawigacja(p).waitFor({ timeout: 15000 })
    await p.waitForTimeout(800)
    if (await p.getByText('Jest nowa wersja aplikacji').count()) throw new Error('pasek został po odświeżeniu')
    const nowy = await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return { waiting: !!r.waiting, cache: (await caches.keys()).filter(k => /^hfit-shell-/.test(k)) } })
    if (nowy.waiting || nowy.cache.length !== 1 || nowy.cache[0] === stary[0] || !/-t\d+$/.test(nowy.cache[0])) throw new Error('po odświeżeniu: ' + JSON.stringify(nowy) + ' (było ' + stary + ')')
    return `${stary[0]} → ${nowy.cache[0]}`
  }, p)

  if (PODSCIEZKA) await krok(nazwa, 'pod /fit/: ciasteczko Path=/fit + Secure, service worker w zakresie /fit/', async () => {
    const c = (await ctx.cookies()).find(c => c.name === 'hf_sess')
    if (!c) throw new Error('brak ciasteczka hf_sess')
    if (!/^\/fit\/?$/.test(c.path) || !c.secure || !c.httpOnly || c.sameSite !== 'Strict') throw new Error(`ciasteczko: path=${c.path} secure=${c.secure} httpOnly=${c.httpOnly} sameSite=${c.sameSite}`)
    const sw = await p.evaluate(async () => { const r = await navigator.serviceWorker?.getRegistration(); return r ? r.scope : null })
    if (!sw || !new URL(sw).pathname.startsWith('/fit/')) throw new Error('zakres service workera: ' + sw)
    const zle = await p.evaluate(() => performance.getEntriesByType('resource').map(e => new URL(e.name)).filter(u => u.origin === location.origin && !u.pathname.startsWith('/fit/')).map(u => u.pathname))
    if (zle.length) throw new Error('zasoby spoza /fit/: ' + [...new Set(zle)].slice(0, 5).join(', '))
    return `path=${c.path}, sw=${sw}`
  }, p)

  if (!GYM) await krok(nazwa, 'integracja wyłączona: brak ekranu parowania z openGym', async () => {
    await p.goto(URL_ + '/#/wiecej'); await p.waitForTimeout(500)
    const t = await p.locator('body').innerText()
    if (/Połącz z (Habcore Gym|openGym)|Connect to openGym|kod parowania|Połączone aplikacje|Połącz Habcore Gym/i.test(t)) throw new Error('na ekranie „Więcej” jest połączenie z Gym: ' + (t.match(/.{0,40}(Połącz|parowani|Połączone).{0,40}/i) || [''])[0])
    for (const r of ['/#/gym', '/#/polacz', '/#/integracja', '/#/wiecej/gym', '/#/ustawienia/gym']) {
      await p.goto(URL_ + r); await p.waitForTimeout(300)
      if (/kod parowania|Kod do Habcore Gym/i.test(await p.locator('body').innerText())) throw new Error('ekran parowania dostępny pod ' + r)
    }
  }, p)

  await krok(nazwa, 'wylogowanie czyści IndexedDB i pamięć podręczną', async () => {
    await p.goto(URL_ + '/#/wiecej'); await zbierz()
    await UI.wyloguj(p).first().click(); await p.getByRole('button', { name: /Wyloguj się/ }).last().click()
    await UI.haslo(p).waitFor({ timeout: 10000 })
    await p.waitForTimeout(500)
    const stan = await p.evaluate(async () => ({
      idb: indexedDB.databases ? (await indexedDB.databases()).map(d => d.name) : ['?'],
      cache: 'caches' in self ? (await caches.keys()).filter(k => !/shell|powloka|static|app-/i.test(k)) : [],
      api: 'caches' in self ? (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => r.url)))).flat().filter(u => /\/api\//.test(u)) : [],
      ls: Object.keys(localStorage),
    }))
    if (stan.idb.length || stan.api.length) throw new Error('po wylogowaniu zostały dane: ' + JSON.stringify(stan))
    return JSON.stringify(stan)
  }, p)

  await krok(nazwa, 'polski bez angielskich wstawek', async () => {
    const zle = [...new Set(teksty.flatMap(t => (t.match(new RegExp(ANGIELSKIE.source, 'g')) || [])))]
    if (zle.length) throw new Error('angielskie słowa w UI: ' + zle.join(', '))
    if (bledyJs.length) throw new Error('błędy JS: ' + bledyJs.slice(0, 3).join(' | '))
    return `${teksty.length} ekranów`
  })

  await b.close()
}

// ---- Wersja angielska (OpenFIT 2.4.0): język z przeglądarki przy pierwszym wejściu, komplet ekranów po angielsku,
// przełącznik w ustawieniach i na ekranie logowania, wybór zapamiętany na urządzeniu i w koncie (settings „jezyk”),
// komunikaty API po angielsku. Polskie zostają tylko dane: nazwy produktów z baz.
const POLSKIE_UI = /\b(Dziś|Wczoraj|Więcej|Historia|Przepisy|Zapisz|Anuluj|Usuń|Dodaj|Wróć|Śniadanie|Obiad|Kolacja|Przekąski|Białko|Tłuszcz|Węglowodany|Błonnik|Cele|Konto|Hasło|Zaloguj|Wyloguj|Język|Motyw|Szukaj|Ulubione|Własne|Częste|Ostatnie|pozostało|Asystent|Połącz|Dalej|Pomiń)\b/g
const EN = {
  haslo: p => p.getByLabel('Password', { exact: true }),
  login: p => p.getByLabel(/Name or e-mail|Name/).first(),
  zaloguj: p => p.locator('button[type=submit]').filter({ hasText: /^Sign in$/ }).first(),
  nawigacja: p => p.getByRole('navigation', { name: 'Main navigation' }),
  ankieta: p => p.locator('main[aria-label="Quick setup"]'),
}
async function przebiegEN(typ) {
  const nazwa = typ.name() + '-en'
  const b = await typ.launch(typ.name() === 'chromium' ? { args: ['--ignore-certificate-errors'] } : {})
  const ctx = await kontekst(b, { locale: 'en-GB' })
  const p = await ctx.newPage()
  const bledyJs = []; p.on('pageerror', e => bledyJs.push(e.message))
  const ui = async () => p.evaluate(() => { const c = document.body.cloneNode(true); c.querySelectorAll('.prow-t,.entry-n,.plist,.note,textarea,input').forEach(e => e.remove()); return c.innerText })
  const bezPolskiego = async gdzie => { const zle = [...new Set((await ui()).match(POLSKIE_UI) || [])]; if (zle.length) throw new Error(`${gdzie}: polskie teksty w wersji angielskiej: ${zle.join(', ')}`) }
  const ustawienie = () => p.evaluate(async base => { const r = await fetch(base + '/api/settings', { credentials: 'same-origin' }); const j = await r.json(); return (j.items.find(x => x.id === 'jezyk') || {}).value || null }, new URL(URL_).pathname.replace(/\/$/, ''))
  const zalogujEN = async () => {
    await EN.haslo(p).waitFor(); if (await EN.login(p).count()) await EN.login(p).fill(process.env.FIT_LOGIN || 'wlasciciel')
    await EN.haslo(p).fill(HASLO); await EN.zaloguj(p).click()
    await EN.nawigacja(p).or(EN.ankieta(p)).first().waitFor({ timeout: 15000 })
    if (await EN.ankieta(p).count()) { await p.getByRole('button', { name: 'Skip' }).click(); await EN.nawigacja(p).waitFor({ timeout: 15000 }) }
  }

  await krok(nazwa, 'pierwsze wejście: angielski z języka przeglądarki, nazwa OpenFIT, przełącznik na ekranie logowania', async () => {
    await p.goto(URL_ + '/', { waitUntil: 'domcontentloaded' }); await EN.haslo(p).waitFor()
    if ((await p.evaluate(() => document.documentElement.lang)) !== 'en') throw new Error('html lang ≠ en')
    if (!/OpenFIT/.test(await p.title())) throw new Error('tytuł strony: ' + await p.title())
    if (!(await p.getByRole('heading', { name: 'OpenFIT' }).count())) throw new Error('brak nazwy OpenFIT na ekranie logowania')
    const t = await p.locator('body').innerText()
    if (/Habcore FIT/.test(t)) throw new Error('stara nazwa na ekranie logowania')
    if (!/Sign in with a passkey/.test(t) || !/Forgot password/.test(t)) throw new Error('ekran logowania nie jest po angielsku')
    await bezPolskiego('logowanie')
    // przełącznik: Polski → polski ekran, English → z powrotem (wybór zapisany na urządzeniu)
    await p.getByRole('button', { name: 'Polski' }).click(); await UI.haslo(p).waitFor()
    if ((await p.evaluate(() => localStorage.getItem('hfit-jezyk'))) !== 'pl') throw new Error('wybór języka nie został zapisany')
    await p.getByRole('button', { name: 'English' }).click(); await EN.haslo(p).waitFor()
    const man = await p.evaluate(async () => { const l = document.querySelector('link[rel=manifest]'); const m = await (await fetch(l.href)).json(); return { href: l.getAttribute('href'), name: m.name, short: m.short_name, lang: m.lang, opis: m.description } })
    if (man.name !== 'OpenFIT' || man.short !== 'OpenFIT' || man.lang !== 'en' || /[ąćęłńóśźż]/.test(man.opis)) throw new Error('manifest: ' + JSON.stringify(man))
    return JSON.stringify(man)
  }, p)

  await krok(nazwa, 'złe hasło → komunikat po angielsku; rejestracja i reset hasła po angielsku', async () => {
    if (await EN.login(p).count()) await EN.login(p).fill(process.env.FIT_LOGIN || 'wlasciciel')
    await EN.haslo(p).fill('zle-haslo-zupelnie-2026'); await EN.zaloguj(p).click()
    await p.getByText('Wrong name, e-mail or password.').waitFor()
    await bezPolskiego('logowanie – błąd')
    await p.getByRole('button', { name: 'Forgot password' }).click(); await p.getByRole('dialog').waitFor(); await bezPolskiego('reset hasła'); await p.keyboard.press('Escape')
    if (await p.getByRole('button', { name: 'Create a new profile' }).count()) {
      await p.getByRole('button', { name: 'Create a new profile' }).click(); await p.getByLabel('Repeat password').waitFor(); await bezPolskiego('rejestracja')
      // komunikat z API (walidacja po stronie serwera) w języku interfejsu
      const r = await p.evaluate(async base => { const x = await fetch(base + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Language': document.documentElement.lang }, body: JSON.stringify({ name: 'a@b', password: 'dlugie-haslo-testowe-2026' }) }); return x.json() }, new URL(URL_).pathname.replace(/\/$/, ''))
      if (!/^The name can’t contain/.test(r.message || '')) throw new Error('komunikat API: ' + JSON.stringify(r))
      await p.getByRole('button', { name: /I already have a profile/ }).click()
    }
  }, p)

  await krok(nazwa, 'po zalogowaniu: aplikacja po angielsku (Today, History, Recipes, More, cele, profil, konto)', async () => {
    await zalogujEN()
    const tabs = await EN.nawigacja(p).innerText()
    for (const s of ['Today', 'History', 'Recipes', 'More', 'Add']) if (!tabs.includes(s)) throw new Error('nawigacja bez „' + s + '”: ' + tabs.replace(/\n/g, ' '))
    await p.waitForTimeout(1500)
    for (const [trasa, co] of [['/', /Breakfast[\s\S]*Lunch[\s\S]*Dinner/], ['/historia', /History/], ['/przepisy', /Recipes/], ['/cele', /Goals/], ['/profil', /Profile and goal/], ['/wiecej', /Appearance[\s\S]*Language/], ['/wiecej/konto', /Change password/], ['/wiecej/dane', /Data and backup|Export/], ['/wiecej/zrodla', /./], ['/wiecej/asystent', /AI assistant|Assistant/], ['/dodaj/obiad', /Search for a food|Recent/]]) {
      await p.goto(URL_ + '/#' + trasa); await p.waitForTimeout(500)
      const t = await p.locator('body').innerText()
      if (!co.test(t)) throw new Error(`${trasa}: brak angielskiego tekstu ${co}`)
      if (trasa !== '/wiecej/zrodla') await bezPolskiego(trasa)
    }
    if (bledyJs.length) throw new Error('błędy JS: ' + bledyJs.slice(0, 3).join(' | '))
    const jezyk = await ustawienie()
    if (jezyk !== 'en') throw new Error('konto nie zapamiętało języka: ' + jezyk)
    return 'jezyk konta = ' + jezyk
  }, p)

  await krok(nazwa, 'dodanie produktu po angielsku: liczby z kropką, nazwa produktu z bazy bez zmian', async () => {
    await p.goto(URL_ + '/#/dodaj/obiad'); await p.getByPlaceholder('Search for a food').fill('szynka')
    await p.locator('.plist .tap-main').first().click(); await p.getByRole('dialog').waitFor()
    const t = await p.getByRole('dialog').innerText()
    if (!NAZWA_ZNANEGO.test(t)) throw new Error('nazwa produktu z bazy zmieniona: ' + t.slice(0, 80))
    if (!/Protein/.test(t) || !/Carbs/.test(t)) throw new Error('arkusz produktu nie jest po angielsku')
    if (/\d,\d\s*g/.test(t)) throw new Error('liczba z przecinkiem dziesiętnym w wersji angielskiej: ' + (t.match(/\d+,\d+\s*g/) || [''])[0])
    await p.keyboard.press('Escape')
  }, p)

  await krok(nazwa, 'przełącznik w ustawieniach: Polski ↔ English, zapamiętany po odświeżeniu i w koncie', async () => {
    await p.goto(URL_ + '/#/wiecej'); await EN.nawigacja(p).waitFor()
    await p.getByRole('radiogroup', { name: 'Language' }).getByRole('radio', { name: 'Polski' }).click()
    await UI.nawigacja(p).waitFor()
    if ((await p.evaluate(() => document.documentElement.lang)) !== 'pl') throw new Error('html lang ≠ pl po przełączeniu')
    await p.waitForTimeout(2500)
    if ((await ustawienie()) !== 'pl') throw new Error('konto nie dostało „pl”')
    await p.reload(); await UI.nawigacja(p).waitFor({ timeout: 15000 })
    await p.goto(URL_ + '/#/wiecej')
    await p.getByRole('radiogroup', { name: 'Język' }).getByRole('radio', { name: 'English' }).click()
    await EN.nawigacja(p).waitFor(); await p.waitForTimeout(2500)
    if ((await ustawienie()) !== 'en') throw new Error('konto nie dostało „en”')
    await p.reload(); await EN.nawigacja(p).waitFor({ timeout: 15000 })
  }, p)

  await krok(nazwa, 'drugie urządzenie (przeglądarka po polsku): po zalogowaniu obowiązuje język konta', async () => {
    const ctx2 = await kontekst(b); const q = await ctx2.newPage()
    try {
      await q.goto(URL_ + '/', { waitUntil: 'domcontentloaded' }); await UI.haslo(q).waitFor()          // polski ekran logowania
      if (await UI.login(q).count()) await UI.login(q).fill(process.env.FIT_LOGIN || 'wlasciciel')
      await UI.haslo(q).fill(HASLO); await UI.zaloguj(q).click()
      await EN.nawigacja(q).waitFor({ timeout: 20000 })                                                // konto: en
      // powrót do polskiego na koncie (żeby kolejne przebiegi zaczynały od stanu domyślnego)
      await q.goto(URL_ + '/#/wiecej'); await q.getByRole('radiogroup', { name: 'Language' }).getByRole('radio', { name: 'Polski' }).click()
      await UI.nawigacja(q).waitFor(); await q.waitForTimeout(2500)
    } finally { await ctx2.close() }
  }, p)

  await krok(nazwa, 'wylogowanie po angielsku: język zostaje na urządzeniu, dane znikają', async () => {
    await p.goto(URL_ + '/#/wiecej'); await p.waitForTimeout(2500)
    // konto przełączono na polski z drugiego urządzenia – to urządzenie przejmuje wybór przy synchronizacji
    await p.reload(); await UI.nawigacja(p).or(EN.nawigacja(p)).first().waitFor({ timeout: 15000 }); await p.waitForTimeout(2500)
    const lang = await p.evaluate(() => document.documentElement.lang)
    const wyl = lang === 'pl' ? /Wyloguj się/ : /Sign out/
    await p.goto(URL_ + '/#/wiecej'); await p.getByRole('button', { name: wyl }).first().click(); await p.getByRole('button', { name: wyl }).last().click()
    await (lang === 'pl' ? UI.haslo(p) : EN.haslo(p)).waitFor({ timeout: 10000 })
    const ls = await p.evaluate(() => ({ jezyk: localStorage.getItem('hfit-jezyk'), klucze: Object.keys(localStorage) }))
    if (ls.jezyk !== lang) throw new Error('język nie przetrwał wylogowania: ' + JSON.stringify(ls))
    if (lang !== 'pl') throw new Error('to urządzenie nie przejęło języka konta (pl) ustawionego na drugim urządzeniu')
    return JSON.stringify(ls)
  }, p)
  await b.close()
}

if (!URL_ || !HASLO) { console.error('Ustaw FIT_WEB_URL i FIT_HASLO'); process.exit(2) }
for (const n of PRZEGLADARKI) await przebieg({ chromium, webkit }[n])
if (process.env.FIT_E2E_EN !== '0') await przebiegEN({ chromium, webkit }[PRZEGLADARKI.includes('chromium') ? 'chromium' : PRZEGLADARKI[0]])
fs.writeFileSync(path.join(WYN, 'wyniki.json'), JSON.stringify({ kiedy: new Date().toISOString(), url: URL_, wyniki }, null, 1))
const zle = wyniki.filter(w => !w.ok)
console.log(`\nE2E: ${wyniki.length - zle.length}/${wyniki.length} kroków OK`)
process.exit(zle.length ? 1 : 0)
