import { afterAll, describe, expect } from 'vitest'
import { find, hold, PENDING_PER_USER, PENDING_TTL_MS, pictureAllowed, take } from '~/server/articles/pending'
import { closeDb, getDb } from '~/server/db'
import { it } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

const NOW = new Date('2026-12-10T12:00:00Z')
const later = (ms: number) => new Date(NOW.getTime() + ms)

async function readers() {
  return [await testUser(getDb(), 'ann', null), await testUser(getDb(), 'bob', null)] as const
}

describe('pending fetches', () => {
  it('holds a fetch for its reader only', async () => {
    const [ann, bob] = await readers()
    const id = await hold(getDb(), ann.id, 'https://a.test/x', ['https://a.test/p.jpg'], NOW)
    expect(await find(getDb(), ann.id, id, NOW)).toEqual({
      url: 'https://a.test/x',
      pictures: new Set(['https://a.test/p.jpg']),
    })
    expect(await find(getDb(), bob.id, id, NOW)).toBeNull()
    expect(await find(getDb(), ann.id, 'nope', NOW)).toBeNull()
  })

  it('lasts 30 minutes', async () => {
    const [ann] = await readers()
    const id = await hold(getDb(), ann.id, 'https://a.test/x', [], NOW)
    expect(await find(getDb(), ann.id, id, later(PENDING_TTL_MS - 1))).not.toBeNull()
    expect(await find(getDb(), ann.id, id, later(PENDING_TTL_MS))).toBeNull()
  })

  it('keeps a reader’s 10 newest', async () => {
    const [ann, bob] = await readers()
    const ids: string[] = []
    for (let i = 0; i < PENDING_PER_USER + 2; i++) ids.push(await hold(getDb(), ann.id, `https://a.test/${i}`, [], NOW))
    const other = await hold(getDb(), bob.id, 'https://a.test/other', [], NOW)
    expect(await find(getDb(), ann.id, ids[0] ?? '', NOW)).toBeNull()
    expect(await find(getDb(), ann.id, ids[1] ?? '', NOW)).toBeNull()
    expect(await find(getDb(), ann.id, ids[2] ?? '', NOW)).not.toBeNull()
    expect(await find(getDb(), ann.id, ids.at(-1) ?? '', NOW)).not.toBeNull()
    expect(await find(getDb(), bob.id, other, NOW)).not.toBeNull()
  })

  it('is taken once', async () => {
    const [ann, bob] = await readers()
    const id = await hold(getDb(), ann.id, 'https://a.test/x', [], NOW)
    expect(await take(getDb(), bob.id, id, NOW)).toBeNull()
    expect(await take(getDb(), ann.id, id, NOW)).toMatchObject({ url: 'https://a.test/x' })
    expect(await take(getDb(), ann.id, id, NOW)).toBeNull()
  })

  it('allows only its own pictures', async () => {
    const [ann, bob] = await readers()
    const id = await hold(getDb(), ann.id, 'https://a.test/x', ['https://a.test/p.jpg'], NOW)
    expect(await pictureAllowed(getDb(), ann.id, id, 'https://a.test/p.jpg', NOW)).toBe(true)
    expect(await pictureAllowed(getDb(), ann.id, id, 'https://a.test/q.jpg', NOW)).toBe(false)
    expect(await pictureAllowed(getDb(), bob.id, id, 'https://a.test/p.jpg', NOW)).toBe(false)
    expect(await pictureAllowed(getDb(), ann.id, id, 'https://a.test/p.jpg', later(PENDING_TTL_MS))).toBe(false)
  })
})
