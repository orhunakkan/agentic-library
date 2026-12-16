import { afterAll, describe, expect, vi } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import { takeView } from '~/server/github-repos/pacing'
import { givePaceBack, PACERS, type Pacer, sweepPaceEvents, takePace } from '~/server/pace'
import { it, raw } from '../../support/server/db-test'
import { fillPace } from '../../support/server/pace'

afterAll(async () => {
  await closeDb()
})

const NOW = new Date('2026-12-10T12:00:00Z')
const minutes = (n: number) => n * 60_000

/**
 * A second copy of the pacing module and its own pool, as a second app process would load them: nothing in memory is
 * shared with this file's copy, only the database.
 */
async function secondProcess() {
  vi.resetModules()
  const db = await import('~/server/db')
  const pace = await import('~/server/pace')
  return { ...pace, pool: db.getDb(), close: db.closeDb }
}

describe('takePace', () => {
  it('counts up to the limit, then answers when the oldest counted event leaves the window', async () => {
    const limit = PACERS['note-save']
    for (let i = 0; i < limit.max; i++) expect(await takePace(getDb(), 'note-save', '7', NOW)).toBeNull()
    expect(await takePace(getDb(), 'note-save', '7', NOW)).toEqual(new Date(NOW.getTime() + limit.windowMs))
    const [{ count }] = await raw<[{ count: number }]>`select count(*)::int as count from pace_events`
    expect(count).toBe(limit.max)
  })

  it('keeps each key and each pacer apart, and forgets events older than the window', async () => {
    const limit = PACERS['quote-card']
    await fillPace('quote-card', '7', limit.max, new Date(NOW.getTime() - minutes(1)))
    expect(await takePace(getDb(), 'quote-card', '7', NOW)).not.toBeNull()
    expect(await takePace(getDb(), 'quote-card', '8', NOW)).toBeNull()
    expect(await takePace(getDb(), 'api-read', '7', NOW)).toBeNull()
    const later = new Date(NOW.getTime() + limit.windowMs)
    expect(await takePace(getDb(), 'quote-card', '7', later)).toBeNull()
  })

  it('lets only the limit through when many take at once', async () => {
    const limit = PACERS['kosync-sign-in']
    const answers = await Promise.all(
      Array.from({ length: limit.max + 10 }, () => takePace(getDb(), 'kosync-sign-in', 'addr ann', NOW)),
    )
    expect(answers.filter((answer) => answer === null)).toHaveLength(limit.max)
  })
})

describe('takeView', () => {
  it('counts a repository view against the reader’s limit in pace_events', async () => {
    await fillPace('repo-view', '7', PACERS['repo-view'].max - 1, NOW)
    expect(await takeView(7, NOW)).toBeNull()
    expect(await takeView(7, NOW)).toEqual(new Date(NOW.getTime() + PACERS['repo-view'].windowMs))
  })
})

describe('sweepPaceEvents', () => {
  it('deletes each pacer’s events once they are out of its window, which nothing reads', async () => {
    await fillPace('api-read', '7', 2, new Date(NOW.getTime() - minutes(61)))
    await fillPace('api-read', '7', 3, new Date(NOW.getTime() - minutes(59)))
    await fillPace('note-save', '7', 4, new Date(NOW.getTime() - minutes(2)))
    await fillPace('note-save', '7', 1, NOW)
    await sweepPaceEvents(getDb(), NOW)
    const rows = await raw<{ pacer: string; count: number }[]>`
      select pacer, count(*)::int as count from pace_events group by pacer order by pacer`
    expect(rows).toEqual([
      { pacer: 'api-read', count: 3 },
      { pacer: 'note-save', count: 1 },
    ])
  })
})

describe('two processes', () => {
  it.each(Object.keys(PACERS) as Pacer[])('%s: a limit one process filled holds in the other', async (pacer) => {
    const limit = PACERS[pacer]
    const other = await secondProcess()
    try {
      await fillPace(pacer, '7', limit.max - 1, NOW)
      expect(await takePace(getDb(), pacer, '7', NOW)).toBeNull()
      expect(await other.takePace(other.pool, pacer, '7', NOW)).toEqual(new Date(NOW.getTime() + limit.windowMs))
      expect(await takePace(getDb(), pacer, '7', NOW)).not.toBeNull()
    } finally {
      await other.close()
    }
  })

  it('lets only the limit through when both take at once', async () => {
    const limit = PACERS['note-save']
    const other = await secondProcess()
    try {
      const answers = await Promise.all(
        Array.from({ length: limit.max + 20 }, (_, i) =>
          i % 2 === 0 ? takePace(getDb(), 'note-save', '7', NOW) : other.takePace(other.pool, 'note-save', '7', NOW),
        ),
      )
      expect(answers.filter((answer) => answer === null)).toHaveLength(limit.max)
    } finally {
      await other.close()
    }
  })
})

describe('givePaceBack', () => {
  it('takes back one event of that key’s and pacer’s, the newest', async () => {
    const older = new Date(NOW.getTime() - 60_000)
    for (const [key, at] of [
      ['7', older],
      ['7', NOW],
      ['8', NOW],
    ] as const)
      await takePace(getDb(), 'article-page', key, at)
    await takePace(getDb(), 'article-picture', '7', NOW)
    await givePaceBack(getDb(), 'article-page', '7')
    const left = await raw`select pacer, key, at from pace_events order by pacer, key`
    expect(left.map((row) => ({ ...row }))).toEqual([
      { pacer: 'article-page', key: '7', at: older },
      { pacer: 'article-page', key: '8', at: NOW },
      { pacer: 'article-picture', key: '7', at: NOW },
    ])
  })
})
