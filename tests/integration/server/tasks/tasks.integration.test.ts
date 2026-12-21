import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { closeDb, getDb, getLockDb } from '~/server/db'
import { metricsText, resetMetrics } from '~/server/metrics'
import { runTask, stopScheduler } from '~/server/tasks/scheduler'
import { postgresTaskStore, taskRuns } from '~/server/tasks/store'
import {
  DELIVER_EVERY_MS,
  INDEX_EVERY_MS,
  POLL_EVERY_MS,
  SWEEP_EVERY_MS,
  startTasks,
  TASKS,
  TRANSCRIBE_EVERY_MS,
} from '~/server/tasks/tasks'
import { createUser } from '~/server/users'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'

afterAll(async () => {
  await closeDb()
})
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const taskNamed = (name: string) => {
  const task = TASKS.find((t) => t.name === name)
  if (!task) throw new Error(`no task named ${name}`)
  return task
}
const run = (name: string) => runTask(taskNamed(name), postgresTaskStore(getDb(), getLockDb()), getDb())

describe('the tasks', () => {
  it('sweep every hour, check due feeds every 2 minutes, index older books every 10 minutes, send webhooks and start transcribing every minute', () => {
    expect(TASKS.map((task) => [task.name, task.everyMs])).toEqual([
      ['sweeps', SWEEP_EVERY_MS],
      ['feeds', POLL_EVERY_MS],
      ['search index', INDEX_EVERY_MS],
      ['webhooks', DELIVER_EVERY_MS],
      ['transcripts', TRANSCRIBE_EVERY_MS],
    ])
    expect([SWEEP_EVERY_MS, POLL_EVERY_MS, INDEX_EVERY_MS]).toEqual([60 * 60 * 1000, 2 * 60 * 1000, 10 * 60 * 1000])
    expect([DELIVER_EVERY_MS, TRANSCRIBE_EVERY_MS]).toEqual([60 * 1000, 60 * 1000])
  })

  it('export their intervals, and their last successes as task_runs records them, once they start', async () => {
    resetMetrics()
    await raw`insert into task_runs (name, last_succeeded_at, runs) values ('sweeps', '2026-12-10T10:00:00Z', 1)`
    try {
      expect(startTasks()).toBe(true)
      const text = await metricsText()
      expect(text).toContain('folio_task_interval_seconds{task="sweeps"} 3600')
      expect(text).toContain('folio_task_interval_seconds{task="feeds"} 120')
      expect(text).toContain('folio_task_last_success_timestamp_seconds{task="sweeps"} 1796896800')
      expect(text).not.toContain('folio_task_last_success_timestamp_seconds{task="feeds"}')
    } finally {
      stopScheduler()
    }
  })
})

describe('the sweeps task', () => {
  it('removes an expired session and a 400-day-old audit event with no sign-in, and keeps the live ones', async () => {
    const user = await createUser(getDb(), 'reader', 'hash', 'member')
    await raw`
      insert into sessions (token_hash, user_id, expires_at, last_seen_at)
      values (${Buffer.alloc(32, 1)}, ${user.id}, now() - interval '1 day', now() - interval '2 days'),
        (${Buffer.alloc(32, 2)}, ${user.id}, now() + interval '1 day', now())`
    await raw`
      insert into audit_events (event, at, detail)
      values ('logout', now() - interval '400 days', '{"age": "old"}'), ('logout', now() - interval '10 days', '{"age": "kept"}')`
    expect(await run('sweeps')).toBe('succeeded')
    expect((await raw`select 1 from sessions`).count).toBe(1)
    expect((await raw<{ age: string }[]>`select detail->>'age' as age from audit_events`).map((r) => r.age)).toEqual([
      'kept',
    ])
    expect((await taskRuns(getDb())).map((r) => [r.name, r.runs, r.failures])).toEqual([['sweeps', 1, 0]])
  })

  it('removes speech counts past 31 days and email links past 7 days, for a reader who never comes back', async () => {
    const user = await createUser(getDb(), 'gone-quiet', 'hash', 'member')
    await raw`
      insert into speech_usage (user_id, minute, characters, other_characters, requests)
      values (${user.id}, date_trunc('minute', now() - interval '40 days'), 100, 0, 1),
        (${user.id}, date_trunc('minute', now() - interval '2 days'), 50, 0, 1)`
    await raw`
      insert into email_tokens (token_hash, user_id, purpose, email, created_at, expires_at)
      values (${Buffer.alloc(32, 3)}, ${user.id}, 'verify', 'old@example.com', now() - interval '8 days',
          now() - interval '7 days'),
        (${Buffer.alloc(32, 4)}, ${user.id}, 'verify', 'new@example.com', now() - interval '1 hour', now() + interval '1 day')`
    expect(await run('sweeps')).toBe('succeeded')
    expect((await raw<{ characters: number }[]>`select characters from speech_usage`).map((r) => r.characters)).toEqual(
      [50],
    )
    expect((await raw<{ email: string }[]>`select email from email_tokens`).map((r) => r.email)).toEqual([
      'new@example.com',
    ])
  })

  it('still runs every other sweep when one fails, then fails naming it', async () => {
    await raw`
      insert into audit_events (event, at, detail) values ('logout', now() - interval '400 days', '{}')`
    await raw`alter table signup_tokens rename to signup_tokens_away`
    try {
      expect(await run('sweeps')).toBe('failed')
    } finally {
      await raw`alter table signup_tokens_away rename to signup_tokens`
    }
    expect((await raw`select 1 from audit_events where event = 'logout'`).count).toBe(0)
    const [sweeps] = await taskRuns(getDb())
    expect(sweeps?.failures).toBe(1)
    expect(sweeps?.lastError).toContain('could not sweep sign-up links')
    expect(sweeps?.lastError).toContain('signup_tokens')
  })
})

describe('the feeds task', () => {
  it('checks the due feeds, and records the run when there are none', async () => {
    expect(await run('feeds')).toBe('succeeded')
    expect((await taskRuns(getDb())).map((r) => [r.name, r.runs])).toEqual([['feeds', 1]])
  })
})

describe('the search index task', () => {
  it('indexes the pages of a book stored before full-text search', async () => {
    const reader = await createUser(getDb(), 'older-reader', 'hash', 'member')
    const bookId = await readyEbook(raw, reader.id, { pages: [['<p>Self-reliance.</p>']] })
    expect(await run('search index')).toBe('succeeded')
    expect(await raw`select body from user_book_pages where book_id = ${bookId}`).toEqual([{ body: 'Self-reliance.' }])
    expect((await taskRuns(getDb())).map((r) => [r.name, r.runs])).toEqual([['search index', 1]])
  })
})
