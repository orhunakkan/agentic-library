import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startServer } from '../../../scripts/serve.ts'

/**
 * The production server, started on a free port with a stand-in for the built app and a folder of client files, so a
 * page and a static file are fetched over HTTP the way a browser gets them.
 */
let clientDir: string
let server: Awaited<ReturnType<typeof startServer>>
let base: string

beforeAll(async () => {
  clientDir = mkdtempSync(join(tmpdir(), 'folio-serve-'))
  mkdirSync(join(clientDir, 'assets'))
  writeFileSync(join(clientDir, 'assets', 'app-1234.js'), 'console.log("hello")')
  mkdirSync(join(clientDir, 'run-code'))
  writeFileSync(join(clientDir, 'run-code', 'engine.wasm'), 'wasm')
  server = await startServer({
    port: 0,
    clientDir,
    entry: { fetch: () => new Response('<!doctype html><p>Library</p>', { headers: { 'content-type': 'text/html' } }) },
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

  it('serves the static file itself, not the app', async () => {
    expect(await (await fetch(`${base}/assets/app-1234.js`)).text()).toBe('console.log("hello")')
  })
})
