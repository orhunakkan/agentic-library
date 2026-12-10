import { beforeEach, describe, expect, it, vi } from 'vitest'
import { log } from '~/server/log'
import { logError } from '~/server/redact'

const KEY = 'sk-ant-api03-AbC_dEf-1234567890abcdefghijklmnop'
/** Built here, as other tests build theirs, so no token-shaped literal reaches the secrets scan. */
const TOKEN = `folio_at_${'t0K'.repeat(14)}`

/** What each console method was given, one string per call. */
function captured() {
  const lines: Record<'log' | 'warn' | 'error', string[]> = { log: [], warn: [], error: [] }
  for (const method of ['log', 'warn', 'error'] as const)
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines[method].push(args.map(String).join(' '))
    })
  return lines
}

describe('log, in JSON', () => {
  beforeEach(() => {
    vi.stubEnv('LOG_FORMAT', 'json')
  })

  it('writes one JSON object a line, with the time, the level and the event first', () => {
    const lines = captured()
    log.info('feeds.polled', { feeds: 3, ok: true })
    expect(lines.log).toHaveLength(1)
    const line = JSON.parse(lines.log[0] ?? '') as Record<string, unknown>
    expect(Object.keys(line).slice(0, 3)).toEqual(['time', 'level', 'event'])
    expect(line).toMatchObject({ level: 'info', event: 'feeds.polled', feeds: 3, ok: true })
    expect(new Date(String(line.time)).toISOString()).toBe(line.time)
  })

  it('sends info to stdout, and warn and error to stderr', () => {
    const lines = captured()
    log.info('a')
    log.warn('b')
    log.error('c')
    expect([lines.log.length, lines.warn.length, lines.error.length]).toEqual([1, 1, 1])
    expect(JSON.parse(lines.warn[0] ?? '')).toMatchObject({ level: 'warn', event: 'b' })
    expect(JSON.parse(lines.error[0] ?? '')).toMatchObject({ level: 'error', event: 'c' })
  })

  it('redacts every string, nested ones too, and the event', () => {
    const lines = captured()
    log.warn(`checking ${KEY}`, { url: `/library?token=${TOKEN}`, nested: { list: [KEY] } })
    expect(lines.warn[0]).not.toContain('1234567890abcdefghijklmnop')
    expect(lines.warn[0]).not.toContain('t0Kt0Kt0K')
    expect(JSON.parse(lines.warn[0] ?? '')).toMatchObject({ nested: { list: ['sk-ant-[redacted]'] } })
  })

  it('keeps a field from replacing the time, the level or the event', () => {
    const lines = captured()
    log.info('real', { time: 'then', level: 'error', event: 'fake' })
    expect(JSON.parse(lines.log[0] ?? '')).toMatchObject({ level: 'info', event: 'real' })
    expect(JSON.parse(lines.log[0] ?? '').time).not.toBe('then')
  })

  it('logs an error whose stack holds a key and a token without either', () => {
    const lines = captured()
    const error = new Error(`upstream refused ${KEY}`)
    error.stack = `Error: upstream refused ${KEY}\n    at call (/srv/app.js:1:1) with ${TOKEN}`
    logError('ask', error)
    expect(lines.error).toHaveLength(1)
    const line = JSON.parse(lines.error[0] ?? '') as Record<string, unknown>
    expect(line).toMatchObject({ level: 'error', event: 'ask' })
    expect(String(line.error)).toContain('upstream refused')
    expect(lines.error[0]).not.toContain('1234567890abcdefghijklmnop')
    expect(lines.error[0]).not.toContain('t0Kt0Kt0K')
  })
})

describe('log, in text', () => {
  beforeEach(() => {
    vi.stubEnv('LOG_FORMAT', 'text')
  })

  it('writes the event in brackets and the fields after it, for reading in a terminal', () => {
    const lines = captured()
    log.warn('csp-report', { directive: 'img-src', count: 2 })
    expect(lines.warn).toEqual(['[csp-report] directive="img-src" count=2'])
  })

  it('writes an error’s stack after its context, as logError always has', () => {
    const lines = captured()
    const error = new Error('broke')
    error.stack = 'Error: broke\n    at here'
    logError('healthz', error)
    expect(lines.error).toEqual(['[healthz] Error: broke\n    at here'])
  })

  it('falls back to text when LOG_FORMAT holds something it can’t read', () => {
    vi.stubEnv('LOG_FORMAT', 'pretty')
    const lines = captured()
    log.info('started')
    expect(lines.log).toEqual(['[started]'])
  })
})
