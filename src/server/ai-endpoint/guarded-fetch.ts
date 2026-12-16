import '@tanstack/react-start/server-only'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { pipeline, Readable, Transform } from 'node:stream'
import { FOLIO_DOMAIN } from '../../shared/articles/article-url.ts'
import { ALWAYS_BLOCKED, BLOCKED_RANGES } from '../../shared/articles/ranges.ts'
import { checkAddresses, type ResolvedAddress } from '../articles/address-guard.ts'
import { getConfig } from '../config.ts'
import { fixedLookup, systemResolve } from '../outbound-address.ts'

/**
 * Why a call to an address a reader gave was refused: a scheme this server doesn't allow (plain http on a hosted server),
 * an address in a blocked range, Folio's own host, or a redirect, which isn't followed.
 */
export type BlockedReason = 'scheme' | 'address' | 'own_host' | 'redirect'

export class BlockedAddress extends Error {
  readonly reason: BlockedReason

  constructor(reason: BlockedReason, what = 'the AI endpoint') {
    super(`Refused to call ${what} (${reason})`)
    this.name = 'BlockedAddress'
    this.reason = reason
  }
}

/** The most an endpoint's answer may be: an Ask answer's stream is a few megabytes at most, a translation far less. */
export const MAX_RESPONSE_BYTES = 16 * 1024 * 1024

/** An answer longer than the cap, which is cut off: a hostile endpoint could otherwise fill the server's memory. */
export class ResponseTooLarge extends Error {
  constructor() {
    super('The AI endpoint’s answer was too large')
    this.name = 'ResponseTooLarge'
  }
}

export interface GuardedFetchOptions {
  /** Whether private and loopback addresses, and plain http, are allowed (AI_ENDPOINT_PRIVATE_ADDRESSES=allow). */
  allowPrivate: boolean
  /** Folio's own hosts, as `host` or `host:port`, such as the host of APP_ORIGIN. */
  ownHosts: readonly string[]
  /** What is called, for a refusal's message: the AI endpoint unless the caller says. */
  what?: string
  resolve?: (host: string) => Promise<ResolvedAddress[]>
  /** The most an answer's body may be, MAX_RESPONSE_BYTES unless a test says otherwise. */
  maxBytes?: number
}

const bareHost = (url: URL) =>
  url.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase()
const portOf = (url: URL) => url.port || (url.protocol === 'https:' ? '443' : '80')
const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

/**
 * Whether `url` is Folio itself. A hosted server refuses its hosts on every port, since its own public address can
 * reach services a firewall hides from everyone else. A server that allows private addresses already lets readers
 * reach this machine, so it refuses only its own origin, and an Ollama on another port of the same host still works.
 */
export function isOwnHost(url: URL, ownHosts: readonly string[], allowPrivate: boolean): boolean {
  const host = bareHost(url)
  if (within(host, FOLIO_DOMAIN)) return true
  return ownHosts.some((entry) => {
    const own = URL.parse(`http://${entry}`)
    if (!own) return false
    if (!allowPrivate) return within(host, bareHost(own))
    const port = portOf(url)
    return host === bareHost(own) && (own.port ? own.port === port : port === '80' || port === '443')
  })
}

/** A network failure, shaped as fetch reports one, so the OpenAI SDK reads it as a connection error. */
const networkError = (cause: unknown) => new TypeError('fetch failed', { cause })

/** What `work` answers, unless `signal` aborts first: a name lookup, say, can't be stopped, only left behind. */
async function unlessAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work
  let stop = () => {}
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
  })
  try {
    return await Promise.race([work, aborted])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

async function addressesOf(url: URL, resolve: GuardedFetchOptions['resolve']): Promise<ResolvedAddress[]> {
  const host = bareHost(url)
  const family = isIP(host)
  if (family) return [{ address: host, family: family === 6 ? 6 : 4 }]
  try {
    return await (resolve ?? systemResolve)(host)
  } catch (error) {
    throw networkError(error)
  }
}

const AGENTS = { http: new http.Agent({ keepAlive: false }), https: new https.Agent({ keepAlive: false }) }

/** Headers that node:http sets itself, from the connection and the body. */
const OWN_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding'])

interface Outgoing {
  url: URL
  method: string
  headers: Headers
  body: Buffer | null
  signal: AbortSignal | undefined
}

function send({ url, method, headers, body, signal }: Outgoing, chosen: ResolvedAddress): Promise<IncomingMessage> {
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const secure = url.protocol === 'https:'
  const sent: Record<string, string> = { 'accept-encoding': 'identity' }
  for (const [name, value] of headers) if (!OWN_HEADERS.has(name)) sent[name] = value
  if (body) sent['content-length'] = String(body.length)
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request({
      protocol: url.protocol,
      host,
      port: portOf(url),
      path: `${url.pathname}${url.search}`,
      method,
      agent: secure ? AGENTS.https : AGENTS.http,
      lookup: fixedLookup(chosen),
      ...(secure && !isIP(host) ? { servername: host.replace(/\.$/, '') } : {}),
      signal,
      headers: sent,
    })
    req.once('response', resolve)
    req.once('error', (error) => reject(signal?.aborted ? signal.reason : networkError(error)))
    /** Without a listener, an answer that switches protocols (101) closes the request with no answer and no error. */
    req.once('upgrade', (message) => {
      message.destroy()
      reject(networkError(new Error(`status ${message.statusCode}`)))
    })
    req.end(body ?? undefined)
  })
}

