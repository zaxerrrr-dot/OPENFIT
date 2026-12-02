// Część skanera E2E uruchamiana w kontenerze Playwright (start: tests/e2e/skaner.mjs). Dla każdej przeglądarki:
// nagrania kodów → czas od „Skanuj kod kreskowy” do odczytu (ekran Dodaj pokazuje kod), aparat zatrzymany po
// odczycie, podpowiedź „Zrób zdjęcie kodu” przy pustym kadrze, zdjęcia kodów (PNG) przez <input type=file>.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const pw = require(process.env.FIT_PLAYWRIGHT_MODUL || 'playwright')
const URL_ = process.env.FIT_WEB_URL, KURL = process.env.FIT_K_URL, KDIR = process.env.FIT_K, WYN = process.env.FIT_WYNIKI || '/tmp'
const P = JSON.parse(fs.readFileSync(path.join(KDIR, 'przypadki.json'), 'utf8'))
const PRZ = (process.env.FIT_PRZEGLADARKI || 'chromium,webkit').split(',')
const LIMIT = 15000

// W każdej przeglądarce: zapamiętanie strumieni (sprawdzamy, czy aparat zgasł). W WebKit dodatkowo podstawiona
// kamera: klatki (szarość, W×H) z /__k/<id>.bin rysowane na <canvas> 15 kl./s → canvas.captureStream().
function wstrzyknij({ kurl, id, W, H, fake }) {
  localStorage.setItem('hfit-mock-sesja', '1')
  window.__strumienie = []
  // podmiana na prototypie: WebKit potrafi oddać później inny obiekt navigator.mediaDevices niż przy starcie skryptu
  let md = typeof MediaDevices === 'function' ? MediaDevices.prototype : navigator.mediaDevices
  if (!md) { md = {}; Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true }) }
  const origFn = md.getUserMedia
  window.__wywolania = 0
  md.getUserMedia = async function (constraints) {
    const orig = c => origFn.call(this, c)
    window.__wywolania++
    let s
    if (fake) try {
      const buf = new Uint8Array(await (await fetch(`${kurl}/${id}.bin`)).arrayBuffer())
      const n = buf.length / (W * H), c = document.createElement('canvas'); c.width = W; c.height = H
      const ctx = c.getContext('2d'), imgs = []
      for (let k = 0; k < n; k++) {
        const im = ctx.createImageData(W, H)
        for (let i = 0, j = k * W * H; i < W * H; i++, j++) { const v = buf[j]; im.data[i * 4] = v; im.data[i * 4 + 1] = v; im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255 }
        imgs.push(im)
      }
      let k = 0; const draw = () => ctx.putImageData(imgs[k++ % n], 0, 0); draw(); setInterval(draw, 66)
      s = c.captureStream(15)
    } catch (e) { window.__bladKamery = String(e && (e.name + ' ' + e.message)); console.error('fałszywa kamera: ' + window.__bladKamery); throw e }
    else s = await orig(constraints)
    window.__strumienie.push(s)
    window.__kameraStart = window.__kameraStart || performance.now()
    return s
  }
}
const kamerySwiecace = p => p.evaluate(() => (window.__strumienie || []).flatMap(s => s.getTracks()).filter(t => t.readyState !== 'ended').length)

async function otworzSkaner(b, typ, id) {
  const fake = typ === 'webkit'
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, ...(typ === 'chromium' ? { isMobile: true, permissions: ['camera'] } : {}), locale: 'pl-PL', serviceWorkers: 'allow' })
  await ctx.addInitScript(wstrzyknij, { kurl: KURL, id, W: P.W, H: P.H, fake })
  const p = await ctx.newPage()
  const bledy = []; p.on('pageerror', e => bledy.push(e.message)); p.on('console', m => { if (process.env.FIT_SKANER_DEBUG) console.log('  [konsola ' + m.type() + '] ' + m.text().slice(0, 300)); if (m.type() === 'error') bledy.push(m.text()) })
  await p.goto(URL_ + '/#/')
  await p.getByRole('button', { name: 'Dodaj produkt' }).first().click()
  const t0 = Date.now()
  await p.getByRole('button', { name: 'Skanuj kod kreskowy' }).click()
  await p.locator('.cam-wrap video').waitFor({ timeout: 5000 })
  return { ctx, p, t0, bledy }
}
const odczytano = (p, kod, timeout = LIMIT) => p.getByText(kod).first().waitFor({ timeout })

