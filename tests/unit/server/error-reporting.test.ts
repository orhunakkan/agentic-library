import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  errorReportingLoaded,
  flushErrorReports,
  REPORTING_KEY,
  redactEvent,
  startErrorReporting,
} from '~/server/error-reporting'
import { logError } from '~/server/redact'
import { requestContext } from '~/server/request-context'
import { type ErrorTrackerStub, startErrorTrackerStub } from '../../stubs/error-tracker-stub'

const KEY = 'sk-ant-api03-AbC_dEf-1234567890abcdefghijklmnop'

describe('error reporting, with no DSN', () => {
  it('never loads @sentry/node, and logging an error sends nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    /** Fresh copies of the modules and their shared state, as the file's other tests turn reporting on. */
    const store = globalThis as unknown as Record<symbol, unknown>
    const kept = store[REPORTING_KEY]
    delete store[REPORTING_KEY]
    vi.resetModules()
    try {
      const reporting = await import('~/server/error-reporting')
      const redact = await import('~/server/redact')
      expect(await reporting.startErrorReporting(null)).toBe(false)
      redact.logError('ask', new Error('down'))
      expect(reporting.errorReportingLoaded()).toBe(false)
    } finally {
      store[REPORTING_KEY] = kept
    }
  })
})

describe('error reporting, with a DSN', () => {
  let tracker: ErrorTrackerStub

  beforeAll(async () => {
    tracker = await startErrorTrackerStub()
    expect(await startErrorReporting(tracker.dsn)).toBe(true)
  })
  afterAll(() => tracker.close())

  it('sends a logged error to the tracker, tagged with the request id and the path, with the key redacted', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error(`Anthropic refused ${KEY}`)
    requestContext.run({ requestId: 'reader-report-7', path: '/read/a-book/2' }, () => logError('ask', error))
    await flushErrorReports()

    expect(errorReportingLoaded()).toBe(true)
    const sent = tracker.envelopes.join('\n')
    expect(sent).toContain('Anthropic refused')
    expect(sent).toContain('"requestId":"reader-report-7"')
    expect(sent).toContain('"path":"/read/a-book/2"')
    expect(sent).not.toContain('1234567890abcdefghijklmnop')
  })

  it('reports from another copy of the module too, as the built app’s copy is not the one scripts/serve.ts starts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.resetModules()
    const bundled = await import('~/server/error-reporting')
    const context = await import('~/server/request-context')
    const before = tracker.envelopes.length
    context.requestContext.run({ requestId: 'from-the-bundle', path: '/library' }, () =>
      bundled.reportError('feeds', new Error('feed down')),
    )
    await bundled.flushErrorReports()
    expect(bundled.errorReportingLoaded()).toBe(true)
    expect(tracker.envelopes.slice(before).join('\n')).toContain('"requestId":"from-the-bundle"')
  })

  it('starts once, however often it is asked', async () => {
    expect(await startErrorReporting(tracker.dsn)).toBe(true)
  })
})

describe('redactEvent', () => {
  it('drops the extra data the SDK keeps of a thrown object that isn’t an Error, which can hold anything', () => {
    const event = redactEvent({ type: undefined, extra: { __serialized__: { token: KEY } } })
    expect(event.extra).toBeUndefined()
  })

  it('redacts the tags and the machine’s name', () => {
    const event = redactEvent({
      type: undefined,
      tags: { path: `/library?token=${KEY}`, requestId: 'abc' },
      server_name: 'folio-prod',
    })
    expect(JSON.stringify(event)).not.toContain('1234567890abcdefghijklmnop')
    expect(event.tags?.requestId).toBe('abc')
    expect(event.server_name).toBeUndefined()
  })
})