const NULL_BODY_STATUSES = new Set([204, 205, 304])

/** The body as it arrives, failing with ResponseTooLarge once it passes `maxBytes`. */
function capped(message: IncomingMessage, maxBytes: number): Readable {
  let size = 0
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length
      done(size > maxBytes ? new ResponseTooLarge() : null, chunk)
    },
  })
  return pipeline(message, counter, () => {})
}

function webResponse(message: IncomingMessage, maxBytes: number): Response {
  const status = message.statusCode ?? 0
  const headers = new Headers()
  for (let i = 0; i + 1 < message.rawHeaders.length; i += 2) {
    try {
      headers.append(message.rawHeaders[i] as string, message.rawHeaders[i + 1] as string)
    } catch {
      /** A header the web Headers class refuses is left out, as fetch would refuse the whole answer for less. */
    }
  }
  if (status < 200 || status > 599) {
    message.destroy()
    throw networkError(new Error(`status ${status}`))
  }
  if (Number(message.headers['content-length'] ?? 0) > maxBytes) {
    message.destroy()
    throw new ResponseTooLarge()
  }
  if (NULL_BODY_STATUSES.has(status)) {
    /** A 205 may still send a body, against the rules, which nothing would cap. */
    if (status === 205) message.destroy()
    else message.resume()
    return new Response(null, { status, statusText: message.statusMessage, headers })
  }
  const body = Readable.toWeb(capped(message, maxBytes)) as ReadableStream<Uint8Array>
  return new Response(body, { status, statusText: message.statusMessage, headers })
}

async function outgoing(input: string | URL | Request, init: RequestInit): Promise<Outgoing> {
  const request = input instanceof Request ? input : null
  const url = new URL(input instanceof Request ? input.url : input)
  const method = (init.method ?? request?.method ?? 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'POST')
    throw new TypeError(`An AI endpoint is sent GET and POST only, not ${method}`)
  const source = init.body ?? (request?.body ? await request.arrayBuffer() : null)
  const sent = source == null ? null : new Response(source)
  const headers = new Headers(init.headers ?? request?.headers)
  /** As fetch does: a form's type, say, names the boundary between its parts, which only the encoded body knows. */
  const type = sent?.headers.get('content-type')
  if (type && !headers.has('content-type')) headers.set('content-type', type)
  const body = sent && Buffer.from(await sent.arrayBuffer())
  return { url, method, headers, body, signal: init.signal ?? request?.signal ?? undefined }
}

/**
 * A fetch for a URL a reader supplied. It resolves the host itself, checks every address against the blocked ranges
 * (only the always-blocked ones when private addresses are allowed), and connects to the address it checked, so DNS
 * rebinding can't slip past. It refuses Folio's own host and every redirect, and answers a web Response whose body
 * streams. A refusal is a BlockedAddress; a network failure is a TypeError, as fetch's are.
 */
export function guardedFetch({
  allowPrivate,
  ownHosts,
  what,
  resolve,
  maxBytes = MAX_RESPONSE_BYTES,
}: GuardedFetchOptions): typeof fetch {
  const ranges = allowPrivate ? ALWAYS_BLOCKED : BLOCKED_RANGES
  return async (input, init = {}) => {
    const call = await outgoing(input, init)
    call.signal?.throwIfAborted()
    const { url } = call
    if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:'))
      throw new BlockedAddress('scheme', what)
    if (isOwnHost(url, ownHosts, allowPrivate)) throw new BlockedAddress('own_host', what)
    const addresses = await unlessAborted(addressesOf(url, resolve), call.signal)
    if (!checkAddresses(addresses, ranges)) throw new BlockedAddress('address', what)
    const message = await unlessAborted(send(call, addresses[0] as ResolvedAddress), call.signal)
    const status = message.statusCode ?? 0
    if (status >= 300 && status < 400) {
      message.destroy()
      throw new BlockedAddress('redirect', what)
    }
    return webResponse(message, maxBytes)
  }
}

/** The guarded fetch this server calls readers' endpoints with, by its settings: its own origin is never one. */
export function readerEndpointFetch(): typeof fetch {
  const { aiEndpointPrivate, appOrigin } = getConfig()
  return guardedFetch({ allowPrivate: aiEndpointPrivate, ownHosts: [new URL(appOrigin).host] })
}
