// Obraz kodu EAN-13 (SVG) do testu „skan z obrazu kodu” (plan 10.3) – bez zależności.
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
// G = odwrócony kod R (R = negacja L)
const G = L.map(s => [...s].reverse().map(b => (b === '1' ? '0' : '1')).join(''))
const R = L.map(s => [...s].map(b => (b === '1' ? '0' : '1')).join(''))
const PARZ = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

export function cyfraKontrolna(d12) {
  const s = [...d12].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0)
  return String((10 - (s % 10)) % 10)
}

export function ean13Svg(kod, { modul = 4, wys = 160 } = {}) {
  if (!/^\d{13}$/.test(kod) || cyfraKontrolna(kod.slice(0, 12)) !== kod[12]) throw new Error('zły EAN-13 ' + kod)
  const p = PARZ[Number(kod[0])]
  let bity = '101'
  for (let i = 1; i <= 6; i++) bity += (p[i - 1] === 'L' ? L : G)[Number(kod[i])]
  bity += '01010'
  for (let i = 7; i <= 12; i++) bity += R[Number(kod[i])]
  bity += '101'
  const cisza = 11 * modul, sz = bity.length * modul + 2 * cisza
  let rect = ''
  for (let i = 0; i < bity.length; i++) if (bity[i] === '1') rect += `<rect x="${cisza + i * modul}" y="20" width="${modul}" height="${wys}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sz}" height="${wys + 60}" viewBox="0 0 ${sz} ${wys + 60}"><rect width="100%" height="100%" fill="#fff"/><g fill="#000">${rect}</g><text x="${sz / 2}" y="${wys + 50}" font-size="28" text-anchor="middle" font-family="monospace">${kod}</text></svg>`
}
