import { beforeEach, describe, expect, it, vi } from 'vitest'
import { handleCspReport, resetCspReportPacing } from '~/server/csp-report'
import { fromAddress } from '../../support/server/requests'

const ORIGIN = 'https://books.example'

function report(body: string, type = 'application/csp-report', ip = '203.0.113.7'): Request {
  return fromAddress(
    new Request(`${ORIGIN}/csp-report`, { method: 'POST', headers: { 'content-type': type }, body }),
    ip,
  )
}

const LEGACY = JSON.stringify({
  'csp-report': {
    'document-uri': `${ORIGIN}/read/a-book/2?token=folio_at_secret`,
    'effective-directive': 'script-src-elem',
    'violated-directive': 'script-src-elem',
    'blocked-uri': 'inline',
    'source-file': `${ORIGIN}/assets/app-1234.js`,
    'line-number': 12,
    disposition: 'report',
  },
})

let lines: string[]
beforeEach(() => {
  resetCspReportPacing()
  vi.stubEnv('LOG_FORMAT', 'json')
  lines = []
  vi.spyOn(console, 'warn').mockImplementation((line: unknown) => {
    lines.push(String(line))
  })
})

/** The fields of each logged line, without its time. */
const logged = () =>
  lines.map((line) => {
    const { time: _, ...fields } = JSON.parse(line) as Record<string, unknown>
    return fields
  })

describe('handleCspReport', () => {
  it('logs one line for a report in the older application/csp-report shape, and answers 204', async () => {
    const response = await handleCspReport(report(LEGACY))
    expect(response.status).toBe(204)
    expect(logged()).toEqual([
      {
        level: 'warn',
        event: 'csp-report',
        disposition: 'report',
        directive: 'script-src-elem',
        blocked: 'inline',
        document: '/read/a-book/2',
        source: '/assets/app-1234.js:12',
      },
    ])
  })

  it('logs each csp-violation in a Reporting API batch, and nothing for other kinds of report', async () => {
    const batch = JSON.stringify([
      {
        type: 'csp-violation',
        url: `${ORIGIN}/library`,
        body: {
          documentURL: `${ORIGIN}/library`,
          effectiveDirective: 'img-src',
          blockedURL: 'https://pictures.example/cover.jpg?key=sk-ant-api03-abcdefghijklmnop',
          disposition: 'enforce',
        },
      },
      { type: 'deprecation', url: `${ORIGIN}/library`, body: { id: 'x' } },
    ])
    const response = await handleCspReport(report(batch, 'application/reports+json'))
    expect(response.status).toBe(204)
    expect(logged()).toEqual([
      {
        level: 'warn',
        event: 'csp-report',
        disposition: 'enforce',
        directive: 'img-src',
        blocked: 'https://pictures.example/cover.jpg',
        document: '/library',
      },
    ])
  })

  it('keeps queries, keys and tokens out of the log', async () => {
    const body = JSON.stringify({
      'csp-report': {
        'document-uri': `${ORIGIN}/library?token=abc`,
        'effective-directive': 'connect-src',
        'blocked-uri': 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz',
      },
    })
    await handleCspReport(report(body))
    expect(lines.join('\n')).not.toMatch(/token=abc|abcdefghijklmnopqrstuvwxyz/)
  })

  it('logs at most 5 violations from one batch, each counted against the address’s 20 a minute', async () => {
    const one = { type: 'csp-violation', body: { effectiveDirective: 'img-src', documentURL: `${ORIGIN}/library` } }
    const batch = JSON.stringify(Array.from({ length: 50 }, () => one))
    expect((await handleCspReport(report(batch, 'application/reports+json'))).status).toBe(204)
    expect(lines).toHaveLength(5)
    for (let i = 0; i < 3; i++) await handleCspReport(report(batch, 'application/reports+json'))
    expect(lines).toHaveLength(20)
    expect((await handleCspReport(report(batch, 'application/reports+json'))).status).toBe(429)
    expect(lines).toHaveLength(20)
  })

  it('refuses a body over 8 KiB with 413', async () => {
    const response = await handleCspReport(report(JSON.stringify({ 'csp-report': { pad: 'x'.repeat(8192) } })))
    expect(response.status).toBe(413)
    expect(lines).toEqual([])
  })

  it('refuses another type of body with 415, and a body that isn’t JSON with 400', async () => {
    expect((await handleCspReport(report(LEGACY, 'text/plain'))).status).toBe(415)
    expect((await handleCspReport(report('{not json'))).status).toBe(400)
    expect(lines).toEqual([])
  })

  it('takes 20 reports a minute from one address, then answers 429 without logging', async () => {
    for (let i = 0; i < 20; i++) expect((await handleCspReport(report(LEGACY))).status).toBe(204)
    expect((await handleCspReport(report(LEGACY))).status).toBe(429)
    expect(lines).toHaveLength(20)
    expect((await handleCspReport(report(LEGACY, 'application/csp-report', '198.51.100.9'))).status).toBe(204)
  })

  it('takes reports from the same address again once the minute has passed', async () => {
    const start = Date.now()
    for (let i = 0; i < 20; i++) await handleCspReport(report(LEGACY), start)
    expect((await handleCspReport(report(LEGACY), start + 61_000)).status).toBe(204)
  })
})
