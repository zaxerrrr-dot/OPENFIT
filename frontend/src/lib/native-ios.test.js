import { describe, it, expect, vi } from 'vitest'
import { normalizeServer, createSession } from './native-ios.js'

describe('sesja natywna', () => {
  it('adres serwera tylko https (lub lokalny http)', () => {
    expect(normalizeServer('https://fit.example.pl/')).toBe('https://fit.example.pl')
    expect(normalizeServer('http://127.0.0.1:18795')).toBe('http://127.0.0.1:18795')
    expect(normalizeServer('http://fit.example.pl')).toBeNull()
    expect(normalizeServer('https://a:b@fit.example.pl')).toBeNull()
    expect(normalizeServer('nie adres')).toBeNull()
  })
  it('logowanie jako klient natywny i nagłówek Bearer', async () => {
    const token = 'hfs_' + 'a'.repeat(40)
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, token }) }))
    const s = createSession({ fetchImpl })
    await s.ready
    await s.setServer('https://fit.example.pl')
    await s.login('haslo')
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://fit.example.pl/api/login')
    expect(JSON.parse(init.body)).toEqual({ password: 'haslo', klient: 'natywny' })
    expect(s.headers()).toEqual({ Authorization: 'Bearer ' + token })
    await s.forget()
    expect(s.headers()).toEqual({})
  })
  it('złe hasło', async () => {
    const s = createSession({ fetchImpl: async () => ({ ok: false, status: 401, json: async () => null }) })
    await s.setServer('https://fit.example.pl')
    await expect(s.login('x')).rejects.toMatchObject({ code: 'login-failed' })
  })
})
