import { describe, expect, it } from 'vitest'
import { parseBasic } from '~/server/opds/basic'

const KEY = `folio_ek_${'a'.repeat(43)}`
const basic = (pair: string) => `Basic ${Buffer.from(pair, 'utf8').toString('base64')}`

describe('parseBasic', () => {
  it('reads the username and key, trimming and lowercasing the username', () => {
    expect(parseBasic(basic(`ada:${KEY}`))).toEqual({ username: 'ada', key: KEY })
    expect(parseBasic(basic(`  Ada.Lovelace :${KEY}`))).toEqual({ username: 'ada.lovelace', key: KEY })
  })

  it('trims spaces and line breaks pasted around the key', () => {
    expect(parseBasic(basic(`ada: ${KEY}\n`))).toEqual({ username: 'ada', key: KEY })
    expect(parseBasic(basic(`ada:${KEY} `))).toEqual({ username: 'ada', key: KEY })
  })

  it('takes the scheme in any case, and decodes the pair as UTF-8', () => {
    expect(parseBasic(basic(`ada:${KEY}`).replace('Basic', 'basic'))).toEqual({ username: 'ada', key: KEY })
    expect(parseBasic(basic(`ünïcode:${KEY}`))).toEqual({ username: 'ünïcode', key: KEY })
  })

  it('splits at the first colon, so a key with a colon in it is refused as malformed', () => {
    expect(parseBasic(basic(`ada:${KEY}:more`))).toBeNull()
    expect(parseBasic(basic(`ada:x:${KEY}`))).toBeNull()
  })

  it('refuses no header, other schemes, and a pair without a colon or a username', () => {
    expect(parseBasic(null)).toBeNull()
    expect(parseBasic('')).toBeNull()
    expect(parseBasic(`Bearer ${KEY}`)).toBeNull()
    expect(parseBasic(`Digest ${Buffer.from(`ada:${KEY}`).toString('base64')}`)).toBeNull()
    expect(parseBasic(basic(KEY))).toBeNull()
    expect(parseBasic(basic(` :${KEY}`))).toBeNull()
    expect(parseBasic('Basic')).toBeNull()
  })

  it('refuses bad base64 and bytes that aren’t UTF-8', () => {
    expect(parseBasic('Basic !!!not-base64!!!')).toBeNull()
    expect(parseBasic(`Basic ${Buffer.from(`ada:${KEY}`).toString('base64').slice(1)}`)).toBeNull()
    const latin1 = Buffer.concat([Buffer.from([0x61, 0xe9, 0x3a]), Buffer.from(KEY)])
    expect(parseBasic(`Basic ${latin1.toString('base64')}`)).toBeNull()
  })

  it('refuses a key that isn’t well formed, and a header too long to be one', () => {
    expect(parseBasic(basic('ada:hunter2'))).toBeNull()
    expect(parseBasic(basic(`ada:folio_at_${'a'.repeat(43)}`))).toBeNull()
    expect(parseBasic(basic(`${'a'.repeat(2000)}:${KEY}`))).toBeNull()
  })
})
