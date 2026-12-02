import { describe, it, expect, afterEach } from 'vitest'
import { normalizeProductCode, gtinValid, upcEtoA, scanBarcode, setScannerForTests, scanPermission } from './scan.js'

describe('kody produktów', () => {
  it('EAN-13 i EAN-8 z poprawną sumą', () => {
    expect(normalizeProductCode('5900259000002')).toBe('5900259000002')
    expect(normalizeProductCode('96385074')).toBe('96385074')
    expect(normalizeProductCode('5900259000003')).toBeNull()
    expect(normalizeProductCode('abc')).toBeNull()
  })
  it('UPC-A → EAN-13 z wiodącym zerem', () => {
    expect(normalizeProductCode('036000291452')).toBe('0036000291452')
  })
  it('UPC-E → UPC-A', () => {
    expect(upcEtoA('04252614')).toBe('042100005264')
    expect(normalizeProductCode('04252614')).toBe('0042100005264')
    expect(gtinValid('042100005264')).toBe(true)
  })
  it('GTIN-14 z wiodącym zerem → EAN-13', () => {
    expect(normalizeProductCode('05900259000002')).toBe('5900259000002')
  })
})

function fake({ camera = 'granted', after = 'granted', barcodes = [], throwOnScan } = {}) {
  return {
    BarcodeFormat: { Ean13: 'EAN_13', Ean8: 'EAN_8', UpcA: 'UPC_A', UpcE: 'UPC_E' },
    BarcodeScanner: {
      isSupported: async () => ({ supported: true }),
      checkPermissions: async () => ({ camera }),
      requestPermissions: async () => ({ camera: after }),
      scan: async opts => { if (throwOnScan) throw new Error(throwOnScan); fake.last = opts; return { barcodes } }
    }
  }
}

describe('scanBarcode', () => {
  afterEach(() => setScannerForTests(null))
  it('poza aplikacją: unsupported', async () => {
    await expect(scanBarcode()).rejects.toMatchObject({ code: 'unsupported' })
    expect(await scanPermission()).toBe('unsupported')
  })
  it('odczyt z formatami EAN/UPC', async () => {
    setScannerForTests(fake({ barcodes: [{ rawValue: '036000291452', format: 'UPC_A' }] }))
    expect(await scanBarcode()).toEqual({ value: '0036000291452', format: 'upca' })
    expect(fake.last.formats).toEqual(['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E'])
  })
  it('odmowa aparatu', async () => {
    setScannerForTests(fake({ camera: 'prompt', after: 'denied' }))
    await expect(scanBarcode()).rejects.toMatchObject({ code: 'permission-denied' })
  })
  it('anulowanie = null, zły kod = invalid', async () => {
    setScannerForTests(fake({ throwOnScan: 'scan canceled.' }))
    expect(await scanBarcode()).toBeNull()
    setScannerForTests(fake({ barcodes: [{ rawValue: '5900259000003', format: 'EAN_13' }] }))
    await expect(scanBarcode()).rejects.toMatchObject({ code: 'invalid' })
  })
})

// ---------------------------------------------------------------- skaner w przeglądarce (scan-web.js) --
import { normalizeEan, visibleRect, regionOf } from './scan-web.js'
describe('scan-web: kod z klawiatury i wycinek klatki', () => {
  it('normalizeEan: EAN-13/EAN-8, UPC-A → EAN-13, UPC-E → EAN-13, zła suma → null', () => {
    expect(normalizeEan('590 1234 123457')).toBe('5901234123457')
    expect(normalizeEan('5901234123458')).toBeNull()
    expect(normalizeEan('96385074')).toBe('96385074')
    expect(normalizeEan('036000291452')).toBe('0036000291452')
    expect(normalizeEan('04252614')).toBe('0042100005264')   // UPC-E (jako EAN-8 suma się nie zgadza)
    expect(normalizeEan('')).toBeNull()
  })
  it('visibleRect: object-fit cover – pionowa klatka iPhone 1080×1920 w ramce 4:3 → środkowy pas', () => {
    const r = visibleRect(1080, 1920, 400, 300)
    expect(r.w).toBe(1080); expect(r.h).toBeCloseTo(810); expect(r.y).toBeCloseTo(555)
    expect(visibleRect(1280, 720, 0, 0)).toEqual({ x: 0, y: 0, w: 1280, h: 720 })
    const f = regionOf(r, 'frame')
    expect(f.w).toBeCloseTo(1080 * 0.94); expect(f.h).toBeCloseTo(810 * 0.64)
    expect(f.x + f.w / 2).toBeCloseTo(540); expect(f.y + f.h / 2).toBeCloseTo(960)
  })
})
