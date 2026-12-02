// Zrzuty ekranów wszystkich widoków na atrapie API (agent C).
//   npm run build:mock && node scripts/zrzuty.mjs <adres> <katalog-wyjściowy> [playwright]
// Trzy przebiegi: telefon 390×844 ciemny, telefon jasny, komputer 1440×900.
const [base, out, pwPath = 'playwright'] = process.argv.slice(2)
const { chromium } = await import(pwPath)
const browser = await chromium.launch()
const RUNS = [
  { id: 'telefon-ciemny', opts: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark', hasTouch: true, isMobile: true } },
  { id: 'telefon-jasny', opts: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'light', hasTouch: true, isMobile: true } },
  { id: 'komputer-ciemny', opts: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' } },
  { id: 'komputer-jasny', opts: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, colorScheme: 'light' }, only: ['02', '04', '05', '10', '14', '15', '16', '17', '27', '28', '30', '31'] }
]
const problems = []
for (const run of RUNS) {
  const ctx = await browser.newContext({ ...run.opts, locale: 'pl-PL', timezoneId: 'Europe/Warsaw' })
  const p = await ctx.newPage()
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|getUserMedia/.test(m.text())) problems.push(`${run.id}: ${m.text()}`) })
  p.on('pageerror', e => problems.push(`${run.id}: ${e.message}`))
  const shot = async (n, { full = false } = {}) => {
    if (run.only && !run.only.includes(n.slice(0, 2))) return
    await p.waitForTimeout(450)
    const wide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
    if (wide) problems.push(`${run.id}: ${n} – strona przewija się w poziomie`)
    await p.screenshot({ path: `${out}/${run.id}-${n}.png`, fullPage: full })
  }
  const go = async hash => { await p.evaluate(h => { location.hash = h }, hash); await p.waitForTimeout(350) }
  const close = async () => { await p.keyboard.press('Escape'); await p.waitForTimeout(250) }

  await p.goto(base + '/?funkcje=gym,mcp'); await p.waitForSelector('.login form')
  await shot('01-logowanie')
  await p.fill('#nm', 'alex'); await p.fill('#pw', 'zle'); await p.click('button[type=submit]'); await p.waitForSelector('.notice')
  await shot('01b-logowanie-zle-haslo')
  await p.click('text=Nie pamiętam hasła'); await p.waitForSelector('.sheet form'); await shot('01c-nie-pamietam-hasla')
  await p.click('.sheet .btn.primary'); await p.waitForSelector('.sheet .notice'); await shot('01d-kod-wyslany')
  await p.click('.sheet .btn.primary'); await p.waitForSelector('.field.code'); await shot('01e-kod-i-nowe-haslo')
  await p.click('text=Wstecz'); await p.click('text=Konto nie ma e-maila?'); await p.waitForSelector('.ways'); await shot('01f-inne-sposoby'); await close()
  await p.click('text=Utwórz nowy profil'); await p.waitForSelector('#pw2'); await shot('01g-rejestracja', { full: true })
  await p.fill('#nm', 'alex'); await p.fill('#pw', 'krotkie'); await p.click('button[type=submit]'); await p.waitForSelector('.notice'); await shot('01h-rejestracja-blad', { full: true })
  await p.click('text=Zarejestruj się kluczem dostępu'); await shot('01i-rejestracja-kluczem'); await p.click('text=Zarejestruj się hasłem')
  await p.fill('#pw', 'cztery losowe slowa razem'); await p.fill('#pw2', 'cztery losowe slowa razem'); await p.click('button[type=submit]')
  await p.waitForSelector('.meals'); await p.waitForTimeout(700)
  await shot('02-dzis'); await shot('02b-dzis-cala-strona', { full: true })
  await p.click('.day-hdr button[aria-label^="Więcej"]'); await shot('03-dzis-menu-dnia'); await close()
  await p.click('.meal .iconbtn'); await p.waitForSelector('.sheet'); await p.click('.sheet .lrow'); await p.waitForSelector('.sheet .chips'); await shot('03b-kopiuj-posilek'); await close()
  await p.click('.entry'); await p.waitForSelector('.psheet'); await shot('03c-edycja-wpisu'); await close()
  await p.click('.stat.tap'); await p.waitForSelector('.sheet'); await shot('03d-spalone-i-waga'); await close()
  await p.click('.nudge .notice-a'); await p.waitForSelector('.sheet .prop'); await shot('03e-zmiana-wagi-propozycja'); await close()
  await p.click('.water-m'); await p.waitForSelector('.sheet'); await shot('03f-woda'); await close()
  await p.click('.day-hdr button[aria-label^="Więcej"]'); await p.click('.sheet .lrow:has-text("notatkę")'); await p.waitForSelector('.note-in'); await p.fill('.note-in', 'Dzień po treningu nóg – większy obiad.'); await shot('03g-notatka'); await p.click('.sheet .btn.primary')
  await p.click('.summary .disclose'); await shot('02c-dzis-cukry-nasycone-sol', { full: true })

  await go('/dodaj/obiad'); await p.waitForSelector('.plist'); await shot('04-dodaj-ostatnie')
  await p.click('.qadd-b'); await shot('04b-dodaj-szybkie-plus')
  await p.click('.add-seg button:has-text("Częste")'); await shot('04e-dodaj-czeste')
  await p.click('.add-seg button:has-text("Ulubione")'); await shot('04c-dodaj-ulubione'); await p.click('.add-seg button:has-text("Własne")'); await shot('04d-dodaj-wlasne')
  await p.click('.qtile:has-text("Szybkie kcal")'); await p.waitForSelector('.sheet'); await p.fill('.sheet input[aria-label="Białko"]', '30'); await p.fill('.sheet input[aria-label="Węglowodany"]', '60'); await shot('04f-szybkie-kcal'); await close()
  await p.fill('.searchf input', 'kur'); await p.waitForSelector('.plist'); await p.waitForTimeout(600); await shot('05-dodaj-szukaj')
  if (await p.locator('.add [aria-live] .chip:has-text("Najwięcej białka")').count()) { await p.click('.add [aria-live] .chip:has-text("Najwięcej białka")'); await shot('05c-szukaj-sortowanie') }
  await p.click('.plist .qadd-b'); await p.fill('.searchf input', 'kurczka'); await p.waitForSelector('.hint.fix'); await shot('05d-szukaj-literowka')
  await p.fill('.searchf input', ''); await p.waitForSelector('.recent-q'); await shot('05e-ostatnio-szukane')
  await p.fill('.searchf input', 'kur'); await p.waitForSelector('.plist')
  await p.click('.plist .tap-main'); await p.waitForSelector('.psheet'); await shot('06-produkt')
  await p.click('.disclose'); await shot('06b-produkt-wszystkie-wartosci'); await close()
  await p.fill('.searchf input', 'xyzq'); await p.waitForSelector('.empty'); await shot('05b-szukaj-brak-wynikow')
  await p.fill('.searchf input', ''); await p.click('.scan-btn'); await p.waitForSelector('.scan'); await p.waitForTimeout(500); await shot('07-skaner')
  await p.fill('#ean-in', '5901234123457'); await p.click('.scan-row button'); await p.waitForSelector('.center h3:has-text("Nie znamy")'); await shot('07b-skaner-nieznany-kod'); await close()

  await go('/asystent/obiad'); await p.waitForSelector('.composer'); await shot('08-asystent')
  await p.fill('.composer textarea', '150 g kurczaka, 200 g ryżu, brokuł, snickers i dwie kostki czegoś dziwnego'); await p.click('.composer button[type=submit]')
  await p.waitForSelector('.thinking'); await shot('09-asystent-mysli')
  await p.waitForSelector('.proposal'); await shot('10-asystent-propozycja', { full: true })
  await go('/przepisy'); await p.waitForSelector('.recipes'); await shot('11-przepisy')
  await p.click('.recipes .tap-main'); await p.waitForSelector('.recipe-edit'); await shot('12-przepis', { full: true })
  await go('/przepisy/wlasne'); await shot('11b-wlasne-produkty')
  await go('/produkt/nowy'); await p.waitForSelector('.custom-edit'); await shot('13-wlasny-produkt', { full: true })
  await go('/historia'); await p.waitForSelector('.history'); await shot('14-historia', { full: true })
  await go('/cele'); await p.waitForSelector('.goals'); await shot('15-cele', { full: true })
  await go('/profil'); await p.waitForSelector('.profile .prop'); await shot('16-profil-i-cel', { full: true })
  await p.click('.profile .disclose'); await shot('16b-profil-skad-te-liczby', { full: true })
  await go('/wiecej'); await p.waitForSelector('.more'); await shot('17-wiecej', { full: true })
  await go('/wiecej/gym'); await p.waitForSelector('.connect'); await shot('18-polacz-z-gym')
  await p.click('.connect .btn.primary'); await p.waitForSelector('.pair-code'); await shot('18b-kod-parowania', { full: true })
  await go('/wiecej/zdrowie'); await p.waitForSelector('.health'); await shot('19-apple-zdrowie', { full: true })
  await go('/wiecej/asystent'); await p.waitForSelector('.facts'); await shot('20-asystent-ustawienia', { full: true })
  await go('/wiecej/konto'); await p.waitForSelector('.pwform'); await shot('20b-konto', { full: true })
  await p.click('text=Usuń konto'); await p.waitForSelector('.sheet'); await shot('20c-usun-konto'); await p.click('.sheet .btn.danger'); await p.waitForSelector('.sheet form'); await shot('20d-usun-konto-potwierdz'); await close()
  await go('/wiecej/admin'); await p.waitForSelector('.admin .sect-b'); await shot('26-administrator', { full: true })
  await p.click('.admin .iconbtn.quiet'); await p.waitForSelector('.sheet'); await shot('26b-administrator-konto'); await p.click('.sheet .lrow'); await p.waitForSelector('.center'); await p.click('.center .btn.primary'); await p.waitForSelector('.onecode'); await shot('26c-kod-resetu'); await close()
  await go('/wiecej/lacznik'); await p.waitForSelector('.connector .urlbox'); await shot('27-polacz-z-claude-chatgpt', { full: true })
  await p.click('.connector .page-seg button:nth-child(3)'); await shot('27b-kroki-chatgpt', { full: true })
  await p.click('.connector .btn.danger'); await p.waitForSelector('.center'); await shot('27c-odlacz'); await close()
  await go('/zgoda/claude'); await p.waitForSelector('.consent-card'); await shot('28-zgoda-claude', { full: true })
  await go('/zgoda/obca'); await p.waitForSelector('.consent .notice'); await shot('28b-zgoda-nieznana-aplikacja', { full: true })
  await go('/zgoda/wygasla'); await p.waitForSelector('text=Ta prośba wygasła'); await shot('28c-zgoda-wygasla')
  await go('/wiecej/zrodla'); await p.waitForSelector('.source'); await shot('21-zrodla-danych')
  await go('/wiecej/dane'); await p.waitForSelector('.sect'); await shot('22-dane-i-kopia')

  await p.evaluate(() => window.__hfit.setState({ updateReady: true })); await go('/'); await p.waitForSelector('.conn-bar.upd'); await shot('31-pasek-nowa-wersja')
  await p.evaluate(() => window.__hfit.setState({ updateReady: false }))
  // stany: ponad cel, brak sieci, puste konto, ładowanie
  await go('/'); await p.waitForSelector('.meals')
  await p.evaluate(() => { const s = window.__hfit.getState(); const pizza = s.diary.find(e => /Pizza/.test(e.name)); for (let i = 0; i < 2; i++) s.copyEntries(s.diary.filter(e => !e.deleted && e.date !== s.date && e.date === pizza.date), s.date) })
  await shot('23-dzis-ponad-cel')
  await p.goto(base + '/?mock=offline#/'); await p.waitForSelector('.conn-bar'); await shot('24-brak-sieci')
  await go('/dodaj/kolacja'); await p.fill('.searchf input', 'ser'); await p.waitForSelector('.notice'); await shot('24b-szukaj-bez-sieci')
  await ctx.close()

  const ctx2 = await browser.newContext({ ...run.opts, locale: 'pl-PL', timezoneId: 'Europe/Warsaw' })
  const q = await ctx2.newPage()
  q.on('pageerror', e => problems.push(`${run.id}: ${e.message}`))
  if (!run.only) {
    await q.goto(base + '/?mock=pusty,jednokonto'); await q.waitForSelector('.login form'); await q.screenshot({ path: `${out}/${run.id}-01j-logowanie-jedno-konto.png` }); await q.fill('#pw', 'x'); await q.click('button[type=submit]'); await q.waitForSelector('.meals'); await q.waitForTimeout(800)
    await q.screenshot({ path: `${out}/${run.id}-25-dzis-pusty.png` })
    for (const [h, n] of [['/dodaj/sniadanie', '25b-dodaj-pusty'], ['/przepisy', '25c-przepisy-puste'], ['/historia', '25d-historia-pusta']]) {
      await q.evaluate(x => { location.hash = x }, h); await q.waitForTimeout(600); await q.screenshot({ path: `${out}/${run.id}-${n}.png` })
    }
  }
  await ctx2.close()

  // ankieta na start (świeże konto): kroki, błąd walidacji, propozycja, „skąd te liczby”
  const ctx3 = await browser.newContext({ ...run.opts, locale: 'pl-PL', timezoneId: 'Europe/Warsaw' })
  const a = await ctx3.newPage()
  a.on('pageerror', e => problems.push(`${run.id}: ${e.message}`))
  const ashot = async (n, full = false) => { if (run.only && !run.only.includes(n.slice(0, 2))) return; await a.waitForTimeout(400); if (await a.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) problems.push(`${run.id}: ${n} – strona przewija się w poziomie`); await a.screenshot({ path: `${out}/${run.id}-${n}.png`, fullPage: full }) }
  await a.goto(base + '/?mock=nowe'); await a.waitForSelector('.login form'); await a.fill('#nm', 'ola'); await a.fill('#pw', 'x'); await a.click('button[type=submit]')
  await a.waitForSelector('.ank'); await ashot('30-ankieta-1-o-tobie')
  await a.click('text=Dalej'); await ashot('30b-ankieta-1-brak-danych')
  await a.click('role=radio[name="Kobieta"]'); await a.fill('input[aria-label="Rok urodzenia"]', '1991'); await a.click('text=Dalej')
  await a.fill('input[aria-label="Wzrost w centymetrach"]', '165'); await a.fill('input[aria-label="Waga w kilogramach"]', '68'); await ashot('30c-ankieta-2-wzrost-waga'); await a.click('text=Dalej')
  await a.click('role=radio[name="3–4 w tygodniu"]'); await ashot('30d-ankieta-3-aktywnosc'); await a.click('text=Dalej')
  await a.click('role=radio[name="Schudnąć"]'); await ashot('30e-ankieta-4-cel'); await a.click('text=Dalej')
  await a.waitForSelector('.prop'); await ashot('30f-ankieta-5-propozycja', true)
  await a.click('text=Skąd te liczby'); await ashot('30g-ankieta-5-skad-te-liczby', true)
  await a.click('.ank-foot .btn.primary'); await a.waitForSelector('.meals'); await ashot('30h-dzis-po-ankiecie', true)
  await a.evaluate(() => { location.hash = '/cele' }); await a.waitForSelector('.goals'); await ashot('30i-cele-z-profilu', true)
  await ctx3.close()
}
await browser.close()
if (problems.length) { console.log('PROBLEMY:\n' + [...new Set(problems)].join('\n')); process.exit(1) }
console.log('zrzuty gotowe, bez błędów w konsoli')
