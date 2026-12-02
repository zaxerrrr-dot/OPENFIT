// Ikony aplikacji z tego samego rysunku co components/Brand.jsx (otwarty pierścień + czerwone „F”).
//   node scripts/ikony.mjs [playwright]   → public/fit-icon-*.png, public/fit-favicon.png
const pwPath = process.argv[2] || 'playwright'
const { chromium } = await import(pwPath)
const mark = (scale, bg = '#0b0b0d') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="100%" height="100%">
  <rect width="64" height="64" fill="${bg}"/>
  <g transform="translate(32 32) scale(${scale}) translate(-32 -32)">
    <circle cx="32" cy="32" r="26" fill="none" stroke="#e9e9e9" stroke-width="5.5" stroke-linecap="round" stroke-dasharray="122.5 163.4" transform="rotate(-90 32 32)"/>
    <g fill="none" stroke="#ba1a18" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"><path d="M26 45V20h15"/><path d="M26 32.5h11"/></g>
  </g></svg>`
const out = new URL('../public/', import.meta.url).pathname
const b = await chromium.launch()
for (const [name, size, scale] of [['fit-icon-180', 180, 0.72], ['fit-icon-192', 192, 0.72], ['fit-icon-512', 512, 0.72], ['fit-icon-maskable-512', 512, 0.56], ['fit-favicon', 64, 0.86]]) {
  const p = await b.newPage({ viewport: { width: size, height: size } })
  await p.setContent(`<body style="margin:0">${mark(scale)}</body>`)
  await p.screenshot({ path: out + name + '.png' }); await p.close()
}
await b.close()
