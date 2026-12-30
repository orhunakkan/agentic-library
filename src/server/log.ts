import { reportError } from './error-reporting.ts'
import { describeError, redact } from './redact.ts'
import { currentRequestId } from './request-context.ts'

/**
 * The server's log: one line per event, as a JSON object (`{ time, level, event, ...fields }`) for the journal or
 * `docker logs` to filter, or as `[event] field=value` text for a terminal. A line written while a request is served
 * carries its `requestId` (`request-log.ts`). LOG_FORMAT chooses, read on each line so a
 * test can change it; the default is JSON in production and text otherwise. Lines go through `console`, info to
 * stdout and warnings and errors to stderr, and every string in them through `redact()` first.
 */

export type LogFormat = 'json' | 'text'
type Level = 'info' | 'warn' | 'error'
export type LogFields = Record<string, unknown>

/** LOG_FORMAT as `src/server/config.ts` checks it at start: json or text, any case. */
export function parseLogFormat(env: Record<string, string | undefined>): LogFormat | null {
  const text = env.LOG_FORMAT?.trim().toLowerCase()
  if (!text) return env.NODE_ENV === 'production' ? 'json' : 'text'
  return text === 'json' || text === 'text' ? text : null
}

/** The format for this line; a value the config would refuse falls back to the default rather than lose the line. */
function format(): LogFormat {
  return parseLogFormat(process.env) ?? parseLogFormat({ NODE_ENV: process.env.NODE_ENV }) ?? 'text'
}

/** Nested values deeper than this are written as `…`, so a cycle or a huge object can't stall a log line. */
const MAX_DEPTH = 5

/** A field's value made safe to write: strings redacted, errors described, and objects and arrays walked. */
function clean(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return redact(value)
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value
  if (value instanceof Error) return describeError(value)
  if (depth >= MAX_DEPTH) return '…'
  if (Array.isArray(value)) return value.map((item) => clean(item, depth + 1))
  if (typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item, depth + 1)]))
  return value === undefined ? undefined : redact(String(value))
}

const RESERVED = new Set(['time', 'level', 'event', 'requestId'])

function formatLogLine(
  logFormat: LogFormat,
  level: Level,
  name: string,
  extra: Record<string, unknown>,
  requestId: string | undefined,
): string {
  if (logFormat === 'json') {
    return JSON.stringify({
      time: new Date().toISOString(),
      level,
      event: name,
      ...(requestId ? { requestId } : {}),
      ...extra,
    })
  }
  const { error, ...rest } = extra
  const parts = Object.entries(rest).map(([key, value]) => `${key}=${JSON.stringify(value)}`)
  return [`[${name}]`, ...(error === undefined ? [] : [String(error)]), ...parts].join(' ')
}

function write(level: Level, event: string, fields: LogFields = {}): void {
  const extra = Object.fromEntries(
    Object.entries(fields)
      .filter(([key, value]) => !RESERVED.has(key) && value !== undefined)
      .map(([key, value]) => [key, clean(value)]),
  )
  const line = formatLogLine(format(), level, redact(event), extra, currentRequestId())
  if (level === 'info') console.log(line)
  else if (level === 'warn') console.warn(line)
  else console.error(line)
}

export const log = {
  info: (event: string, fields?: LogFields) => write('info', event, fields),
  warn: (event: string, fields?: LogFields) => write('warn', event, fields),
  error: (event: string, fields?: LogFields) => write('error', event, fields),
}

/**
 * Logs a failure under `context`, with the error's redacted stack and causes, and sends it to the error tracker when
 * ERROR_REPORTING_DSN turned one on (`error-reporting.ts`).
 */
export function logError(context: string, error: unknown): void {
  log.error(context, { error: describeError(error) })
  reportError(context, error)
}
