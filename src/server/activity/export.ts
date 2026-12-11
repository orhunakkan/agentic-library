import '@tanstack/react-start/server-only'
import { ACTIVITY_EXPORT_MAX, parseActivityFilter } from '../../shared/activity/filter.ts'
import { csvFile, csvRow } from '../../shared/lib/csv.ts'
import { can } from '../../shared/permissions.ts'
import { recordEvent } from '../audit.ts'
import { attachment, noStoreText, requestIp, sessionForRequest, toSignIn } from '../auth.ts'
import { getDb, isDatabaseConfigured } from '../db.ts'
import { logError } from '../redact.ts'
import { auditQueryFor, zoneOf } from './page.ts'
import { listAuditEvents } from './store.ts'

const COLUMNS = ['time', 'account', 'event', 'ip', 'detail']
const NOT_AN_IP = 'That isn’t an IP address or a range such as 203.0.113.0/24.'
const FAILED = 'Something went wrong. Try again in a few minutes.'

/**
 * `/account/activity.csv`: the events the Activity page's filter matches, newest first, up to `ACTIVITY_EXPORT_MAX`,
 * from the newest whatever page the link was on. The columns are the page's: the time in UTC, the account's name, the
 * event, the IP and the detail as JSON. Each download is recorded as `activity.exported`, with its filter.
 */
export async function handleActivityExport(request: Request): Promise<Response> {
  const session = isDatabaseConfigured() ? await sessionForRequest(request) : null
  if (!session) return toSignIn('/account/activity')
  if (!can(session.role, 'activity.view')) return noStoreText(404, 'Not found')
  try {
    const db = getDb()
    const { after: _, ...filter } = parseActivityFilter(Object.fromEntries(new URL(request.url).searchParams))
    const narrowed = await auditQueryFor(db, filter, await zoneOf(db, session.userId))
    if ('problem' in narrowed && narrowed.problem === 'ip') return noStoreText(400, NOT_AN_IP)
    const { rows, next } =
      'query' in narrowed ? await listAuditEvents(db, narrowed.query, ACTIVITY_EXPORT_MAX) : { rows: [], next: null }
    const lines = [csvRow(COLUMNS)]
    for (const row of rows) {
      lines.push(
        csvRow([
          new Date(row.at).toISOString(),
          row.username ?? '',
          row.event,
          row.ip ?? '',
          JSON.stringify(row.detail),
        ]),
      )
    }
    await recordEvent(db, 'activity.exported', {
      userId: session.userId,
      ip: requestIp(request),
      detail: { filter, rows: rows.length, ...(next ? { capped: true } : {}) },
    })
    const day = new Date().toISOString().slice(0, 10)
    return attachment(csvFile(lines), `folio-activity-${day}.csv`, 'text/csv; charset=utf-8')
  } catch (error) {
    logError('activity export', error)
    return noStoreText(500, FAILED)
  }
}
