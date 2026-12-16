import { describe, expect, it } from 'vitest'
import {
  clientIp,
  hashToken,
  isProxyEntry,
  isSameOrigin,
  isWellFormedToken,
  networkOf,
  newSessionToken,
} from '~/server/security'
import { DEFAULT_AFTER_SIGN_IN, MAX_NEXT_LENGTH, safeNext } from '~/shared/lib/safe-next'

describe('session tokens', () => {
  it('are 32 random bytes in base64url', () => {
    const token = newSessionToken()
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(token, 'base64url')).toHaveLength(32)
    expect(newSessionToken()).not.toBe(token)
    expect(isWellFormedToken(token)).toBe(true)
  })

  it('are stored as their SHA-256', () => {
    const hash = hashToken('abc')
    expect(hash.toString('hex')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(hashToken('abc').equals(hash)).toBe(true)
  })

  it('rejects anything that is not a token before it reaches the database', () => {
    for (const value of [undefined, null, '', 'short', `${'a'.repeat(43)}=`, `${'a'.repeat(42)}!`, 'a'.repeat(44)])
      expect(isWellFormedToken(value)).toBe(false)
  })
})

describe('safeNext', () => {
  it('follows same-site paths', () => {
    expect(safeNext('/account')).toBe('/account')
    expect(safeNext('/library/jane-austen?q=x#top')).toBe('/library/jane-austen?q=x#top')
  })

  it('keeps a whole consent address, the longest there is', () => {
    const longest = `/oauth/authorize?state=${'s'.repeat(MAX_NEXT_LENGTH)}`.slice(0, MAX_NEXT_LENGTH)
    expect(safeNext(longest)).toBe(longest)
  })

  it('ignores anything that could leave the site', () => {
    for (const next of [
      '//evil.example',
      '/\\evil.example',
      '/.//evil.example',
      '/a/..//evil.example',
      '/%2e//evil.example',
      '/%2e%2e//evil.example',
      'https://evil.example/',
      'javascript:alert(1)',
      'evil.example',
      '/%0d%0aLocation:x'.replace('%0d%0a', '\r\n'),
      '/\tevil',
      '',
      null,
      undefined,
      42,
      `/${'a'.repeat(MAX_NEXT_LENGTH)}`,
    ])
      expect(safeNext(next), String(next)).toBe(DEFAULT_AFTER_SIGN_IN)
  })
})

