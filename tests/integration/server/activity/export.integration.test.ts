import { afterAll, describe, expect } from 'vitest'
import { handleActivityExport } from '~/server/activity/export'
import { closeDb, getDb } from '~/server/db'
import type { Role } from '~/server/users'
import { ACTIVITY_EXPORT_MAX } from '~/shared/activity/filter'
import { apiReader, get } from '../../../support/server/api'
import { it, raw } from '../../../support/server/db-test'

afterAll(async () => {
  await closeDb()
})

async function signedIn(role: Role) {
  const reader = await apiReader()
  await getDb()`update users set role = ${role} where id = ${reader.user.id}`
  return reader
}

const download = (cookie: string | undefined, query = '') =>
  handleActivityExport(get(`/account/activity.csv${query}`, { cookie }))

/** The CSV's rows as fields, without the byte order mark, the quotes or the line ends. */
const rowsOf = (csv: string) =>
  csv
    .replace(/^﻿/, '')
    .split('\r\n')
    .filter(Boolean)
    .map((line) => line.slice(1, -1).split('","'))

const exports = () => raw<{ user_id: string; detail: unknown }[]>`
  select user_id, detail from audit_events where event = 'activity.exported'`

describe('the Activity download', () => {
  it('sends a signed-out visitor to sign in', async () => {
    const response = await download(undefined)
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toContain('next=%2Faccount%2Factivity')
  })

  it('is 404 for a member, and records nothing', async () => {
    const member = await signedIn('member')
    expect((await download(member.cookie)).status).toBe(404)
    expect(await exports()).toEqual([])
  })

  it('sends the filtered events as CSV, with the page’s columns, newest first', async () => {
    const auditor = await signedIn('auditor')
    await raw`insert into audit_events (user_id, event, ip, at, detail) values
      (${auditor.user.id}, 'login.succeeded', '203.0.113.7', '2026-12-01T10:00:00Z', '{"via":"password"}'),
      (null, 'login.failed', null, '2026-12-01T11:00:00Z', '{"username":"=cmd()"}'),
      (null, 'logout', null, '2026-12-01T12:00:00Z', '{}')`
    const response = await download(auditor.cookie, '?event=login.&after=ignored')
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="folio-activity-\d{4}-\d\d-\d\d\.csv"$/,
    )
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(rowsOf(await response.text())).toEqual([
      ['time', 'account', 'event', 'ip', 'detail'],
      ['2026-12-01T11:00:00.000Z', '', 'login.failed', '', `{""username"":""=cmd()""}`],
      ['2026-12-01T10:00:00.000Z', auditor.user.username, 'login.succeeded', '203.0.113.7', '{""via"":""password""}'],
    ])
  })

  it('records each download, with the filter, as activity.exported', async () => {
    const admin = await signedIn('admin')
    await raw`insert into audit_events (event) values ('logout'), ('logout')`
    await download(admin.cookie, '?event=logout&from=2026-12-01')
    expect(await exports()).toEqual([
      { user_id: String(admin.user.id), detail: { filter: { event: 'logout', from: '2026-12-01' }, rows: 2 } },
    ])
  })

  it(`stops at ${ACTIVITY_EXPORT_MAX} events, the newest`, async () => {
    const admin = await signedIn('admin')
    await raw`insert into audit_events (event, at)
      select 'e' || n, '2026-01-01T00:00:00Z'::timestamptz + n * interval '1 second'
      from generate_series(1, ${ACTIVITY_EXPORT_MAX + 1}) n`
    const rows = rowsOf(await (await download(admin.cookie)).text())
    expect(rows).toHaveLength(ACTIVITY_EXPORT_MAX + 1)
    expect(rows[1]?.[2]).toBe(`e${ACTIVITY_EXPORT_MAX + 1}`)
    expect(rows.at(-1)?.[2]).toBe('e2')
    expect(await exports()).toMatchObject([{ detail: { rows: ACTIVITY_EXPORT_MAX, capped: true } }])
  })

  it('refuses an IP filter that isn’t one', async () => {
    const admin = await signedIn('admin')
    const response = await download(admin.cookie, '?ip=nope')
    expect(response.status).toBe(400)
    expect(await response.text()).toMatch(/isn’t an IP address/)
    expect(await exports()).toEqual([])
  })
})
