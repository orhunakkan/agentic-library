import { describe, expect, it } from 'vitest'
import { decodeAuditCursor, encodeAuditCursor, ipRange } from '~/server/activity/query'

describe('ipRange', () => {
  it.each(['203.0.113.7', '203.0.113.0/24', '0.0.0.0/0', '2001:db8::1', '2001:db8::/32', '::ffff:203.0.113.7'])(
    'takes %s',
    (ip) => {
      expect(ipRange(ip)).toBe(ip)
    },
  )

  it.each([
    'localhost',
    '203.0.113',
    '203.0.113.256',
    '203.0.113.0/33',
    '2001:db8::/129',
    '203.0.113.0/',
    '203.0.113.0/024x',
    '203.0.113.0/-1',
    '2001:db8::1/64/1',
    'fe80::1%eth0',
    'fe80::1%eth0/64',
  ])('refuses %s', (ip) => {
    expect(ipRange(ip)).toBeNull()
  })
})

describe('the Activity page’s cursor', () => {
  it('reads back what it wrote', () => {
    const cursor = { at: '2026-12-01T10:00:00.123456Z', id: '42' }
    expect(decodeAuditCursor(encodeAuditCursor(cursor))).toEqual(cursor)
  })

  it.each([
    ['not base64url JSON', 'nope'],
    ['an array', Buffer.from('[1]').toString('base64url')],
    [
      'an id that isn’t a whole number',
      Buffer.from('{"at":"2026-12-01T10:00:00.123456Z","id":"4.2"}').toString('base64url'),
    ],
    [
      'an id too long for a bigint',
      Buffer.from(`{"at":"2026-12-01T10:00:00.123456Z","id":"${'9'.repeat(20)}"}`).toString('base64url'),
    ],
    ['a time that isn’t a moment', Buffer.from('{"at":"2026-02-30T10:00:00.123456Z","id":"1"}').toString('base64url')],
    ['a time without microseconds', Buffer.from('{"at":"2026-12-01T10:00:00Z","id":"1"}').toString('base64url')],
    ['extra keys', Buffer.from('{"at":"2026-12-01T10:00:00.123456Z","id":"1","x":1}').toString('base64url')],
  ])('is null for %s', (_, value) => {
    expect(decodeAuditCursor(value)).toBeNull()
  })
})
