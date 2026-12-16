import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { type AddressInfo, createServer as createSocketServer } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  BlockedAddress,
  type GuardedFetchOptions,
  guardedFetch,
  MAX_RESPONSE_BYTES,
  ResponseTooLarge,
} from '~/server/ai-endpoint/guarded-fetch'
import type { ResolvedAddress } from '~/server/articles/address-guard'

type Handler = (req: IncomingMessage, res: ServerResponse) => void
let handler: Handler = (_req, res) => res.end()
let server: Server
let port = 0

beforeAll(async () => {
  server = createServer((req, res) => handler(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

let answers: Record<string, string[][]> = {}
let lookups: string[] = []

beforeEach(() => {
  answers = {}
  lookups = []
  handler = (_req, res) => res.end()
})

/** Answers each name from `answers`, one list per lookup in turn, the last one repeated. */
const resolve = async (host: string): Promise<ResolvedAddress[]> => {
  lookups.push(host)
  const queue = answers[host]
  if (!queue) throw new Error(`ENOTFOUND ${host}`)
  const next = queue.length > 1 ? (queue.shift() as string[]) : (queue[0] as string[])
  return next.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
}

const selfHosted = (more: Partial<GuardedFetchOptions> = {}) =>
  guardedFetch({ allowPrivate: true, ownHosts: [], resolve, ...more })
const hosted = (more: Partial<GuardedFetchOptions> = {}) =>
  guardedFetch({ allowPrivate: false, ownHosts: [], resolve, ...more })

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

/** The reason a call was refused, or "allowed" when it went through. */
async function refusal(call: Promise<Response>): Promise<string> {
  try {
    await call
    return 'allowed'
  } catch (error) {
    return error instanceof BlockedAddress ? error.reason : `other: ${String(error)}`
  }
}

describe('guardedFetch', () => {
  it('sends a GET with its headers and answers a web Response', async () => {
    let seen: IncomingMessage | undefined
    handler = (req, res) => {
      seen = req
      json(res, 200, { data: [{ id: 'llama3' }] })
    }
    const response = await selfHosted()(`http://127.0.0.1:${port}/v1/models`, {
      headers: { authorization: 'Bearer sk-local' },
    })
    expect(response).toBeInstanceOf(Response)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(await response.json()).toEqual({ data: [{ id: 'llama3' }] })
    expect(seen?.method).toBe('GET')
    expect(seen?.url).toBe('/v1/models')
    expect(seen?.headers.authorization).toBe('Bearer sk-local')
    expect(seen?.headers['accept-encoding']).toBe('identity')
    expect(seen?.headers.host).toBe(`127.0.0.1:${port}`)
  })

  it('sends a POST with its body, from a URL or a Request', async () => {
    const bodies: string[] = []
    handler = async (req, res) => {
      let body = ''
      for await (const chunk of req) body += chunk
      bodies.push(`${req.method} ${req.headers['content-type']} ${body}`)
      json(res, 200, { ok: true })
    }
    const doFetch = selfHosted()
    const url = new URL(`http://127.0.0.1:${port}/v1/chat/completions`)
    await doFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' })
    await doFetch(new Request(url, { method: 'post', headers: { 'content-type': 'text/plain' }, body: 'two' }))
    expect(bodies).toEqual(['POST application/json {"a":1}', 'POST text/plain two'])
  })

  it('sends a form with a file, whose content type names its boundary, unless the caller gave one', async () => {
    const received: { type: string | undefined; body: Buffer }[] = []
    handler = async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      received.push({ type: req.headers['content-type'], body: Buffer.concat(chunks) })
      json(res, 200, {})
    }
    const form = new FormData()
    form.set('model', 'whisper-1')
    form.set('file', new File([new Uint8Array([0, 255, 13, 10, 128])], 'piece.mp3', { type: 'audio/mpeg' }))
    const url = `http://127.0.0.1:${port}/v1/audio/transcriptions`
    await selfHosted()(url, { method: 'POST', body: form })
    const [sent] = received
    expect(sent?.type).toMatch(/^multipart\/form-data; boundary=./)
    const read = await new Response(new Uint8Array(sent?.body ?? []), {
      headers: { 'content-type': sent?.type ?? '' },
    }).formData()
    expect(read.get('model')).toBe('whisper-1')
    expect([...new Uint8Array(await (read.get('file') as File).arrayBuffer())]).toEqual([0, 255, 13, 10, 128])

    await selfHosted()(url, { method: 'POST', headers: { 'content-type': 'text/x-own' }, body: 'plain' })
    expect(received[1]?.type).toBe('text/x-own')
  })

  it('refuses a method other than GET and POST', async () => {
    await expect(selfHosted()(`http://127.0.0.1:${port}/v1/models`, { method: 'DELETE' })).rejects.toThrow(TypeError)
  })

  it('lets loopback and private addresses through only when the setting allows them', async () => {
    handler = (_req, res) => json(res, 200, {})
    expect(await refusal(selfHosted()(`http://127.0.0.1:${port}/v1/models`))).toBe('allowed')
    expect(await refusal(hosted()(`https://127.0.0.1:${port}/v1/models`))).toBe('address')
    expect(await refusal(hosted()(`https://[::1]:${port}/v1/models`))).toBe('address')
  })

  it('refuses plain http unless private addresses are allowed', async () => {
    answers['models.example.com'] = [['93.184.216.34']]
    expect(await refusal(hosted()('http://models.example.com/v1/models'))).toBe('scheme')
    expect(await refusal(hosted()('ftp://models.example.com/v1/models'))).toBe('scheme')
    expect(await refusal(selfHosted()('ftp://models.example.com/v1/models'))).toBe('scheme')
    expect(lookups).toEqual([])
  })

  it('refuses a name that resolves to a private address, or to any private address among public ones', async () => {
    answers['inside.example.com'] = [['10.0.0.5']]
    answers['mixed.example.com'] = [['93.184.216.34', '192.168.1.9']]
    answers['mapped.example.com'] = [['::ffff:127.0.0.1']]
    expect(await refusal(hosted()('https://inside.example.com/v1/models'))).toBe('address')
    expect(await refusal(hosted()('https://mixed.example.com/v1/models'))).toBe('address')
    expect(await refusal(hosted()('https://mapped.example.com/v1/models'))).toBe('address')
  })

  it('connects to the address it checked, not to a later answer for the same name', async () => {
    handler = (_req, res) => json(res, 200, { from: 'stub' })
    answers['rebind.test'] = [['127.0.0.1'], ['169.254.169.254']]
    const response = await selfHosted()(`http://rebind.test:${port}/v1/models`)
    expect(await response.json()).toEqual({ from: 'stub' })
    expect(lookups).toEqual(['rebind.test'])
  })

  it('refuses metadata, this-network and multicast addresses even when private ones are allowed', async () => {
    answers['metadata.test'] = [['169.254.169.254']]
    answers['link.test'] = [['fe80::1']]
    for (const url of [
      'http://169.254.169.254/latest/meta-data',
      'http://[fe80::1]/v1',
      'http://0.0.0.0:11434/v1',
      'http://224.0.0.1/v1',
      'http://metadata.test/v1',
      'http://link.test/v1',
    ])
      expect(await refusal(selfHosted()(url)), url).toBe('address')
  })

  it('says what it refused to call, the AI endpoint unless told otherwise', async () => {
    const url = 'https://127.0.0.1/hook'
    await expect(hosted()(url)).rejects.toThrow('Refused to call the AI endpoint (address)')
    await expect(hosted({ what: 'a webhook' })(url)).rejects.toThrow('Refused to call a webhook (address)')
  })

  it('stops when aborted while the name still resolves', async () => {
    const never = () => new Promise<ResolvedAddress[]>(() => {})
    const call = hosted({ resolve: never })('https://slow.example.com/v1', { signal: AbortSignal.timeout(20) })
    await expect(call).rejects.toMatchObject({ name: 'TimeoutError' })
  })

  it('refuses a redirect instead of following it', async () => {
    handler = (_req, res) => {
      res.writeHead(302, { location: 'http://169.254.169.254/' })
      res.end()
    }
    expect(await refusal(selfHosted()(`http://127.0.0.1:${port}/v1/models`))).toBe('redirect')
  })

  it('refuses Folio’s own host on any port on a hosted server', async () => {
    answers['folio.example.com'] = [['93.184.216.34']]
    const doFetch = hosted({ ownHosts: ['folio.example.com'] })
    expect(await refusal(doFetch('https://folio.example.com/v1'))).toBe('own_host')
    expect(await refusal(doFetch('https://FOLIO.example.com.:8443/v1'))).toBe('own_host')
    expect(await refusal(hosted()('https://agenticlibrary.app/v1'))).toBe('own_host')
    expect(lookups).toEqual([])
  })

  it('refuses Folio’s own origin when private addresses are allowed, but not another port on its host', async () => {
    handler = (_req, res) => json(res, 200, {})
    answers.localhost = [['127.0.0.1']]
    const doFetch = selfHosted({ ownHosts: ['localhost:3000'] })
    expect(await refusal(doFetch('http://localhost:3000/v1/models'))).toBe('own_host')
    expect(await refusal(doFetch(`http://localhost:${port}/v1/models`))).toBe('allowed')
  })

  it('fails as a network error, not a refusal, when the name doesn’t resolve or nothing listens', async () => {
    await expect(selfHosted()('http://nowhere.test/v1/models')).rejects.toThrow(TypeError)
    const closed = createServer()
    await new Promise<void>((done) => closed.listen(0, '127.0.0.1', done))
    const closedPort = (closed.address() as AddressInfo).port
    await new Promise<void>((done) => closed.close(() => done()))
    await expect(selfHosted()(`http://127.0.0.1:${closedPort}/v1/models`)).rejects.toThrow(TypeError)
  })

  it('streams the body as it arrives', async () => {
    const { promise: second, resolve: release } = Promise.withResolvers<void>()
    handler = async (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: one\n\n')
      await second
      res.end('data: two\n\n')
    }
    const response = await selfHosted()(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', body: '{}' })
    const reader = (response.body as ReadableStream<Uint8Array>).getReader()
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toBe('data: one\n\n')
    release()
    let rest = ''
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read())
      rest += new TextDecoder().decode(chunk.value)
    expect(rest).toBe('data: two\n\n')
  })

  it('stops when aborted, before the answer and while the body streams', async () => {
    handler = () => {}
    const early = new AbortController()
    const waiting = selfHosted()(`http://127.0.0.1:${port}/v1/models`, { signal: early.signal })
    early.abort()
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' })

    await expect(
      selfHosted()(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: one\n\n')
    }
    const late = new AbortController()
    const response = await selfHosted()(`http://127.0.0.1:${port}/v1/models`, { signal: late.signal })
    const reader = (response.body as ReadableStream<Uint8Array>).getReader()
    await reader.read()
    late.abort()
    await expect(reader.read()).rejects.toBeDefined()
  })

  it('stops a body that grows past its cap, as it streams or by its length', async () => {
    expect(MAX_RESPONSE_BYTES).toBe(16 * 1024 * 1024)
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('x'.repeat(600))
      res.end('x'.repeat(600))
    }
    const streamed = await selfHosted({ maxBytes: 1_000 })(`http://127.0.0.1:${port}/v1/chat/completions`)
    await expect(streamed.text()).rejects.toBeInstanceOf(ResponseTooLarge)
    handler = (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': '2000' })
      res.end('y'.repeat(2_000))
    }
    await expect(selfHosted({ maxBytes: 1_000 })(`http://127.0.0.1:${port}/v1/models`)).rejects.toBeInstanceOf(
      ResponseTooLarge,
    )
    handler = (_req, res) => json(res, 200, { ok: true })
    const small = await selfHosted({ maxBytes: 1_000 })(`http://127.0.0.1:${port}/v1/models`)
    expect(await small.json()).toEqual({ ok: true })
  })

  it('fails on an answer that switches protocols, or that closes before it ends, instead of waiting for ever', async () => {
    for (const answer of [
      'HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n',
      'HTTP/1.1 2',
    ]) {
      const raw = createSocketServer((socket) => {
        socket.on('error', () => {})
        socket.once('data', () => socket.end(answer))
      })
      await new Promise<void>((resolve) => raw.listen(0, '127.0.0.1', resolve))
      const call = selfHosted()(`http://127.0.0.1:${(raw.address() as AddressInfo).port}/v1/models`)
      await expect(call, answer).rejects.toThrow('fetch failed')
      await new Promise<void>((resolve) => raw.close(() => resolve()))
    }
  })

  it('cuts off an answer whose status says it has no body, but which sends one', async () => {
    let closed = () => {}
    const cutOff = new Promise<void>((resolve) => {
      closed = resolve
    })
    const raw = createSocketServer((socket) => {
      let flood: NodeJS.Timeout | undefined
      socket.on('error', () => {})
      socket.once('close', () => {
        clearInterval(flood)
        closed()
      })
      socket.once('data', () => {
        socket.write('HTTP/1.1 205 Reset Content\r\n\r\n')
        flood = setInterval(() => socket.write('x'.repeat(1024)), 1)
      })
    })
    await new Promise<void>((resolve) => raw.listen(0, '127.0.0.1', resolve))
    const response = await selfHosted()(`http://127.0.0.1:${(raw.address() as AddressInfo).port}/v1/models`)
    expect([response.status, response.body]).toEqual([205, null])
    await cutOff
    await new Promise<void>((resolve) => raw.close(() => resolve()))
  })

  it('answers a body-less response with no body', async () => {
    handler = (_req, res) => {
      res.writeHead(204)
      res.end()
    }
    const response = await selfHosted()(`http://127.0.0.1:${port}/v1/models`)
    expect(response.status).toBe(204)
    expect(response.body).toBeNull()
  })
})
