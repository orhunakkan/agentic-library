import { afterAll, describe, expect, vi } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { takeTurn } from '~/server/outbound-turns'
import { it } from '../../support/server/db-test'

afterAll(async () => {
  await closeDb()
})

const NOW = new Date('2026-12-10T12:00:00Z')
const at = (ms: number) => new Date(NOW.getTime() + ms)
const PACE = { spacingMs: 1000, maxWaitMs: 5000 }

describe('takeTurn', () => {
  it('starts requests to a site a spacing apart, and refuses one that would wait past the most', async () => {
    const starts: (Date | null)[] = []
    for (let i = 0; i < 7; i++) starts.push(await takeTurn(getDb(), 'open-library', PACE, NOW))
    expect(starts).toEqual([at(0), at(1000), at(2000), at(3000), at(4000), at(5000), null])
    expect(await takeTurn(getDb(), 'gutenberg', PACE, NOW)).toEqual(at(0))
  })

  it('starts at once when the last turn is long past', async () => {
    await takeTurn(getDb(), 'gutenberg', PACE, NOW)
    expect(await takeTurn(getDb(), 'gutenberg', PACE, at(60_000))).toEqual(at(60_000))
  })

  it('gives each of many at once its own turn', async () => {
    const starts = await Promise.all(Array.from({ length: 6 }, () => takeTurn(getDb(), 'gutenberg', PACE, NOW)))
    expect(starts.map((start) => start?.getTime()).sort()).toEqual(
      [0, 1000, 2000, 3000, 4000, 5000].map((ms) => at(ms).getTime()),
    )
  })
})

describe('two processes', () => {
  it('share the turns, so the site sees one request a spacing, not two', async () => {
    vi.resetModules()
    const db = await import('~/server/db')
    const other = await import('~/server/outbound-turns')
    try {
      expect(await takeTurn(getDb(), 'open-library', PACE, NOW)).toEqual(at(0))
      expect(await other.takeTurn(db.getDb(), 'open-library', PACE, NOW)).toEqual(at(1000))
      expect(await takeTurn(getDb(), 'open-library', PACE, NOW)).toEqual(at(2000))
    } finally {
      await db.closeDb()
    }
  })
})
