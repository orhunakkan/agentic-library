import OpenAI from 'openai'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  countedFetch,
  countTaskRun,
  measureRequest,
  metricsText,
  resetMetrics,
  routeIdOf,
  watchTasks,
} from '~/server/metrics'

beforeEach(() => {
  resetMetrics()
})

/** The lines of the scrape that start with `name`, as Prometheus reads them. */
const lines = async (name: string) => (await metricsText()).split('\n').filter((line) => line.startsWith(name))

const ok = async () => ({ response: new Response('ok') })

describe('measureRequest', () => {
  it('counts each request by method, route and status, and times it by method and route', async () => {
    await measureRequest('GET', '/read/$book/$part/{-$n}', ok)
    await measureRequest('GET', '/read/$book/$part/{-$n}', ok)
    await measureRequest('POST', '/login', async () => ({ response: new Response(null, { status: 303 }) }))
    expect(await lines('http_requests_total')).toEqual([
      'http_requests_total{method="GET",route="/read/$book/$part/{-$n}",status="200"} 2',
      'http_requests_total{method="POST",route="/login",status="303"} 1',
    ])
    expect(await lines('http_request_duration_seconds_count')).toEqual([
      'http_request_duration_seconds_count{method="GET",route="/read/$book/$part/{-$n}"} 2',
      'http_request_duration_seconds_count{method="POST",route="/login"} 1',
    ])
  })

  it('counts a handler that throws as a 500 and passes the error on', async () => {
    const failure = new Error('boom')
    await expect(
      measureRequest('GET', '/library', async () => {
        throw failure
      }),
    ).rejects.toBe(failure)
    expect(await lines('http_requests_total')).toEqual([
      'http_requests_total{method="GET",route="/library",status="500"} 1',
    ])
  })

  it('names a method it doesn’t know OTHER, so a client can’t add series', async () => {
    await measureRequest('BREW', '/library', ok)
    expect(await lines('http_requests_total')).toEqual([
      'http_requests_total{method="OTHER",route="/library",status="200"} 1',
    ])
  })
})

describe('routeIdOf', () => {
  const router = (found: { id: string } | undefined) => ({
    getMatchedRoutes: vi.fn((_pathname: string) => [[], {}, found] as const),
  })

  it('is the route the router matches, never the path', () => {
    expect(routeIdOf(router({ id: '/read/$book/$part/{-$n}' }), '/read/u-1/c1')).toBe('/read/$book/$part/{-$n}')
  })

  it('is unmatched for a path no route matches', () => {
    expect(routeIdOf(router(undefined), '/no/such/page')).toBe('unmatched')
  })

  it('puts every server function under one route, without asking the router', () => {
    const matcher = router(undefined)
    expect(routeIdOf(matcher, '/_serverFn/eyJmaWxlIjoiYSJ9')).toBe('/_serverFn')
    expect(matcher.getMatchedRoutes).not.toHaveBeenCalled()
  })
})

