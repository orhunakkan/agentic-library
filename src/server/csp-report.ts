import '@tanstack/react-start/server-only'
import { readCapped } from './json-body.ts'
import { log } from './log.ts'
import { CSP_REPORT_LIMIT, nextAllowedAt } from './rate-limit.ts'
import { clientIp } from './security.ts'

/**
 * `POST /csp-report`: where browsers send what the page's Content-Security-Policy found (`security-headers.ts`), in
 * the older `application/csp-report` shape or as a Reporting API batch. Each violation is logged as one `csp-report`
 * line, its addresses without query strings, and through `redact()` like every log field, so a token in an address
 * never reaches the log. Nothing is stored.
 */

const MAX_BYTES = 8 * 1024
/** The most violations one report logs: a Reporting API batch can hold hundreds. */
const MAX_PER_REPORT = 5
const ADDRESSES_MAX = 10_000
/** The most of any one field the log keeps. */
const FIELD_MAX = 200
const TYPES = /^application\/(csp-report|reports\+json)\b/i

/**
 * Recent report times per address, in memory: losing them on a restart only lets a few more lines through.
 * Two processes: kept per process on purpose. Two processes log at most twice as many lines, and in Postgres anyone
 * could make the database write.
 */
const recent = new Map<string, number[]>()

export function resetCspReportPacing(): void {
  recent.clear()
}

/** Counts one logged line, or one empty report, from `address`; false when it has had its 20 this minute. */
function take(address: string, now: number): boolean {
  const times = (recent.get(address) ?? []).filter((t) => t > now - CSP_REPORT_LIMIT.windowMs)
  const allowed = !nextAllowedAt(
    times.map((t) => new Date(t)),
    CSP_REPORT_LIMIT,
    new Date(now),
  )
  if (allowed) times.push(now)
  recent.delete(address)
  recent.set(address, times)
  while (recent.size > ADDRESSES_MAX) recent.delete(recent.keys().next().value as string)
  return allowed
}

interface Violation {
  disposition: unknown
  directive: unknown
  blocked: unknown
  document: unknown
  source: unknown
  line: unknown
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The violations in a body of either shape; anything else in it is ignored. */
function violationsIn(body: unknown): Violation[] {
  if (isRecord(body) && isRecord(body['csp-report'])) {
    const old = body['csp-report']
    return [
      {
        disposition: old.disposition,
        directive: old['effective-directive'] ?? old['violated-directive'],
        blocked: old['blocked-uri'],
        document: old['document-uri'],
        source: old['source-file'],
        line: old['line-number'],
      },
    ]
  }
  if (!Array.isArray(body)) return []
  return body.flatMap((entry) =>
    isRecord(entry) && entry.type === 'csp-violation' && isRecord(entry.body)
      ? [
          {
            disposition: entry.body.disposition,
            directive: entry.body.effectiveDirective,
            blocked: entry.body.blockedURL,
            document: entry.body.documentURL,
            source: entry.body.sourceFile,
            line: entry.body.lineNumber,
          },
        ]
      : [],
  )
}

/** A field as text, cut short: an address without its query or fragment, or a word such as `inline`. */
function clean(value: unknown, pathOnly = false): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const text = String(value)
  const url = URL.parse(text)
  const shown =
    url && /^https?:$/.test(url.protocol) ? (pathOnly ? url.pathname : `${url.origin}${url.pathname}`) : text
  return shown.slice(0, FIELD_MAX).replace(/\s+/g, ' ')
}

function fieldsOf(violation: Violation): Record<string, string | undefined> {
  const source = clean(violation.source, true)
  const line = clean(violation.line)
  return {
    disposition: clean(violation.disposition),
    directive: clean(violation.directive),
    blocked: clean(violation.blocked),
    document: clean(violation.document, true),
    source: source && line ? `${source}:${line}` : source,
  }
}

export async function handleCspReport(request: Request, now = Date.now()): Promise<Response> {
  if (!TYPES.test(request.headers.get('content-type') ?? '')) return new Response(null, { status: 415 })
  const bytes = await readCapped(request, MAX_BYTES)
  if (!bytes) return new Response(null, { status: 413 })
  let body: unknown
  try {
    body = JSON.parse(bytes.toString('utf8'))
  } catch {
    return new Response(null, { status: 400 })
  }
  const address = clientIp(request.headers, (request as Request & { ip?: string }).ip) ?? 'unknown'
  const violations = violationsIn(body).slice(0, MAX_PER_REPORT)
  /** Each line logged counts against the address's limit, so a batch can't write more lines than single reports. */
  let logged = 0
  for (const violation of violations) {
    if (!take(address, now)) break
    log.warn('csp-report', fieldsOf(violation))
    logged++
  }
  if (logged === 0 && (violations.length > 0 || !take(address, now))) return new Response(null, { status: 429 })
  return new Response(null, { status: 204 })
}
