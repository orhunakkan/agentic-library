import { afterAll, describe, expect } from 'vitest'
import { ACTIVITY_PAGE_SIZE, type AuditQuery, listAuditEvents } from '~/server/activity/store'
import { closeDb } from '~/server/db'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

/** Adds an event at a fixed time, so the order and the ranges below don't depend on the clock. */
async function event(
  name: string,
  at: string,
  { userId = null, ip = null, detail = {} }: { userId?: number | null; ip?: string | null; detail?: object } = {},
) {
  await raw`insert into audit_events (user_id, event, ip, at, detail)
    values (${userId}, ${name}, ${ip}, ${at}::timestamptz, ${raw.json(detail as never)})`
}

const events = async (query: AuditQuery, limit?: number) =>
  (await listAuditEvents(raw, query, limit)).rows.map((row) => row.event)

describe('listAuditEvents', () => {
  it('lists events newest first, with the account’s name, the IP and the detail', async () => {
    const ada = await testUser(raw, 'ada', null)
    await event('login.succeeded', '2026-12-01T10:00:00Z', {
      userId: ada.id,
      ip: '203.0.113.7',
      detail: { via: 'password' },
    })
    await event('signup.requested', '2026-12-02T10:00:00Z', { ip: '2001:db8::1' })
    const { rows, next } = await listAuditEvents(raw, {})
    expect(rows).toEqual([
      {
        id: expect.any(String),
        at: '2026-12-02T10:00:00.000000Z',
        userId: null,
        username: null,
        event: 'signup.requested',
        ip: '2001:db8::1',
        detail: {},
      },
      {
        id: expect.any(String),
        at: '2026-12-01T10:00:00.000000Z',
        userId: ada.id,
        username: 'ada',
        event: 'login.succeeded',
        ip: '203.0.113.7',
        detail: { via: 'password' },
      },
    ])
    expect(next).toBeNull()
  })

  it('keeps an event whose account was deleted, without a name', async () => {
    const gone = await testUser(raw, 'gone', null)
    await event('logout', '2026-12-01T10:00:00Z', { userId: gone.id })
    await raw`delete from users where id = ${gone.id}`
    expect((await listAuditEvents(raw, {})).rows).toMatchObject([{ event: 'logout', userId: null, username: null }])
  })

  it('narrows to one account', async () => {
    const ada = await testUser(raw, 'ada', null)
    const bob = await testUser(raw, 'bob', null)
    await event('login.succeeded', '2026-12-01T10:00:00Z', { userId: ada.id })
    await event('login.failed', '2026-12-01T11:00:00Z', { userId: bob.id })
    expect(await events({ userId: ada.id })).toEqual(['login.succeeded'])
  })

  it('narrows to one event, or to every event that starts with a prefix', async () => {
    await event('login.succeeded', '2026-12-01T10:00:00Z')
    await event('login.failed', '2026-12-01T11:00:00Z')
    await event('logout', '2026-12-01T12:00:00Z')
    expect(await events({ event: 'login.failed' })).toEqual(['login.failed'])
    expect(await events({ eventPrefix: 'login.' })).toEqual(['login.failed', 'login.succeeded'])
  })

  it('takes the prefix as text, not as a LIKE pattern', async () => {
    await event('api_key.saved', '2026-12-01T10:00:00Z')
    await event('apiXkey.saved', '2026-12-01T11:00:00Z')
    expect(await events({ eventPrefix: 'api_key.' })).toEqual(['api_key.saved'])
  })

  it('narrows to one IP address, or to a range of them', async () => {
    await event('login.failed', '2026-12-01T10:00:00Z', { ip: '203.0.113.7' })
    await event('login.failed', '2026-12-01T11:00:00Z', { ip: '203.0.113.9' })
    await event('login.failed', '2026-12-01T12:00:00Z', { ip: '198.51.100.1' })
    await event('logout', '2026-12-01T13:00:00Z')
    expect((await listAuditEvents(raw, { ip: '203.0.113.7' })).rows.map((row) => row.ip)).toEqual(['203.0.113.7'])
    expect((await listAuditEvents(raw, { ip: '203.0.113.0/24' })).rows.map((row) => row.ip)).toEqual([
      '203.0.113.9',
      '203.0.113.7',
    ])
  })

  it('narrows to a time range, from its start up to but not including its end', async () => {
    await event('login.failed', '2026-11-30T23:59:59Z')
    await event('login.succeeded', '2026-12-01T00:00:00Z')
    await event('logout', '2026-12-01T23:59:59Z')
    await event('sessions.revoked', '2026-12-02T00:00:00Z')
    const range = { since: new Date('2026-12-01T00:00:00Z'), until: new Date('2026-12-02T00:00:00Z') }
    expect(await events(range)).toEqual(['logout', 'login.succeeded'])
    expect(await events({ since: range.since })).toEqual(['sessions.revoked', 'logout', 'login.succeeded'])
    expect(await events({ until: range.until })).toEqual(['logout', 'login.succeeded', 'login.failed'])
  })

  it('combines filters', async () => {
    const ada = await testUser(raw, 'ada', null)
    await event('login.failed', '2026-12-01T10:00:00Z', { userId: ada.id, ip: '203.0.113.7' })
    await event('login.failed', '2026-12-01T11:00:00Z', { userId: ada.id, ip: '198.51.100.1' })
    await event('login.succeeded', '2026-12-01T12:00:00Z', { userId: ada.id, ip: '203.0.113.7' })
    expect(await events({ userId: ada.id, event: 'login.failed', ip: '203.0.113.7' })).toEqual(['login.failed'])
  })

  it('pages newest first by a cursor, without repeating or skipping events that share a time', async () => {
    for (let i = 0; i < 5; i++) await event(`e${i}`, '2026-12-01T10:00:00.123456Z')
    await event('older', '2026-12-01T10:00:00.123455Z')
    const first = await listAuditEvents(raw, {}, 4)
    expect(first.rows).toHaveLength(4)
    expect(first.next).toEqual({ at: '2026-12-01T10:00:00.123456Z', id: first.rows[3]?.id })
    const second = await listAuditEvents(raw, { after: first.next }, 4)
    expect(second.next).toBeNull()
    const all = [...first.rows, ...second.rows].map((row) => row.event)
    expect(all).toEqual(['e4', 'e3', 'e2', 'e1', 'e0', 'older'])
  })

  it('answers a page of 100 by default', async () => {
    await raw`insert into audit_events (event, at)
      select 'logout', '2026-12-01T00:00:00Z'::timestamptz + n * interval '1 second' from generate_series(1, 101) n`
    const { rows, next } = await listAuditEvents(raw, {})
    expect(ACTIVITY_PAGE_SIZE).toBe(100)
    expect(rows).toHaveLength(100)
    expect(next).not.toBeNull()
  })
})
