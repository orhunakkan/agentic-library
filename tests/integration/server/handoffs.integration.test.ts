import { afterAll, describe, expect, vi } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { dropHandoffs, HANDOFFS, handOff, pickUp, sweepHandoffs, takeUp, takeUpByToken } from '~/server/handoffs'
import { it, raw } from '../../support/server/db-test'
import { testUser } from '../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const NOW = new Date('2026-12-10T12:00:00Z')
const later = (ms: number) => new Date(NOW.getTime() + ms)
const UNKNOWN = '0b6d5c3e-9f1a-4c2b-8d7e-6a5b4c3d2e1f'

describe('handOff and pickUp', () => {
  it('hands a value to a later request of the same reader, while it lasts', async () => {
    const ann = await testUser(getDb(), 'ann', null)
    const bob = await testUser(getDb(), 'bob', null)
    const token = await handOff(getDb(), ann.id, 'article-fetch', { url: 'https://a.test/x' }, NOW)
    expect(await pickUp(getDb(), ann.id, 'article-fetch', token, NOW)).toEqual({ url: 'https://a.test/x' })
    expect(await pickUp(getDb(), bob.id, 'article-fetch', token, NOW)).toBeNull()
    expect(await pickUp(getDb(), ann.id, 'book-search', token, NOW)).toBeNull()
    expect(await pickUp(getDb(), ann.id, 'article-fetch', UNKNOWN, NOW)).toBeNull()
    expect(await pickUp(getDb(), ann.id, 'article-fetch', 'not a token', NOW)).toBeNull()
    const maxAge = HANDOFFS['article-fetch'].maxAgeMs
    expect(await pickUp(getDb(), ann.id, 'article-fetch', token, later(maxAge - 1))).not.toBeNull()
    expect(await pickUp(getDb(), ann.id, 'article-fetch', token, later(maxAge))).toBeNull()
  })

  it('picks up the reader’s newest of a kind when no token is given', async () => {
    const ann = await testUser(getDb(), 'ann', null)
    await handOff(getDb(), ann.id, 'book-search', { isbn: '1' }, NOW)
    await handOff(getDb(), ann.id, 'book-search', { isbn: '2' }, NOW)
    expect(await pickUp(getDb(), ann.id, 'book-search', null, NOW)).toEqual({ isbn: '2' })
  })

  it('keeps only a reader’s newest of each kind, as many as the kind keeps', async () => {
    const ann = await testUser(getDb(), 'ann', null)
    const bob = await testUser(getDb(), 'bob', null)
    const { keep } = HANDOFFS['article-fetch']
    const tokens: string[] = []
    for (let i = 0; i < keep + 2; i++) tokens.push(await handOff(getDb(), ann.id, 'article-fetch', { i }, NOW))
    const theirs = await handOff(getDb(), bob.id, 'article-fetch', { i: 0 }, NOW)
    await handOff(getDb(), ann.id, 'book-search', { isbn: null }, NOW)
    expect(await pickUp(getDb(), ann.id, 'article-fetch', tokens[0] ?? '', NOW)).toBeNull()
    expect(await pickUp(getDb(), ann.id, 'article-fetch', tokens[1] ?? '', NOW)).toBeNull()
    expect(await pickUp(getDb(), ann.id, 'article-fetch', tokens[2] ?? '', NOW)).toEqual({ i: 2 })
    expect(await pickUp(getDb(), bob.id, 'article-fetch', theirs, NOW)).toEqual({ i: 0 })
    const [{ count }] = await raw<[{ count: number }]>`select count(*)::int as count from handoffs`
    expect(count).toBe(keep + 2)
  })
})

describe('takeUp', () => {
  it('hands the value over once', async () => {
    const ann = await testUser(getDb(), 'ann', null)
    const token = await handOff(getDb(), ann.id, 'article-fetch', { url: 'https://a.test/x' }, NOW)
    expect(await takeUp(getDb(), ann.id, 'article-fetch', token, NOW)).toEqual({ url: 'https://a.test/x' })
    expect(await takeUp(getDb(), ann.id, 'article-fetch', token, NOW)).toBeNull()
  })
})

