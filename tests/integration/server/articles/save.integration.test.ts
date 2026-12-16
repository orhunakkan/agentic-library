import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, vi } from 'vitest'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

vi.mock('~/server/articles/summary', () => ({ scheduleSummary: vi.fn() }))
vi.mock('~/server/webhooks/schedule', () => ({ nudgeWebhooks: vi.fn() }))

import { resetPacing } from '~/server/articles/pacing'
import { type SaveContext, saveArticleFor } from '~/server/articles/save'
import { closeDb, getDb } from '~/server/db'

/** Saving as the public API asks for it is `api/v1/articles.integration.test.ts`'s; here, what a direct caller is told. */

let server: Server
let port = 0

/** A site that takes every request and answers none. */
beforeAll(async () => {
  server = createServer(() => {})
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await closeDb()
})

beforeEach(() => resetPacing())

const context = (): SaveContext => ({
  ip: '203.0.113.5',
  via: 'mcp',
  web: {
    resolve: async () => [{ address: '93.184.216.34', family: 4 }],
    connect: () => ({ address: '127.0.0.1', family: 4, port }),
  },
})

const PROSE = `<p>${'Words of the quiet article. '.repeat(40)}</p>`

describe('saveArticleFor', () => {
  it('answers data: the article made, the one already there, and a refusal', async () => {
    const reader = await newReader(getDb())
    const input = { url: 'http://news.example/a', html: PROSE }
    const made = await saveArticleFor(getDb(), reader.id, input, context())
    expect(made).toEqual({ id: expect.any(String), created: true, picturesLeftOut: 0 })
    expect(await saveArticleFor(getDb(), reader.id, input, context())).toEqual({ ...made, created: false })
    const [event] = await raw`select host(ip) as ip, detail from audit_events where event = 'article.saved'`
    expect(event).toMatchObject({ ip: '203.0.113.5', detail: { via: 'mcp' } })
    expect(await saveArticleFor(getDb(), reader.id, { url: 'nonsense' }, context())).toEqual({
      error: 'invalid',
      reason: 'private_host',
    })
    expect(
      await saveArticleFor(getDb(), reader.id, { ...input, url: 'http://news.example/b', title: ' ' }, context()),
    ).toEqual({ error: 'invalid' })
  })

  it('saves without the pictures that haven’t come by its deadline', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(200))
    const reader = await newReader(getDb())
    const pictures = ['a', 'b', 'c'].map((name) => `<img src="/${name}.png">${PROSE}`).join('')
    const started = performance.now()
    const made = await saveArticleFor(
      getDb(),
      reader.id,
      { url: 'http://news.example/a', html: `${PROSE}${pictures}` },
      context(),
    )
    expect(made).toMatchObject({ created: true, picturesLeftOut: 3 })
    expect(performance.now() - started).toBeLessThan(5_000)
    /** The third was never asked for: its turn came after the deadline. */
    const [counted] = await raw`select count(*)::int as n from pace_events where pacer = 'article-picture'`
    expect(counted?.n).toBe(2)
  })

  it('doesn’t wait past its deadline for the name of a picture’s site, which no signal can stop', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(200))
    const reader = await newReader(getDb())
    const { web, ...rest } = context()
    const never = { ...rest, web: { ...web, resolve: () => new Promise<never>(() => {}) } }
    const html = `${PROSE}<img src="http://dead.example/a.png">${PROSE}`
    const made = await saveArticleFor(getDb(), reader.id, { url: 'http://news.example/a', html }, never)
    expect(made).toMatchObject({ created: true, picturesLeftOut: 1 })
  })
})
