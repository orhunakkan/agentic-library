import { afterAll, describe, expect } from 'vitest'
import { activityPage } from '~/server/activity/page'
import { closeDb } from '~/server/db'
import type { SessionUser } from '~/server/sessions'
import type { Role } from '~/server/users'
import type { ActivityFilter } from '~/shared/activity/filter'
import { it, raw } from '../../../support/server/db-test'
import { testUser } from '../../../support/server/users'

afterAll(async () => {
  await closeDb()
})

async function viewer(role: Role, timeZone: string | null = null): Promise<SessionUser> {
  const user = await testUser(raw, `viewer-${role}`, null, role)
  await raw`update users set time_zone = ${timeZone} where id = ${user.id}`
  return { userId: user.id, username: user.username, role, expiresAt: new Date(), locale: null }
}

async function event(name: string, at: string, { userId = null as number | null, ip = null as string | null } = {}) {
  await raw`insert into audit_events (user_id, event, ip, at, detail)
    values (${userId}, ${name}, ${ip}, ${at}::timestamptz, ${raw.json({ via: 'password' })})`
}

const shown = async (session: SessionUser, filter: ActivityFilter) =>
  (await activityPage(session, filter))?.events.map((e) => e.event)

describe('activityPage', () => {
  it('is null for a member, who may not see it', async () => {
    await event('logout', '2026-12-01T10:00:00Z')
    expect(await activityPage(await viewer('member'), {})).toBeNull()
  })

  it('shows an admin and an auditor each event with its account, IP and detail as pairs', async () => {
    const ada = await testUser(raw, 'ada', null)
    await event('login.succeeded', '2026-12-01T10:00:00Z', { userId: ada.id, ip: '203.0.113.7' })
    for (const role of ['admin', 'auditor'] as const) {
      const page = await activityPage(await viewer(role, 'Europe/Istanbul'), {})
      expect(page).toEqual({
        filter: {},
        timeZone: 'Europe/Istanbul',
        events: [
          {
            id: expect.any(String),
            at: '2026-12-01T10:00:00.000Z',
            username: 'ada',
            event: 'login.succeeded',
            ip: '203.0.113.7',
            detail: [['via', 'password']],
          },
        ],
        next: null,
        problem: null,
      })
      await raw`delete from users where username like 'viewer-%'`
    }
  })

  it('narrows to an account by its name, and shows nothing for a name no account has', async () => {
    const admin = await viewer('admin')
    const ada = await testUser(raw, 'ada', null)
    await event('login.succeeded', '2026-12-01T10:00:00Z', { userId: ada.id })
    await event('login.failed', '2026-12-01T11:00:00Z')
    expect(await shown(admin, { user: 'ada' })).toEqual(['login.succeeded'])
    expect(await shown(admin, { user: 'nobody' })).toEqual([])
  })

  it('narrows to an event, or to a group of them by its prefix', async () => {
    const admin = await viewer('admin')
    await event('login.succeeded', '2026-12-01T10:00:00Z')
    await event('login.failed', '2026-12-01T11:00:00Z')
    await event('logout', '2026-12-01T12:00:00Z')
    expect(await shown(admin, { event: 'logout' })).toEqual(['logout'])
    expect(await shown(admin, { event: 'login.' })).toEqual(['login.failed', 'login.succeeded'])
  })

  it('narrows to an IP address or range, and says when the IP isn’t one, showing nothing', async () => {
    const admin = await viewer('admin')
    await event('login.failed', '2026-12-01T10:00:00Z', { ip: '203.0.113.7' })
    await event('login.failed', '2026-12-01T11:00:00Z', { ip: '198.51.100.1' })
    expect(await shown(admin, { ip: '203.0.113.0/24' })).toEqual(['login.failed'])
    const page = await activityPage(admin, { ip: 'not-an-ip' })
    expect(page?.problem).toBe('ip')
    expect(page?.events).toEqual([])
  })

  it('reads the days in the viewer’s time zone, the last day included', async () => {
    const admin = await viewer('admin', 'America/New_York')
    await event('too-early', '2026-12-01T04:59:59Z')
    await event('first', '2026-12-01T05:00:00Z')
    await event('last', '2026-12-03T04:59:59Z')
    await event('too-late', '2026-12-03T05:00:00Z')
    expect(await shown(admin, { from: '2026-12-01', to: '2026-12-02' })).toEqual(['last', 'first'])
  })

  it('reads the days in UTC for a viewer with no time zone', async () => {
    const admin = await viewer('admin')
    await event('before', '2026-11-30T23:59:59Z')
    await event('on', '2026-12-01T00:00:00Z')
    expect(await shown(admin, { from: '2026-12-01' })).toEqual(['on'])
  })

  it('pages through every event with the cursor it answers, and starts again for one it never wrote', async () => {
    const admin = await viewer('admin')
    await raw`insert into audit_events (event, at)
      select 'e' || n, '2026-12-01T00:00:00Z'::timestamptz + n * interval '1 second' from generate_series(1, 150) n`
    const first = await activityPage(admin, {})
    expect(first?.events).toHaveLength(100)
    expect(first?.events[0]?.event).toBe('e150')
    const second = await activityPage(admin, { after: first?.next ?? undefined })
    expect(second?.events.map((e) => e.event)).toEqual(Array.from({ length: 50 }, (_, i) => `e${50 - i}`))
    expect(second?.next).toBeNull()
    expect((await activityPage(admin, { after: 'bm9wZQ' }))?.events[0]?.event).toBe('e150')
  })
})