describe('isSameOrigin', () => {
  const app = 'https://agenticlibrary.app'
  const h = (init: Record<string, string>) => new Headers(init)

  it('accepts the app origin', () => {
    expect(isSameOrigin(h({ origin: app }), app)).toBe(true)
  })

  it('rejects other origins, including look-alikes and null', () => {
    expect(isSameOrigin(h({ origin: 'https://evil.example' }), app)).toBe(false)
    expect(isSameOrigin(h({ origin: 'https://agenticlibrary.app.evil.example' }), app)).toBe(false)
    expect(isSameOrigin(h({ origin: 'http://agenticlibrary.app' }), app)).toBe(false)
    expect(isSameOrigin(h({ origin: 'null' }), app)).toBe(false)
    expect(isSameOrigin(h({ origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' }), app)).toBe(false)
  })

  it('falls back to Sec-Fetch-Site: same-origin only when there is no Origin', () => {
    expect(isSameOrigin(h({ 'sec-fetch-site': 'same-origin' }), app)).toBe(true)
    expect(isSameOrigin(h({ 'sec-fetch-site': 'same-site' }), app)).toBe(false)
    expect(isSameOrigin(h({ 'sec-fetch-site': 'cross-site' }), app)).toBe(false)
    expect(isSameOrigin(h({}), app)).toBe(false)
  })
})

describe('clientIp', () => {
  const LOCAL = ['127.0.0.1', '::1']

  it('takes X-Real-IP when the connection comes from a trusted proxy', () => {
    expect(clientIp(new Headers({ 'x-real-ip': '203.0.113.7' }), '127.0.0.1', LOCAL)).toBe('203.0.113.7')
    expect(clientIp(new Headers({ 'x-real-ip': ' 2001:db8::1 ' }), '::1', LOCAL)).toBe('2001:db8::1')
    expect(clientIp(new Headers({ 'x-real-ip': '203.0.113.7' }), '::ffff:127.0.0.1', LOCAL)).toBe('203.0.113.7')
  })

  it('trusts a proxy anywhere in a listed range', () => {
    const docker = ['127.0.0.1', '172.16.0.0/12']
    expect(clientIp(new Headers({ 'x-real-ip': '203.0.113.7' }), '172.18.0.1', docker)).toBe('203.0.113.7')
    expect(clientIp(new Headers({ 'x-real-ip': '203.0.113.7' }), '172.32.0.1', docker)).toBe('172.32.0.1')
  })

  it('ignores X-Real-IP from any other sender, and takes the socket address', () => {
    expect(clientIp(new Headers({ 'x-real-ip': '203.0.113.7' }), '198.51.100.9', LOCAL)).toBe('198.51.100.9')
    expect(clientIp(new Headers({ 'x-real-ip': '203.0.113.7' }), '127.0.0.1', [])).toBe('127.0.0.1')
  })

  it('ignores X-Real-IP when the socket address is unknown', () => {
    expect(clientIp(new Headers({ 'x-real-ip': '203.0.113.7' }), undefined, LOCAL)).toBeNull()
    expect(clientIp(new Headers(), null, LOCAL)).toBeNull()
  })

  it('writes an IPv4 address the same however it came, so each IPv4 reader is a network of their own', () => {
    expect(clientIp(new Headers({ 'x-real-ip': '::ffff:203.0.113.7' }), '::1', LOCAL)).toBe('203.0.113.7')
    expect(clientIp(new Headers({ 'x-real-ip': '::FFFF:203.0.113.7' }), '::1', LOCAL)).toBe('203.0.113.7')
    expect(clientIp(new Headers(), '::FFFF:198.51.100.9', LOCAL)).toBe('198.51.100.9')
  })

  it('drops an IPv6 zone, which Postgres refuses and which names only the server’s own interface', () => {
    expect(clientIp(new Headers({ 'x-real-ip': 'fe80::1%eth0' }), '::1', LOCAL)).toBe('fe80::1')
    expect(clientIp(new Headers(), 'fe80::2%eth0', LOCAL)).toBe('fe80::2')
  })

  it('takes the socket address when the proxy’s X-Real-IP is missing or not an address', () => {
    expect(clientIp(new Headers(), '::ffff:127.0.0.1', LOCAL)).toBe('127.0.0.1')
    expect(clientIp(new Headers({ 'x-real-ip': 'not an ip' }), '::1', LOCAL)).toBe('::1')
  })
})

describe('isProxyEntry', () => {
  it.each(['127.0.0.1', '::1', '172.16.0.0/12', '2001:db8::/32', '10.0.0.0/8'])('takes %j', (entry) => {
    expect(isProxyEntry(entry)).toBe(true)
  })

  it.each(['', 'localhost', '127.0.0.1/33', '::1/129', '10.0.0.0/', '10.0.0.0/8/8', '10.0.0.0/x', 'fe80::1%eth0'])(
    'refuses %j',
    (entry) => {
      expect(isProxyEntry(entry)).toBe(false)
    },
  )
})

describe('networkOf', () => {
  it('keeps an IPv4 address whole', () => {
    expect(networkOf('203.0.113.7')).toBe('203.0.113.7')
  })

  it('reads an IPv4 address written as IPv6 as IPv4', () => {
    expect(networkOf('::ffff:203.0.113.7')).toBe('203.0.113.7')
    expect(networkOf('::FFFF:198.51.100.9')).toBe('198.51.100.9')
  })

  it('takes an IPv6 address’s /64, however it is written', () => {
    expect(networkOf('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64')
    expect(networkOf('2001:0DB8:0001:0002::9')).toBe('2001:db8:1:2::/64')
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(networkOf('::1')).toBe('0:0:0:0::/64')
    expect(networkOf('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
  })

  it('answers an empty key when the address isn’t known', () => {
    expect(networkOf(null)).toBe('')
    expect(networkOf('not an address')).toBe('')
  })
})
