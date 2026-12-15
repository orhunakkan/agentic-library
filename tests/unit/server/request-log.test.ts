import { beforeEach, describe, expect, it, vi } from 'vitest'
import { log } from '~/server/log'
import { currentRequestId, noteRequestUser } from '~/server/request-context'
import { logRequest, requestIdFrom } from '~/server/request-log'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

let lines: Record<string, unknown>[]
beforeEach(() => {
  vi.stubEnv('LOG_FORMAT', 'json')
  lines = []
  for (const method of ['log', 'warn', 'error'] as const)
    vi.spyOn(console, method).mockImplementation((line: unknown) => {
      lines.push(JSON.parse(String(line)) as Record<string, unknown>)
    })
})

const get = (path: string, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:3000${path}`, { headers })

describe('requestIdFrom', () => {
  it('keeps an id of 1 to 64 letters, digits and dashes', () => {
    expect(requestIdFrom('abc-123')).toBe('abc-123')
    expect(requestIdFrom('a'.repeat(64))).toBe('a'.repeat(64))
  })

  it('makes a new one for a missing, too long or otherwise strange id', () => {
    for (const given of [null, '', 'a'.repeat(65), 'has space', 'semi;colon', 'ünï'])
      expect(requestIdFrom(given)).toMatch(UUID)
  })
})

describe('logRequest', () => {
  it('sets the request id on the response, keeping a valid one the request brought', async () => {
    const result = await logRequest(get('/library', { 'x-request-id': 'reader-report-7' }), async () => ({
      response: new Response('ok'),
    }))
    expect(result.response.headers.get('x-request-id')).toBe('reader-report-7')
  })

  it('replaces an id that is too long or has a space', async () => {
    for (const given of ['a'.repeat(65), 'two words']) {
      const result = await logRequest(get('/library', { 'x-request-id': given }), async () => ({
        response: new Response('ok'),
      }))
      expect(result.response.headers.get('x-request-id')).toMatch(UUID)
    }
  })

  it('logs one line for the request, its path without the query, which can carry tokens', async () => {
    /** Not letters a random request id, in hexadecimal, could hold by chance. */
    await logRequest(get('/library?token=sign-in-link'), async () => ({
      response: new Response('ok', { status: 201 }),
    }))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ level: 'info', event: 'request', method: 'GET', path: '/library', status: 201 })
    expect(typeof lines[0]?.ms).toBe('number')
    expect(JSON.stringify(lines)).not.toContain('sign-in-link')
  })

  it('puts the request id on every line logged while it is served, and on its own line', async () => {
    const result = await logRequest(get('/library'), async () => {
      log.warn('inside')
      expect(currentRequestId()).toMatch(UUID)
      return { response: new Response('ok') }
    })
    const id = result.response.headers.get('x-request-id')
    expect(lines.map((line) => [line.event, line.requestId])).toEqual([
      ['inside', id],
      ['request', id],
    ])
  })

  it('adds the signed-in reader’s id once their session is found', async () => {
    await logRequest(get('/account'), async () => {
      noteRequestUser(42)
      return { response: new Response('ok') }
    })
    expect(lines[0]).toMatchObject({ event: 'request', userId: 42 })
  })

  it('logs nothing for health checks and static files', async () => {
    for (const path of ['/healthz', '/assets/app-1234.js', '/favicon.svg', '/run-code/pyodide.asm.wasm'])
      await logRequest(get(path), async () => ({ response: new Response('ok') }))
    expect(lines).toEqual([])
  })

  it('logs a request whose handler throws as a 500, and passes the error on', async () => {
    await expect(
      logRequest(get('/library'), async () => {
        throw new Error('down')
      }),
    ).rejects.toThrow('down')
    expect(lines.at(-1)).toMatchObject({ event: 'request', status: 500 })
  })

  it('copies a response whose headers can’t be changed to give it the id', async () => {
    const result = await logRequest(get('/logout'), async () => ({
      response: Response.redirect('http://localhost:3000/', 303),
    }))
    expect(result.response.status).toBe(303)
    expect(result.response.headers.get('x-request-id')).toMatch(UUID)
  })

  it('has no request id outside a request', () => {
    expect(currentRequestId()).toBeUndefined()
    noteRequestUser(1)
    log.info('outside')
    expect(lines[0]).not.toHaveProperty('requestId')
  })
})
