import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { MAX_MESSAGE_BYTES } from '~/server/mail-in/receive'
import { CHUNK_BYTES } from '~/shared/audiobooks/limits'
import { MAX_CHAPTER_REQUEST_BYTES } from '~/shared/import/limits'
import { NOTE_REQUEST_MAX_BYTES } from '~/shared/notes/limits'
import { MAX_REQUEST_BODY_BYTES, startServer } from '../../../scripts/serve.ts'

/**
 * The production server, started on a free port with a stand-in for the built app and a folder of client files, so a
 * page and a static file are fetched over HTTP the way a browser gets them.
 */
let clientDir: string
let server: Awaited<ReturnType<typeof startServer>>
let base: string

/**
 * The built app's stand-in: the socket's address at /whoami; a page for a GET; for a POST, the size of the body it
 * read, or 413 when it couldn't.
 */
async function standInApp(request: Request): Promise<Response> {
  const pathname = new URL(request.url).pathname
  if (pathname === '/whoami')
    return new Response(String((request as Request & { ip?: string }).ip), {
      headers: { 'content-type': 'text/plain' },
    })
  if (pathname.startsWith('/assets/')) return new Response('Not found', { status: 404 })
  if (request.method !== 'POST')
    return new Response('<!doctype html><p>Library</p>', { headers: { 'content-type': 'text/html' } })
  const size = await request.arrayBuffer().then(
    (body) => body.byteLength,
    () => null,
  )
  return new Response(String(size), { status: size === null ? 413 : 200 })
}

beforeAll(async () => {
  clientDir = mkdtempSync(join(tmpdir(), 'folio-serve-'))
  mkdirSync(join(clientDir, 'assets'))
  writeFileSync(join(clientDir, 'assets', 'app-1234.js'), 'console.log("hello")')
  mkdirSync(join(clientDir, 'run-code'))
  writeFileSync(join(clientDir, 'run-code', 'engine.wasm'), 'wasm')
  server = await startServer({
    port: 0,
    clientDir,
    entry: { fetch: standInApp },
  })
  await server.ready()
  base = (server.url ?? '').replace(/\/$/, '')
})

afterAll(async () => {
  await server?.close(true)
  rmSync(clientDir, { recursive: true, force: true })
})

describe('the production server’s security headers', () => {
  it.each(['/library', '/assets/app-1234.js'])('sends them on %s', async (path) => {
    const response = await fetch(`${base}${path}`)
    expect(response.status).toBe(200)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('x-frame-options')).toBe('DENY')
    expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
    expect(response.headers.get('permissions-policy')).toContain('camera=()')
    expect(response.headers.get('cross-origin-opener-policy')).toBe('same-origin')
  })

  it('keeps its own type and cache headers for the run-code files, over the ones guessed from the name', async () => {
    const response = await fetch(`${base}/run-code/engine.wasm`)
    expect(response.headers.get('content-type')).toBe('application/wasm')
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(response.headers.get('x-frame-options')).toBe('DENY')
  })

  it('gives a static file a request id too, echoing a good one', async () => {
    const asked = await fetch(`${base}/assets/app-1234.js`, { headers: { 'x-request-id': 'reader-report-7' } })
    expect(asked.headers.get('x-request-id')).toBe('reader-report-7')
    const fresh = await fetch(`${base}/assets/app-1234.js`)
    expect(fresh.headers.get('x-request-id')).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('serves the static file itself, not the app, with an immutable cache header', async () => {
    const response = await fetch(`${base}/assets/app-1234.js`)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(await response.text()).toBe('console.log("hello")')
  })

  it('never marks a missing /assets/* 404 response as immutable', async () => {
    const response = await fetch(`${base}/assets/does-not-exist.js`)
    expect(response.status).toBe(404)
    const cacheControl = response.headers.get('cache-control') ?? ''
    expect(cacheControl).not.toContain('immutable')
    expect(cacheControl).not.toContain('31536000')
  })
})

/** A port nothing listens on now, found by listening on port 0 and letting it go. */
async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const address = probe.address()
  await new Promise((resolve) => probe.close(resolve))
  if (!address || typeof address === 'string') throw new Error('no port')
  return address.port
}

describe('the production server’s client address (#157)', () => {
  it('hands the app the socket’s address, which requestIp trusts X-Real-IP by', async () => {
    const response = await fetch(`${base}/whoami`, { headers: { 'x-real-ip': '203.0.113.7' } })
    expect(await response.text()).toMatch(/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/)
  })
})

describe('the production server’s body limit (#158)', () => {
  it('sits above the largest body Folio takes: mail to its addresses, then notes, uploads and chapters', () => {
    for (const largest of [MAX_MESSAGE_BYTES, NOTE_REQUEST_MAX_BYTES, CHUNK_BYTES, MAX_CHAPTER_REQUEST_BYTES])
      expect(MAX_REQUEST_BODY_BYTES).toBeGreaterThan(largest)
    expect(MAX_REQUEST_BODY_BYTES).toBe(32 * 1024 * 1024)
  })

  it('lets the app read a body up to it, and no further', async () => {
    const fits = await fetch(`${base}/mail/in`, { method: 'POST', body: new Uint8Array(MAX_REQUEST_BODY_BYTES) })
    expect([fits.status, await fits.text()]).toEqual([200, String(MAX_REQUEST_BODY_BYTES)])
    const over = await fetch(`${base}/mail/in`, { method: 'POST', body: new Uint8Array(MAX_REQUEST_BODY_BYTES + 1) })
    expect(over.status).toBe(413)
  })
})

describe('the production server’s metrics', () => {
  it('are never on the site’s port: /metrics there is 404, whatever the app would answer', async () => {
    const response = await fetch(`${base}/metrics`)
    expect(response.status).toBe(404)
    expect(await response.text()).not.toContain('Library')
  })

  it('have no listener while METRICS_PORT is unset', () => {
    expect(server.metrics).toBeNull()
  })

  it('are served on METRICS_HOST:METRICS_PORT when METRICS_PORT is set', async () => {
    const port = await freePort()
    vi.stubEnv('METRICS_PORT', String(port))
    const withMetrics = await startServer({ port: 0, clientDir, entry: { fetch: () => new Response('app') } })
    try {
      await withMetrics.ready()
      await withMetrics.metrics?.ready()
      const response = await fetch(`http://127.0.0.1:${port}/metrics`)
      expect(response.status).toBe(200)
      expect(await response.text()).toContain('# TYPE http_requests_total counter')
      expect(new URL(withMetrics.metrics?.url ?? '').hostname).toBe('127.0.0.1')
    } finally {
      await withMetrics.close(true)
    }
    await expect(fetch(`http://127.0.0.1:${port}/metrics`)).rejects.toThrow()
  })
})
