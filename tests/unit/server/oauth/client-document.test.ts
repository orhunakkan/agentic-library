import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as config from '~/server/config'
import { forgetClients, matchRedirect, readClient } from '~/server/oauth/client-document'
import { CLIENT_ID, REDIRECT_URI } from '../../../support/server/oauth'

const DOCUMENT = { client_id: CLIENT_ID, client_name: 'Claude', redirect_uris: [REDIRECT_URI] }

beforeEach(() => {
  forgetClients()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
})

/** A client whose document is whatever `answer` gives, and how often it was fetched. */
function served(answer: object | string | (() => Response | Promise<Response>)) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    if (typeof answer === 'function') return answer()
    return new Response(typeof answer === 'string' ? answer : JSON.stringify(answer), {
      headers: { 'content-type': 'application/json' },
    })
  })
  return { fetch, read: (clientId = CLIENT_ID) => readClient(clientId, { fetch }) }
}

describe('readClient', () => {
  it('reads the name and the addresses a document lists, over https, with no redirect followed', async () => {
    const { fetch, read } = served(DOCUMENT)
    expect(await read()).toEqual({ clientId: CLIENT_ID, name: 'Claude', redirectUris: [REDIRECT_URI] })
    expect(fetch.mock.calls[0]?.[0]).toBe(CLIENT_ID)
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({ redirect: 'manual', headers: { accept: 'application/json' } })
  })

  it('keeps a good document for five minutes, and a refused one not at all', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const good = served(DOCUMENT)
    await good.read()
    await good.read()
    expect(good.fetch).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1)
    await good.read()
    expect(good.fetch).toHaveBeenCalledTimes(2)
    const bad = served({ ...DOCUMENT, client_id: 'https://other.example/client' })
    const id = 'https://bad.example/client'
    expect(await bad.read(id)).toBeNull()
    expect(await bad.read(id)).toBeNull()
    expect(bad.fetch).toHaveBeenCalledTimes(2)
  })

  it('fetches nothing for an id that isn’t an https address of a document', async () => {
    const { fetch, read } = served(DOCUMENT)
    for (const id of [
      '',
      'claude',
      'http://claude.ai/client',
      'https://claude.ai',
      'https://claude.ai/',
      'https://claude.ai/client#part',
      'https://me:secret@claude.ai/client',
      'https://me@claude.ai/client',
      'https://claude.ai/a/../client',
      'https://claude.ai/./client',
      'https://claude.ai/a/%2e%2E/client',
      'https://claude.ai/a/..',
      'https://claude.ai/cli\nent',
      ` ${CLIENT_ID}`,
      `https://claude.ai/${'a'.repeat(500)}`,
    ])
      expect(await read(id), id).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('refuses a private address, whatever its document would say', async () => {
    for (const id of ['https://10.0.0.5/client', 'https://127.0.0.1/client', 'https://[::1]/client'])
      expect(await readClient(id), id).toBeNull()
  })

  it('refuses a document that isn’t its own, isn’t one, or can’t be had', async () => {
    const refused: [string, Parameters<typeof served>[0]][] = [
      ['another id', { ...DOCUMENT, client_id: `${CLIENT_ID}/` }],
      ['no id', { client_name: 'Claude', redirect_uris: [REDIRECT_URI] }],
      ['not JSON', '<html>'],
      ['not an object', [DOCUMENT]],
      ['too big', { ...DOCUMENT, padding: 'x'.repeat(5 * 1024) }],
      ['a redirect', () => new Response(null, { status: 302, headers: { location: 'https://claude.ai/other' } })],
      ['a file of someone’s, served as text', () => new Response(JSON.stringify(DOCUMENT))],
      ['missing', () => new Response(JSON.stringify(DOCUMENT), { status: 404 })],
      ['unreachable', () => Promise.reject(new TypeError('fetch failed'))],
    ]
    for (const [what, answer] of refused) expect(await served(answer).read(), what).toBeNull()
  })

  it('refuses a document with no name, no usable address, or a way to sign in that isn’t none', async () => {
    const refused: Record<string, unknown>[] = [
      { client_name: undefined },
      { client_name: ' ‮ ' },
      { client_name: 7 },
      { redirect_uris: undefined },
      { redirect_uris: [] },
      { redirect_uris: Array.from({ length: 21 }, (_, i) => `https://claude.ai/${i}`) },
      { redirect_uris: [REDIRECT_URI, 'http://claude.ai/callback'] },
      { redirect_uris: ['http://[::1]/callback'] },
      { redirect_uris: ['http://localhost.evil.example/callback'] },
      { redirect_uris: ['javascript:alert(1)'] },
      { redirect_uris: ['https://claude.ai/callback#part'] },
      { redirect_uris: ['https://me:secret@claude.ai/callback'] },
      { redirect_uris: ['nonsense'] },
      { redirect_uris: [7] },
      { client_secret: 'shh' },
      { token_endpoint_auth_method: 'private_key_jwt' },
    ]
    for (const change of refused)
      expect(await served({ ...DOCUMENT, ...change }).read(), JSON.stringify(change)).toBeNull()
    expect(await served({ ...DOCUMENT, token_endpoint_auth_method: 'none' }).read()).not.toBeNull()
  })

  it('cleans the name of anything that could pass for the page’s own words, and cuts it to 100 characters', async () => {
    const name = async (client_name: string) => {
      forgetClients()
      return (await served({ ...DOCUMENT, client_name }).read())?.name
    }
    expect(await name('  Clau\u0000de\n\n for ‮evil⁦ ')).toBe('Claude for evil')
    expect([...((await name('🐋'.repeat(150))) ?? '')]).toHaveLength(100)
    expect(await name('Cla\u3164ude\u115f\u00ad')).toBe('Claude')
    expect(await name(`e${'\u0301'.repeat(80)}vil`)).toBe(`\u00e9${'\u0301'.repeat(3)}vil`)
  })

  it('gives up on a document after five seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    await served(DOCUMENT).read()
    expect(timeout).toHaveBeenCalledWith(5_000)
  })

  it('fetches an http loopback document only when its host is listed in ARTICLE_TEST_HOSTS outside production', async () => {
    const server = createServer((req, res) => {
      if (req.url !== '/__stub/mcp-client.json') return void res.writeHead(404).end()
      const address = server.address() as AddressInfo
      const base = `http://127.0.0.1:${address.port}`
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          client_id: `${base}/__stub/mcp-client.json`,
          client_name: 'Stub MCP Client',
          redirect_uris: [`${base}/__stub/mcp-callback`],
          token_endpoint_auth_method: 'none',
        }),
      )
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = server.address() as AddressInfo
      const clientId = `http://127.0.0.1:${port}/__stub/mcp-client.json`
      const baseConfig = config.getConfig()
      const spy = vi.spyOn(config, 'getConfig').mockReturnValue({
        ...baseConfig,
        appOrigin: 'http://127.0.0.1:3000',
        articleTestHosts: [`127.0.0.1:${port}`, 'example.com:3100'],
      })
      try {
        expect(await readClient(clientId)).toEqual({
          clientId,
          name: 'Stub MCP Client',
          redirectUris: [`http://127.0.0.1:${port}/__stub/mcp-callback`],
        })
        expect(await readClient(`http://127.0.0.1:${port + 1}/__stub/mcp-client.json`)).toBeNull()

        /** Non-loopback http hosts are rejected even if injected into articleTestHosts. */
        const nonLoopbackId = 'http://example.com:3100/client.json'
        const nonLoopback = served({
          client_id: nonLoopbackId,
          client_name: 'Non-loopback',
          redirect_uris: [REDIRECT_URI],
        })
        expect(await nonLoopback.read(nonLoopbackId)).toBeNull()
        expect(nonLoopback.fetch).not.toHaveBeenCalled()

        /** Even configured loopback hosts are rejected when NODE_ENV=production. */
        forgetClients()
        vi.stubEnv('NODE_ENV', 'production')
        try {
          const prodLoopback = served({
            client_id: clientId,
            client_name: 'Stub MCP Client',
            redirect_uris: [`http://127.0.0.1:${port}/__stub/mcp-callback`],
          })
          expect(await prodLoopback.read(clientId)).toBeNull()
          expect(prodLoopback.fetch).not.toHaveBeenCalled()
        } finally {
          vi.unstubAllEnvs()
        }
      } finally {
        spy.mockRestore()
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})

describe('matchRedirect', () => {
  const registered = [REDIRECT_URI, 'http://localhost/callback', 'http://127.0.0.1/callback?x=1']

  it('takes a listed address exactly, and a loopback one on any port', () => {
    for (const good of [
      REDIRECT_URI,
      'http://localhost/callback',
      'http://localhost:53123/callback',
      'http://127.0.0.1:8080/callback?x=1',
    ])
      expect(matchRedirect(registered, good), good).toBe(true)
  })

  it('refuses anything else', () => {
    for (const bad of [
      '',
      'nonsense',
      `${REDIRECT_URI}/`,
      `${REDIRECT_URI}?x=1`,
      'https://claude.ai:8443/api/mcp/auth_callback',
      'https://CLAUDE.ai/api/mcp/auth_callback',
      'http://localhost:53123/other',
      'http://localhost:53123/callback?x=1',
      'http://localhost:53123/callback#part',
      'http://127.0.0.1:8080/callback',
      'https://localhost:53123/callback',
      'http://me@localhost:53123/callback',
      'http://localhost:53123@evil.example/callback',
      'http://[::1]:53123/callback',
    ])
      expect(matchRedirect(registered, bad), bad).toBe(false)
  })
})
