// Zrzuty ekranów w obu językach (pl, en) na atrapie API – telefon 390×844, ciemny motyw. Tylko selektory CSS i trasy,
// żeby ten sam przebieg działał w każdym języku; przy okazji sprawdza, że strona nie przewija się w poziomie
// (dłuższe angielskie teksty) i że w wersji angielskiej nie zostały polskie teksty interfejsu.
//   BASE_PATH=. npm run build:mock && (cd dist-mock && python3 -m http.server 4175 --bind 127.0.0.1) &
//   node scripts/zrzuty-jezyki.mjs http://127.0.0.1:4175 ./zrzuty [playwright]
import fs from 'node:fs'
const [base, out, pwPath = 'playwright'] = process.argv.slice(2)
const { chromium } = await import(pwPath)
const browser = await chromium.launch()
const problems = []
// polskie słowa interfejsu, które nie mogą się pokazać po angielsku (nazwy produktów z bazy zostają po polsku)
const POLSKIE = /\b(Dziś|Wczoraj|Więcej|Historia|Przepisy|Zapisz|Anuluj|Usuń|Dodaj|Wróć|Śniadanie|Obiad|Kolacja|Przekąski|Białko|Tłuszcz|Węglowodany|Błonnik|Cele|Konto|Hasło|Zaloguj|Wyloguj|Ustawienia|Język|Motyw|Szukaj|Ulubione|Własne|Częste|Ostatnie|pozostało|Waga|Woda|Notatka|Asystent|Połącz|Źródła|Dalej|Pomiń)\b/g
for (const lang of ['pl', 'en']) {
  fs.mkdirSync(out, { recursive: true })
  const opts = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: 'dark', hasTouch: true, isMobile: true, locale: lang === 'pl' ? 'pl-PL' : 'en-GB', timezoneId: 'Europe/Warsaw' }
  const ctx = await browser.newContext(opts)
  const p = await ctx.newPage()
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|getUserMedia/.test(m.text())) problems.push(`${lang}: ${m.text()}`) })
  p.on('pageerror', e => problems.push(`${lang}: ${e.message}`))
  const shot = async (page, n, { full = false, check = true } = {}) => {
    await page.waitForTimeout(450)
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) problems.push(`${lang}: ${n} – strona przewija się w poziomie`)
    if (check && lang === 'en') {
      // tylko elementy interfejsu: nazwy produktów, notatki i teksty z atrapy (dane) pomijamy
      const text = await page.evaluate(() => { const c = document.body.cloneNode(true); c.querySelectorAll('.prow-t,.entry-n,.lrow-t.data,.note,.plist .prow-m,[data-db],textarea,input').forEach(e => e.remove()); return c.innerText })
      const zle = [...new Set(text.match(POLSKIE) || [])]
      if (zle.length) problems.push(`en: ${n} – polskie teksty: ${zle.join(', ')}`)
    }
    await page.screenshot({ path: `${out}/${lang}-${n}.png`, fullPage: full })
  }
  const go = async hash => { await p.evaluate(h => { location.hash = h }, hash); await p.waitForTimeout(400) }
  const close = async () => { await p.keyboard.press('Escape'); await p.waitForTimeout(250) }

  await p.goto(base + '/?funkcje=gym,mcp'); await p.waitForSelector('.login form')
  const htmlLang = await p.evaluate(() => document.documentElement.lang)
  if (htmlLang !== lang) problems.push(`${lang}: język z przeglądarki nie został wybrany (html lang=${htmlLang})`)
  await shot(p, '01-logowanie')
  await p.fill('#nm', 'alex'); await p.fill('#pw', 'zle'); await p.click('button[type=submit]'); await p.waitForSelector('.notice'); await shot(p, '01b-logowanie-zle-haslo')
  await p.fill('#pw', 'cztery losowe slowa razem'); await p.click('button[type=submit]')
  await p.waitForSelector('.meals'); await p.waitForTimeout(800)
  await shot(p, '02-dzis'); await shot(p, '02b-dzis-cala-strona', { full: true })
  await p.click('.entry'); await p.waitForSelector('.psheet'); await shot(p, '03-edycja-wpisu'); await close()
  await go('/dodaj/obiad'); await p.waitForSelector('.plist'); await shot(p, '04-dodaj')
  await p.fill('.searchf input', 'kur'); await p.waitForSelector('.plist'); await p.waitForTimeout(700); await shot(p, '05-szukaj')
  await p.click('.plist .tap-main'); await p.waitForSelector('.psheet'); await shot(p, '06-produkt'); await close()
  await p.fill('.searchf input', 'xyzq'); await p.waitForSelector('.empty'); await shot(p, '05b-brak-wynikow')
  await go('/asystent/obiad'); await p.waitForSelector('.composer'); await shot(p, '08-asystent')
  await go('/przepisy'); await p.waitForSelector('.recipes'); await shot(p, '11-przepisy')
  await go('/produkt/nowy'); await p.waitForSelector('.custom-edit'); await shot(p, '13-wlasny-produkt', { full: true })
  await go('/historia'); await p.waitForSelector('.history'); await shot(p, '14-historia', { full: true })
  await go('/cele'); await p.waitForSelector('.goals'); await shot(p, '15-cele', { full: true })
  await go('/profil'); await p.waitForSelector('.profile .prop'); await p.click('.profile .disclose'); await shot(p, '16-profil-skad-te-liczby', { full: true })
  await go('/wiecej'); await p.waitForSelector('.more'); await shot(p, '17-wiecej', { full: true })
  await go('/wiecej/gym'); await p.waitForSelector('.connect'); await shot(p, '18-polacz-z-gym', { full: true })
  await go('/wiecej/zdrowie'); await p.waitForSelector('.health'); await shot(p, '19-apple-zdrowie', { full: true })
  await go('/wiecej/asystent'); await p.waitForSelector('.facts'); await shot(p, '20-asystent-ustawienia', { full: true })
  await go('/wiecej/konto'); await p.waitForSelector('.pwform'); await shot(p, '20b-konto', { full: true })
  await go('/wiecej/admin'); await p.waitForSelector('.admin .sect-b'); await shot(p, '26-administrator', { full: true })
  await go('/wiecej/lacznik'); await p.waitForSelector('.connector .urlbox'); await shot(p, '27-lacznik', { full: true })
  await go('/zgoda/claude'); await p.waitForSelector('.consent-card'); await shot(p, '28-zgoda', { full: true })
  await go('/wiecej/zrodla'); await p.waitForSelector('.source'); await shot(p, '21-zrodla', { check: false })
  await go('/wiecej/dane'); await p.waitForSelector('.sect'); await shot(p, '22-dane')
  await p.evaluate(() => window.__hfit.setState({ updateReady: true })); await go('/'); await p.waitForSelector('.conn-bar.upd'); await shot(p, '31-nowa-wersja')
  await ctx.close()

  // ankieta na start (świeże konto)
  const ctx3 = await browser.newContext(opts)
  const a = await ctx3.newPage()
  a.on('pageerror', e => problems.push(`${lang}: ${e.message}`))
  await a.goto(base + '/?mock=nowe'); await a.waitForSelector('.login form'); await a.fill('#nm', 'ola'); await a.fill('#pw', 'x'); await a.click('button[type=submit]')
  await a.waitForSelector('.ank'); await shot(a, '30-ankieta-1')
  const next = () => a.click('.ank-foot .btn.primary')
  await next(); await shot(a, '30b-ankieta-brak-danych')
  await a.click('.ank [role=radio] >> nth=0'); await a.fill('.ank input[inputmode] >> nth=0', '1991'); await next()
  await a.fill('.ank input[inputmode] >> nth=0', '165'); await a.fill('.ank input[inputmode] >> nth=1', '68'); await shot(a, '30c-ankieta-2'); await next()
  await a.waitForTimeout(300); await shot(a, '30d-ankieta-3'); await a.click('.ank [role=radio] >> nth=0'); await next()
  await a.waitForTimeout(300); await a.click('.ank [role=radio] >> nth=0'); await shot(a, '30e-ankieta-4'); await next()
  await a.waitForSelector('.prop'); await shot(a, '30f-ankieta-propozycja', { full: true })
  await a.click('.ank .disclose'); await shot(a, '30g-ankieta-skad-te-liczby', { full: true })
  await ctx3.close()
}
await browser.close()
if (problems.length) { console.log('PROBLEMY:\n' + [...new Set(problems)].join('\n')); process.exit(1) }
console.log('zrzuty pl + en gotowe, bez problemów')
