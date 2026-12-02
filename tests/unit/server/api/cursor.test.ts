import { describe, expect, it } from 'vitest'
import { decodeCursor, encodeCursor } from '~/server/api/cursor'

const ID = '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f'
const AT = '2026-12-02T09:30:00.123456Z'
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

describe('the page cursor', () => {
  it('is base64url of { at, id }, and reads back as it was written, microseconds and all', () => {
    const cursor = encodeCursor({ at: AT, id: ID })
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(cursor).toBe(encode({ at: AT, id: ID }))
    expect(decodeCursor(cursor)).toEqual({ at: AT, id: ID })
  })

  it('takes a time with no fraction or up to six digits of one, in UTC', () => {
    for (const at of ['2026-12-02T09:30:00Z', '2026-12-02T09:30:00.1Z', '2026-12-02T09:30:00.123Z'])
      expect(decodeCursor(encode({ at, id: ID })), at).toEqual({ at, id: ID })
  })

  it('refuses anything it didn’t write', () => {
    for (const value of [
      '',
      'not base64!',
      encode('a string'),
      encode([AT, ID]),
      encode(null),
      encode({ at: AT }),
      encode({ id: ID }),
      encode({ at: AT, id: ID, extra: 1 }),
      encode({ at: AT, id: 'not-a-uuid' }),
      encode({ at: AT, id: ID.toUpperCase() }),
      encode({ at: 1764667800000, id: ID }),
      encode({ at: '2026-12-02', id: ID }),
      encode({ at: '2026-12-02T09:30:00.1234567Z', id: ID }),
      encode({ at: '2026-12-02T09:30:00+01:00', id: ID }),
      encode({ at: '2026-13-45T09:30:00Z', id: ID }),
      Buffer.from('{not json').toString('base64url'),
      'a'.repeat(501),
    ])
      expect(decodeCursor(value), value).toBeNull()
  })
})
