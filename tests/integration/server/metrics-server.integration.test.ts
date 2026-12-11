import { createServer } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetMetrics } from '~/server/metrics'
import { startMetricsServer } from '~/server/metrics-server'
import { measureAppRequest } from '~/server/request-metrics'

/** The metrics listener on a free port, scraped over HTTP as Prometheus does. */
let server: Awaited<ReturnType<typeof startMetricsServer>>
let base: string

beforeAll(async () => {
  server = startMetricsServer({ port: 0, host: '127.0.0.1' })
  await server.ready()
  base = (server.url ?? '').replace(/\/$/, '')
})
afterAll(async () => {
  await server?.close(true)
})
beforeEach(() => {
  resetMetrics()
})

/** Serves `path` as the app's request middleware does, labelled with the route the app's own router matches. */
const serve = (path: string, status = 200) =>
  measureAppRequest('GET', path, async () => ({ response: new Response(null, { status }) }))

const scrape = async () => (await fetch(`${base}/metrics`)).text()

describe('the metrics listener', () => {
  it('listens on the host it was given', () => {
    expect(new URL(server.url ?? '').hostname).toBe('127.0.0.1')
  })

  it('counts two books’ pages in one series, labelled with the route id, never the path', async () => {
    await serve('/read/u-1/1')
    await serve('/read/u-2/1')
    const text = await scrape()
    expect(text).toContain('http_requests_total{method="GET",route="/read/$book/$part/{-$n}",status="200"} 2')
    expect(text).toContain('http_request_duration_seconds_count{method="GET",route="/read/$book/$part/{-$n}"} 2')
    expect(text).not.toContain('u-1')
    expect(text).not.toContain('u-2')
  })

  it('labels a path no route matches unmatched', async () => {
    await serve('/no/such/page', 404)
    expect(await scrape()).toContain('http_requests_total{method="GET",route="unmatched",status="404"} 1')
  })

  it('answers in Prometheus’s text format', async () => {
    const response = await fetch(`${base}/metrics`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toMatch(/^text\/plain; version=0\.0\.4/)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('answers nothing but GET /metrics', async () => {
    expect((await fetch(`${base}/`)).status).toBe(404)
    expect((await fetch(`${base}/metrics/x`)).status).toBe(404)
    expect((await fetch(`${base}/metrics`, { method: 'POST' })).status).toBe(405)
  })
})

describe('a metrics listener that can’t listen', () => {
  it('says so in the log, naming the host and port, and the site carries on', async () => {
    const holder = createServer()
    await new Promise<void>((resolve) => holder.listen(0, '127.0.0.1', resolve))
    const address = holder.address()
    const port = typeof address === 'object' && address ? address.port : 0
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const refused = startMetricsServer({ port, host: '127.0.0.1' })
      await expect(refused.ready()).rejects.toThrow()
      const line = logged.mock.calls
        .map((call) => String(call[0]))
        .find((text) => text.includes('metrics could not listen'))
      expect(line).toContain(`127.0.0.1:${port}`)
      expect(line).toContain('EADDRINUSE')
    } finally {
      await new Promise((resolve) => holder.close(resolve))
    }
  })
})
