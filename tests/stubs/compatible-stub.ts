import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/** The key the stub's keyed paths take. Its other paths need none, as a local Ollama doesn't. */
export const STUB_ENDPOINT_KEY = 'sk-stub-endpoint-key-0042'

/** The models the stub lists at /models. */
export const STUB_ENDPOINT_MODELS = ['stub-llama', 'stub-qwen'] as const

export interface SeenRequest {
  method: string
  path: string
  authorization: string | null
  body: unknown
}

/**
 * An OpenAI-compatible server on 127.0.0.1, which a reader's endpoint is called through the guarded fetch, as a real
 * one would be. Its paths choose how it behaves: `/v1` needs no key, `/keyed/v1` needs STUB_ENDPOINT_KEY, `/redirect/v1`
 * answers 302 and `/broken/v1` answers 500.
 */
export interface CompatibleStub {
  /** The base URL that needs no key, as a reader would save it. */
  base: string
  keyed: string
  redirecting: string
  broken: string
  /** Every request the stub was sent, oldest first. */
  seen: SeenRequest[]
  close: () => Promise<void>
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  let text = ''
  for await (const chunk of req) text += chunk
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

const refused = (res: ServerResponse) =>
  json(res, 401, { error: { message: 'Invalid API key', type: 'invalid_request_error', code: 'invalid_api_key' } })

function handle(req: IncomingMessage, res: ServerResponse, rest: string): void {
  if (rest === '/models' && req.method === 'GET')
    json(res, 200, { object: 'list', data: STUB_ENDPOINT_MODELS.map((id) => ({ id, object: 'model' })) })
  else json(res, 404, { error: { message: 'not found' } })
}

export async function startCompatibleStub(): Promise<CompatibleStub> {
  const seen: SeenRequest[] = []
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? '/', 'http://stub').pathname
    seen.push({
      method: req.method ?? '',
      path,
      authorization: req.headers.authorization ?? null,
      body: await bodyOf(req),
    })
    const [, prefix = '', rest = ''] = /^(\/[a-z]+)?\/v1(\/.*)$/.exec(path) ?? []
    if (prefix === '/redirect') {
      res.writeHead(302, { location: `/v1${rest}` })
      res.end()
    } else if (prefix === '/broken') json(res, 500, { error: { message: 'stub is broken' } })
    else if (prefix === '/keyed' && req.headers.authorization !== `Bearer ${STUB_ENDPOINT_KEY}`) refused(res)
    else if (prefix !== '' && prefix !== '/keyed') json(res, 404, { error: { message: 'not found' } })
    else handle(req, res, rest)
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    base: `${origin}/v1`,
    keyed: `${origin}/keyed/v1`,
    redirecting: `${origin}/redirect/v1`,
    broken: `${origin}/broken/v1`,
    seen,
    close: () => new Promise<void>((done) => server.close(() => done())),
  }
}