describe('takeUpByToken', () => {
  it('hands the value over once, with whose it is, to whoever holds the token', async () => {
    const ann = await testUser(getDb(), 'ann', null)
    const token = await handOff(getDb(), ann.id, 'sign-in-code', { next: '/library' }, NOW)
    expect(await takeUpByToken(getDb(), 'article-fetch', token, NOW)).toBeNull()
    expect(await takeUpByToken(getDb(), 'sign-in-code', UNKNOWN, NOW)).toBeNull()
    expect(await takeUpByToken(getDb(), 'sign-in-code', 'not a token', NOW)).toBeNull()
    expect(await takeUpByToken(getDb(), 'sign-in-code', token, NOW)).toEqual({
      userId: ann.id,
      value: { next: '/library' },
    })
    expect(await takeUpByToken(getDb(), 'sign-in-code', token, NOW)).toBeNull()
  })

  it('hands over nothing once it has run out', async () => {
    const ann = await testUser(getDb(), 'ann', null)
    const token = await handOff(getDb(), ann.id, 'sign-in-code', {}, NOW)
    expect(HANDOFFS['sign-in-code'].maxAgeMs).toBe(5 * 60_000)
    expect(await takeUpByToken(getDb(), 'sign-in-code', token, later(5 * 60_000))).toBeNull()
  })
})

describe('dropHandoffs', () => {
  it('deletes one reader’s of one kind', async () => {
    const ann = await testUser(getDb(), 'ann', null)
    const bob = await testUser(getDb(), 'bob', null)
    await handOff(getDb(), ann.id, 'sign-in-code', { of: 'ann' }, NOW)
    await handOff(getDb(), ann.id, 'book-search', { of: 'ann too' }, NOW)
    await handOff(getDb(), bob.id, 'sign-in-code', { of: 'bob' }, NOW)
    await dropHandoffs(getDb(), ann.id, 'sign-in-code')
    expect(await raw`select value from handoffs order by id`).toEqual([
      { value: { of: 'ann too' } },
      { value: { of: 'bob' } },
    ])
  })
})

describe('sweepHandoffs', () => {
  it('deletes what has outlived every kind', async () => {
    const ann = await testUser(getDb(), 'ann', null)
    const longest = Math.max(...Object.values(HANDOFFS).map((kind) => kind.maxAgeMs))
    await handOff(getDb(), ann.id, 'book-search', { isbn: null }, NOW)
    await handOff(getDb(), ann.id, 'article-fetch', { url: 'x' }, later(1))
    await sweepHandoffs(getDb(), later(longest + 1))
    expect(await raw`select value from handoffs`).toEqual([{ value: { url: 'x' } }])
  })

  it('goes with the account', async () => {
    const ann = await testUser(getDb(), 'ann', null)
    await handOff(getDb(), ann.id, 'book-search', { isbn: null }, NOW)
    await raw`delete from users where id = ${ann.id}`
    expect(await raw`select id from handoffs`).toEqual([])
  })
})

describe('two processes', () => {
  it('a value one process handed off is picked up by the other', async () => {
    const ann = await testUser(getDb(), 'ann', null)
    const token = await handOff(getDb(), ann.id, 'article-fetch', { url: 'https://a.test/x' }, NOW)
    vi.resetModules()
    const db = await import('~/server/db')
    const other = await import('~/server/handoffs')
    try {
      expect(await other.takeUp(db.getDb(), ann.id, 'article-fetch', token, NOW)).toEqual({ url: 'https://a.test/x' })
      expect(await takeUp(getDb(), ann.id, 'article-fetch', token, NOW)).toBeNull()
    } finally {
      await db.closeDb()
    }
  })
})
