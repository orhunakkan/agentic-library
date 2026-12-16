import { afterAll, describe, expect } from 'vitest'
import { closeDb } from '~/server/db'
import type { SessionUser } from '~/server/sessions'
import { systemPage } from '~/server/tasks/status'
import type { Role } from '~/server/users'
import { it, raw } from '../../../support/server/db-test'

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
  it('is null for a member, who may not see it', async () => {
    expect(await systemPage(session('member'))).toBeNull()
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
