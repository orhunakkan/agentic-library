import type * as SentryNode from '@sentry/node'
import { redact } from './redact.ts'
import { requestContext } from './request-context.ts'

/**
 * Optional reporting of server errors to a Sentry-compatible tracker, such as a self-hosted GlitchTip, when
 * ERROR_REPORTING_DSN is set. `@sentry/node` is imported only then, so with it unset nothing is loaded and nothing is
 * sent. Only what `logError` logs is sent, with every default integration off: no request bodies, no reader content,
 * no breadcrumbs from the console or HTTP, no local variables, no tracing. Each error carries its request id and path
 * as tags, and its message and any breadcrumb go through `redact()` first.
 */

type Sentry = typeof SentryNode
type ErrorEvent = SentryNode.ErrorEvent

/**
 * The started SDK, kept on a global symbol rather than in this module: `scripts/serve.ts` starts reporting with Node's
 * copy of this file, while `logError` runs in the built app's copy, a different module with state of its own.
 */
interface Reporting {
  sentry: Sentry | null
  starting: Promise<boolean> | null
}
export const REPORTING_KEY = Symbol.for('folio.error-reporting')
/**
 * The error reporter, on `globalThis` so the server and the app's copy of this module share it. Two processes: safe,
 * as each process reports its own errors.
 */
const store = globalThis as unknown as Record<symbol, Reporting | undefined>
const state: Reporting = store[REPORTING_KEY] ?? { sentry: null, starting: null }
store[REPORTING_KEY] = state

export const errorReportingLoaded = (): boolean => state.sentry !== null

/**
 * An event made safe to send: its message, exceptions, breadcrumbs and tags redacted, and dropped outright the extra
 * data the SDK keeps of a thrown object that isn't an Error (which can hold anything) and the machine's name.
 */
export function redactEvent(event: ErrorEvent): ErrorEvent {
  delete event.extra
  delete event.server_name
  if (event.tags)
    event.tags = Object.fromEntries(
      Object.entries(event.tags).map(([name, value]) => [name, typeof value === 'string' ? redact(value) : value]),
    )
  if (event.message) event.message = redact(event.message)
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) exception.value = redact(exception.value)
    if (exception.type) exception.type = redact(exception.type)
  }
  for (const breadcrumb of event.breadcrumbs ?? [])
    if (breadcrumb.message) breadcrumb.message = redact(breadcrumb.message)
  return event
}

/** Starts reporting to `dsn`, once a process; false when there is no DSN, which loads nothing. */
export function startErrorReporting(dsn: string | null): Promise<boolean> {
  if (!dsn) return Promise.resolve(state.sentry !== null)
  state.starting ??= import('@sentry/node').then((module) => {
    module.init({
      dsn,
      /** Version 11's form of sendDefaultPii: false, and more: no user, cookies, headers, bodies or queries. */
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        stackFrameVariables: false,
        frameContextLines: 0,
        databaseQueryData: false,
        queues: false,
        graphQL: { document: false, variables: false },
        genAI: { inputs: false, outputs: false },
        mcp: { inputs: false, outputs: false },
      },
      includeLocalVariables: false,
      includeServerName: false,
      tracesSampleRate: 0,
      defaultIntegrations: false,
      sendClientReports: false,
      beforeSend: redactEvent,
      beforeBreadcrumb: (breadcrumb) =>
        breadcrumb.message ? { ...breadcrumb, message: redact(breadcrumb.message) } : breadcrumb,
    })
    state.sentry = module
    return true
  })
  return state.starting
}

/** Sends an error `logError` logged, tagged with the request it happened in; nothing when reporting is off. */
export function reportError(context: string, error: unknown): void {
  const { sentry } = state
  if (!sentry) return
  const request = requestContext.getStore()
  sentry.withScope((scope) => {
    scope.setTag('context', redact(context))
    if (request?.requestId) scope.setTag('requestId', request.requestId)
    if (request?.path) scope.setTag('path', redact(request.path))
    sentry.captureException(error)
  })
}

/** Waits for the errors reported so far to be sent, at most `ms`. */
export async function flushErrorReports(ms = 2000): Promise<void> {
  await state.sentry?.flush(ms)
}