const wyniki = []
for (const typ of PRZ) {
  const launch = id => pw[typ].launch(typ === 'chromium'
    ? { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${path.join(KDIR, id + '.y4m')}`] }
    : {})
  let wk = typ === 'webkit' ? await launch() : null

  // 1) nagrania kodów – kamera na żywo
  for (const c of P.wideo) {
    const b = wk || await launch(c.id)
    const w = { przegl: typ, sciezka: 'wideo', id: c.id, ok: false, ms: null }
    let s
    try {
      s = await otworzSkaner(b, typ, c.id)
      await odczytano(s.p, c.expect)
      w.ms = Date.now() - s.t0
      w.odKamery = Math.round(await s.p.evaluate(() => performance.now() - window.__kameraStart))
      await s.p.waitForTimeout(200)
      w.kamera = await kamerySwiecace(s.p)
      w.ok = w.kamera === 0
      if (w.kamera) w.blad = 'aparat nie zatrzymany po odczycie'
    } catch (e) { w.blad = String(e.message || e).split('\n')[0].slice(0, 200); if (s) { await s.p.screenshot({ path: path.join(WYN, `skaner-${typ}-${c.id}.png`) }).catch(() => {}); w.diag = await s.p.evaluate(() => ({ md: !!navigator.mediaDevices, gum: String(navigator.mediaDevices?.getUserMedia).slice(0, 60), wyw: window.__wywolania, blad: window.__bladKamery, sw: !!navigator.serviceWorker?.controller })).catch(e => String(e)); console.log('  diag', JSON.stringify(w.diag)) } }
    if (s?.bledy.length) w.bledyJs = s.bledy.slice(0, 3)
    await s?.ctx.close().catch(() => {}); if (!wk) await b.close()
    wyniki.push(w); console.log(`${w.ok ? 'OK  ' : 'BŁĄD'} [${typ}] wideo ${c.id} – ${w.ok ? `${w.ms} ms od stuknięcia, ${w.odKamery} ms od startu kamery` : w.blad}${w.bledyJs ? ' · JS: ' + w.bledyJs.join(' | ') : ''}`)
  }

  // 2) pusty kadr → po kilku s podpowiedź „Zrób zdjęcie kodu” → zdjęcia kodów; zamknięcie arkusza gasi aparat
  for (const z of P.zdjecia) {
    const b = wk || await launch('pusty')
    const w = { przegl: typ, sciezka: 'zdjecie', id: z.id, ok: false, ms: null }
    let s
    try {
      s = await otworzSkaner(b, typ, 'pusty')
      await s.p.getByText('Kod się nie czyta?').waitFor({ timeout: 9000 })
      w.podpowiedzMs = Date.now() - s.t0
      if (!(await s.p.getByRole('button', { name: 'Zrób zdjęcie kodu' }).count())) throw new Error('brak przycisku „Zrób zdjęcie kodu”')
      const t1 = Date.now()
      await s.p.locator('input[type=file][accept^="image"]').setInputFiles(path.join(KDIR, z.id + '.png'))
      await odczytano(s.p, z.expect)
      w.ms = Date.now() - t1
      w.ok = true
    } catch (e) { w.blad = String(e.message || e).split('\n')[0].slice(0, 200); if (s) await s.p.screenshot({ path: path.join(WYN, `skaner-${typ}-${z.id}.png`) }).catch(() => {}) }
    await s?.ctx.close().catch(() => {}); if (!wk) await b.close()
    wyniki.push(w); console.log(`${w.ok ? 'OK  ' : 'BŁĄD'} [${typ}] zdjęcie ${z.id} – ${w.ok ? `odczyt ${w.ms} ms, podpowiedź po ${w.podpowiedzMs} ms` : w.blad}`)
  }
  {
    const b = wk || await launch('pusty')
    const w = { przegl: typ, sciezka: 'zamkniecie', id: 'aparat-gasnie', ok: false }
    let s
    try {
      s = await otworzSkaner(b, typ, 'pusty')
      await s.p.waitForTimeout(1500)
      if (!(await kamerySwiecace(s.p))) throw new Error('aparat nie wystartował')
      await s.p.keyboard.press('Escape')
      await s.p.locator('.cam-wrap video').waitFor({ state: 'detached', timeout: 5000 })
      await s.p.waitForTimeout(200)
      w.kamera = await kamerySwiecace(s.p); w.ok = w.kamera === 0
      if (w.kamera) w.blad = 'aparat świeci po zamknięciu skanera'
    } catch (e) { w.blad = String(e.message || e).split('\n')[0].slice(0, 200) }
    await s?.ctx.close().catch(() => {}); if (!wk) await b.close()
    wyniki.push(w); console.log(`${w.ok ? 'OK  ' : 'BŁĄD'} [${typ}] zamknięcie skanera gasi aparat${w.ok ? '' : ' – ' + w.blad}`)
  }
  if (wk) await wk.close()
}

console.log('\n════ SKANER – podsumowanie ════')
for (const typ of PRZ) {
  const v = wyniki.filter(w => w.przegl === typ && w.sciezka === 'wideo'), z = wyniki.filter(w => w.przegl === typ && w.sciezka === 'zdjecie')
  const ms = v.filter(w => w.ok).map(w => w.ms).sort((a, b) => a - b), mk = v.filter(w => w.ok).map(w => w.odKamery).sort((a, b) => a - b)
  console.log(`[${typ}] wideo ${v.filter(w => w.ok).length}/${v.length}` + (ms.length ? ` · od stuknięcia: mediana ${ms[ms.length >> 1]} ms, maks. ${ms[ms.length - 1]} ms · od startu kamery: mediana ${mk[mk.length >> 1]} ms, maks. ${mk[mk.length - 1]} ms` : '') +
    ` · zdjęcie ${z.filter(w => w.ok).length}/${z.length}`)
}
fs.writeFileSync(path.join(WYN, 'skaner.json'), JSON.stringify(wyniki, null, 2))
process.exitCode = wyniki.every(w => w.ok) ? 0 : 1