describe('countedFetch', () => {
  const answering = (status: number) => vi.fn(async () => new Response(null, { status }))

  it.each([
    [200, 'ok'],
    [429, 'rate_limited'],
    [401, 'auth'],
    [403, 'auth'],
    [500, 'error'],
    [400, 'error'],
  ] as const)('counts a %i as %s', async (status, outcome) => {
    const response = await countedFetch('anthropic', answering(status))('https://api.example/v1/messages')
    expect(response.status).toBe(status)
    expect(await lines('folio_ai_requests_total')).toEqual([
      `folio_ai_requests_total{provider="anthropic",outcome="${outcome}"} 1`,
    ])
  })

  it('counts a call that never got an answer as an error, and one the reader stopped as cancelled', async () => {
    const unreachable = countedFetch('openai', async () => {
      throw new TypeError('fetch failed')
    })
    await expect(unreachable('https://api.example')).rejects.toThrow('fetch failed')
    const stopped = countedFetch('endpoint', async () => {
      throw new DOMException('stopped', 'AbortError')
    })
    await expect(stopped('https://api.example')).rejects.toThrow('stopped')
    expect(await lines('folio_ai_requests_total')).toEqual([
      'folio_ai_requests_total{provider="openai",outcome="error"} 1',
      'folio_ai_requests_total{provider="endpoint",outcome="cancelled"} 1',
    ])
  })

  it('passes the request on unchanged', async () => {
    const doFetch = answering(200)
    const init = { method: 'POST', body: '{}' }
    await countedFetch('openai', doFetch)('https://api.example/v1/responses', init)
    expect(doFetch).toHaveBeenCalledWith('https://api.example/v1/responses', init)
  })

  it('counts one request when the OpenAI SDK sends a file, not its check of the fetch before it', async () => {
    const doFetch = vi.fn(async (_input: string | URL | Request) => Response.json({ text: 'Once.' }))
    const client = new OpenAI({
      apiKey: 'sk-test',
      baseURL: 'https://api.example/v1',
      fetch: countedFetch('openai', doFetch),
    })
    await client.audio.transcriptions.create({ model: 'gpt-transcribe', file: new File(['x'], 'piece.mp3') })
    expect(doFetch.mock.calls.map(([input]) => String(input))).toEqual(['https://api.example/v1/audio/transcriptions'])
    expect(await lines('folio_ai_requests_total')).toEqual([
      'folio_ai_requests_total{provider="openai",outcome="ok"} 1',
    ])
  })

  it('uses the global fetch when given none, looked up at each call', async () => {
    const stub = answering(200)
    vi.stubGlobal('fetch', stub)
    await countedFetch('anthropic')('https://api.example')
    expect(stub).toHaveBeenCalledOnce()
  })
})

describe('the scheduled tasks’ metrics', () => {
  it('count each run by its outcome', async () => {
    countTaskRun('sweeps', 'succeeded')
    countTaskRun('sweeps', 'failed')
    countTaskRun('sweeps', 'failed')
    expect(await lines('folio_task_runs_total')).toEqual([
      'folio_task_runs_total{task="sweeps",outcome="succeeded"} 1',
      'folio_task_runs_total{task="sweeps",outcome="failed"} 2',
    ])
  })

  it('give each task’s interval, and its last success as read when scraped', async () => {
    let succeeded = new Date('2026-12-10T10:00:00Z')
    watchTasks(
      [
        { name: 'sweeps', everyMs: 60 * 60 * 1000 },
        { name: 'feeds', everyMs: 2 * 60 * 1000 },
      ],
      async () => [
        { name: 'sweeps', lastSucceededAt: succeeded },
        { name: 'feeds', lastSucceededAt: null },
        { name: 'gone', lastSucceededAt: succeeded },
      ],
    )
    expect(await lines('folio_task_interval_seconds')).toEqual([
      'folio_task_interval_seconds{task="sweeps"} 3600',
      'folio_task_interval_seconds{task="feeds"} 120',
    ])
    expect(await lines('folio_task_last_success_timestamp_seconds')).toEqual([
      'folio_task_last_success_timestamp_seconds{task="sweeps"} 1796896800',
    ])
    succeeded = new Date('2026-12-10T11:00:00Z')
    expect(await lines('folio_task_last_success_timestamp_seconds')).toEqual([
      'folio_task_last_success_timestamp_seconds{task="sweeps"} 1796900400',
    ])
  })

  it('leave out the last successes when they can’t be read, and still answer the rest', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    watchTasks([{ name: 'sweeps', everyMs: 1000 }], async () => {
      throw new Error('database down')
    })
    expect(await lines('folio_task_last_success_timestamp_seconds')).toEqual([])
    expect(await lines('folio_task_interval_seconds')).toEqual(['folio_task_interval_seconds{task="sweeps"} 1'])
  })
})

describe('metricsText', () => {
  it('includes the process’s own metrics: memory, CPU, event-loop lag and garbage collection', async () => {
    const text = await metricsText()
    for (const name of [
      'process_resident_memory_bytes',
      'process_cpu_seconds_total',
      'nodejs_eventloop_lag_seconds',
      'nodejs_gc_duration_seconds',
    ])
      expect(text).toContain(`# TYPE ${name} `)
  })
})
