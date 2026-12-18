import { afterAll, describe, expect, vi } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import type { SessionUser } from '~/server/sessions'
import { systemPage } from '~/server/tasks/status'
import type { Role } from '~/server/users'
import { it, raw } from '../../../support/server/db-test'

vi.mock('~/server/db', async (original) => {
  const actual = await original<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

afterAll(async () => {
  await closeDb()
})

const session = (role: Role): SessionUser => ({
  userId: 1,
  username: 'orhun',
  role,
  expiresAt: new Date(),
  locale: null,
})

describe('systemPage', () => {
  it('is null for a member, who may not see it, before any query runs', async () => {
    expect(await systemPage(session('member'))).toBeNull()
    expect(getDb).not.toHaveBeenCalled()
  })

  it('gives an admin and an auditor the site’s totals', async () => {
    await raw`insert into users (username, password_hash, role) values ('ada', 'x', 'admin'), ('bea', 'x', 'member')`
    for (const role of ['admin', 'auditor'] as const) {
      const page = await systemPage(session(role))
      expect(page?.overview.readers).toMatchObject({ accounts: 2, admins: 1, auditors: 0 })
      expect(page?.overview.library).toEqual({ books: 0, audiobooks: 0, articles: 0, notes: 0 })
      expect(page?.overview.storage?.database).toBeGreaterThan(0)
    }
  })

  it('shows an admin and an auditor every task, with its last success, failure and error', async () => {
    await raw`
      insert into task_runs (name, last_started_at, last_finished_at, last_succeeded_at, last_failed_at, last_error,
        runs, failures)
      values ('sweeps', now() - interval '5 hours', now() - interval '5 hours', now() - interval '5 hours',
          now() - interval '1 hour', 'Error: could not sweep sessions', 6, 2),
        ('gone', now(), now(), now(), null, null, 1, 0)`
    for (const role of ['admin', 'auditor'] as const) {
      const page = await systemPage(session(role))
      expect(page?.tasks.map((t) => [t.name, t.health, t.runs, t.failures])).toEqual([
        ['sweeps', 'late', 6, 2],
        ['feeds', 'waiting', 0, 0],
        ['search index', 'waiting', 0, 0],
        ['webhooks', 'waiting', 0, 0],
        ['transcripts', 'waiting', 0, 0],
      ])
      const [sweeps, feeds] = page?.tasks ?? []
      expect(sweeps).toMatchObject({
        everyMs: 60 * 60 * 1000,
        lastError: 'Error: could not sweep sessions',
      })
      expect(sweeps?.lastSucceededAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      expect(sweeps?.lastFailedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      expect(feeds).toMatchObject({ lastSucceededAt: null, lastFailedAt: null, lastError: null })
    }
  })
})
