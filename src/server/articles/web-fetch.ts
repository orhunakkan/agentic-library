import '@tanstack/react-start/server-only'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import type { Readable, Transform } from 'node:stream'
import zlib from 'node:zlib'
import { isTestHost, parseArticleUrl } from '../../shared/articles/article-url.ts'
import { MAX_PAGE_BYTES, MAX_PICTURE_BYTES, type WebFetchProblem } from '../../shared/articles/contract.ts'
import { MAX_FEED_BYTES } from '../../shared/feeds/contract.ts'
import { fixedLookup, systemResolve } from '../outbound-address.ts'
import { logError } from '../redact.ts'
import { checkAddresses, type ResolvedAddress } from './address-guard.ts'

export type WebFetchResult =
  | { ok: true; finalUrl: string; body: Uint8Array; contentType: string | null }
  | { ok: false; problem: WebFetchProblem }

/** A feed's answer: its body with the validators to send next time, not modified since them, or a problem. */
export type FeedFetchResult =
  | { ok: true; notModified: true }
  | {
      ok: true
      notModified?: false
      finalUrl: string
      body: Uint8Array
      contentType: string | null
      etag: string | null
      lastModified: string | null
    }
  /** `gone` when the server said 410: the feed was taken down for good. */
  | { ok: false; problem: WebFetchProblem | 'not_feed'; gone?: true }

/** The validators of a feed's last answer, sent so an unchanged feed answers 304 without a body. */
export interface FeedValidators {
  etag?: string
  lastModified?: string
}

export interface WebFetchOptions {
  signal?: AbortSignal
  ownHosts?: readonly string[]
  testHosts?: readonly string[]
  userAgent?: string
  /** Asks for these types instead of the ones Folio's own pages can use, for a caller that can use fewer. */
  accept?: string
  resolve?: (host: string) => Promise<ResolvedAddress[]>
  timeouts?: Partial<Timeouts>
  connect?: (checked: ResolvedAddress) => ResolvedAddress & { port: number }
}

interface Timeouts {
  totalMs: number
  headersMs: number
  stallMs: number
}

const TIMEOUTS: Timeouts = { totalMs: 15_000, headersMs: 8_000, stallMs: 5_000 }
const MAX_REDIRECTS = 5

const PAGE_ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1'
const PICTURE_ACCEPT = 'image/webp,image/png,image/jpeg,image/gif'
const FEED_ACCEPT =
  'application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, application/json;q=0.8, text/html;q=0.5'

/**
 * The types a feed may come as: those `FEED_ACCEPT` asks for, with RSS 1.0's RDF type, RSS's old `x-` type and XHTML,
 * which servers send for feeds and pages without being asked.
 */
const FEED_TYPES = [
  'application/rss+xml',
  'application/atom+xml',
  'application/feed+json',
  'application/xml',
  'text/xml',
  'application/json',
  'text/html',
  'application/rdf+xml',
  'application/x-rss+xml',
  'application/xhtml+xml',
]

/** The longest validator Folio keeps; a longer one is dropped rather than cut, as a cut one would never match. */
const MAX_VALIDATOR = 500

type Kind = 'page' | 'picture' | 'feed'

const ACCEPT: Record<Kind, string> = { page: PAGE_ACCEPT, picture: PICTURE_ACCEPT, feed: FEED_ACCEPT }
const MAX_BYTES: Record<Kind, number> = { page: MAX_PAGE_BYTES, picture: MAX_PICTURE_BYTES, feed: MAX_FEED_BYTES }

class Failure extends Error {
  constructor(
    readonly problem: WebFetchProblem | 'not_feed',
    readonly status?: number,
  ) {
    super(problem)
  }
}

const bareHost = (url: URL) => url.hostname.replace(/^\[|\]$/g, '')

async function addressesOf(url: URL, resolve: WebFetchOptions['resolve']): Promise<ResolvedAddress[]> {
  const host = bareHost(url)
  const family = isIP(host)
  if (family) return [{ address: host, family: family === 6 ? 6 : 4 }]
  try {
    return await (resolve ?? systemResolve)(host.replace(/\.$/, ''))
  } catch {
    throw new Failure('unavailable')
  }
}

const AGENTS = {
  'http:': new http.Agent({ keepAlive: false }),
  'https:': new https.Agent({ keepAlive: false }),
}

function request(
  url: URL,
  chosen: ResolvedAddress & { port?: number },
  headers: Record<string, string>,
  signal: AbortSignal,
  headersMs: number,
): Promise<IncomingMessage> {
  const host = bareHost(url)
  const secure = url.protocol === 'https:'
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request({
      protocol: url.protocol,
      host,
      port: chosen.port ?? (url.port || (secure ? 443 : 80)),
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      agent: AGENTS[secure ? 'https:' : 'http:'],
      lookup: fixedLookup(chosen),
      ...(secure && !isIP(host) ? { servername: host.replace(/\.$/, '') } : {}),
      signal,
      headers,
    })
    const timer = setTimeout(() => req.destroy(new Failure('unavailable')), headersMs)
    req.once('response', (response) => {
      clearTimeout(timer)
      resolve(response)
    })
    req.once('error', (error) => {
      clearTimeout(timer)
      reject(error instanceof Failure ? error : new Failure('unavailable'))
    })
    req.end()
  })
}

function statusProblem(status: number): WebFetchProblem | null {
  if (status >= 200 && status < 300) return null
  if (status === 404 || status === 410) return 'page_not_found'
  if (status >= 400 && status < 500) return 'refused'
  return 'unavailable'
}

function decoderFor(encoding: string): Transform | null {
  if (encoding === 'gzip' || encoding === 'x-gzip') return zlib.createGunzip()
  if (encoding === 'deflate') return zlib.createInflate()
  if (encoding === 'br') return zlib.createBrotliDecompress()
  return null
}

function decoded(response: IncomingMessage): Readable | null {
  const encoding = (response.headers['content-encoding'] ?? 'identity').trim().toLowerCase()
  if (encoding === 'identity' || encoding === '') return response
  const decoder = decoderFor(encoding)
  if (!decoder) return null
  response.on('error', (error) => decoder.destroy(error))
  return response.pipe(decoder)
}

async function readBody(response: IncomingMessage, max: number, stallMs: number): Promise<Uint8Array> {
  const length = Number(response.headers['content-length'] ?? 0)
  if (!response.headers['content-encoding'] && length > max) throw new Failure('too_large')
  const stream = decoded(response)
  if (!stream) throw new Failure('unavailable')
  let timer: NodeJS.Timeout | undefined
  const stall = () => {
    clearTimeout(timer)
    timer = setTimeout(() => response.destroy(new Failure('unavailable')), stallMs)
  }
  response.on('data', stall)
  stall()
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > max) throw new Failure('too_large')
      chunks.push(chunk)
    }
  } catch (error) {
    throw error instanceof Failure ? error : new Failure('unavailable')
  } finally {
    clearTimeout(timer)
    response.off('data', stall)
    response.destroy()
  }
  return new Uint8Array(Buffer.concat(chunks))
}

const HTML_TYPES = ['text/html', 'application/xhtml+xml']

const mediaType = (header: string | undefined) => header?.split(';')[0]?.trim().toLowerCase() || null

export function looksLikeHtml(bytes: Uint8Array): boolean {
  const start = new TextDecoder('latin1').decode(bytes.subarray(0, 512))
  return /^(?:\xef\xbb\xbf|\xfe\xff|\xff\xfe)?\s*(?:<!doctype\s+html|<html[\s>])/i.test(start)
}

function checkedUrl(address: string, options: WebFetchOptions): URL {
  const parsed = parseArticleUrl(address, options)
  if (parsed.ok) return parsed.url
  const inside = parsed.reason === 'private_host' || parsed.reason === 'own_site' || parsed.reason === 'port'
  throw new Failure(inside ? 'blocked' : 'unavailable')
}

function redirectTarget(location: string | undefined, from: URL, options: WebFetchOptions): URL {
  if (!location) throw new Failure('unavailable')
  let next: URL
  try {
    next = new URL(location, from)
  } catch {
    throw new Failure('unavailable')
  }
  return checkedUrl(next.href, options)
}

/** A response read to its end; a feed's 304 comes back here with an empty body, for `fetchFeed` to tell apart. */
type Fetched =
  | { ok: true; finalUrl: string; body: Uint8Array; response: IncomingMessage }
  | { ok: false; problem: WebFetchProblem | 'not_feed'; status?: number }

function requestHeaders(kind: Kind, options: WebFetchOptions & FeedValidators): Record<string, string> {
  return {
    'user-agent': options.userAgent ?? 'Folio',
    accept: options.accept ?? ACCEPT[kind],
    'accept-language': 'en;q=0.8,*;q=0.5',
    'accept-encoding': 'gzip, deflate, br',
    ...(kind === 'feed' && options.etag ? { 'if-none-match': options.etag } : {}),
    ...(kind === 'feed' && options.lastModified ? { 'if-modified-since': options.lastModified } : {}),
  }
}

/** A refusal of the response's type before its body is read, or null when the kind takes it. */
function typeProblem(kind: Kind, contentType: string | null): 'not_html' | 'not_feed' | null {
  if (!contentType) return null
  if (kind === 'page' && !HTML_TYPES.includes(contentType)) return 'not_html'
  if (kind === 'feed' && !FEED_TYPES.includes(contentType)) return 'not_feed'
  return null
}

/** Follows redirects and reads the final response body, throwing `Failure` on any guard or protocol error. */
async function followRedirects(
  address: string,
  kind: Kind,
  options: WebFetchOptions & FeedValidators,
  headers: Record<string, string>,
  signal: AbortSignal,
  timeouts: Timeouts,
): Promise<Extract<Fetched, { ok: true }>> {
  let current = checkedUrl(address, options)
  for (let hop = 0; ; hop++) {
    const addresses = await addressesOf(current, options.resolve)
    if (!isTestHost(current, options.testHosts) && !checkAddresses(addresses)) throw new Failure('blocked')
    const checked = addresses[0] as ResolvedAddress
    const chosen = options.connect ? options.connect(checked) : checked
    const response = await request(current, chosen, headers, signal, timeouts.headersMs)
    const status = response.statusCode ?? 0
    if (status === 304 && kind === 'feed') {
      response.destroy()
      return { ok: true, finalUrl: current.href, body: new Uint8Array(), response }
    }
    if (status >= 300 && status < 400 && status !== 304) {
      response.destroy()
      if (hop >= MAX_REDIRECTS) throw new Failure('too_many_redirects', status)
      current = redirectTarget(response.headers.location, current, options)
      continue
    }
    const problem = statusProblem(status) ?? typeProblem(kind, mediaType(response.headers['content-type']))
    if (problem) {
      response.destroy()
      throw new Failure(problem, status)
    }
    const body = await readBody(response, MAX_BYTES[kind], timeouts.stallMs)
    if (kind === 'page' && !response.headers['content-type'] && !looksLikeHtml(body))
      throw new Failure('not_html', status)
    return { ok: true, finalUrl: current.href, body, response }
  }
}

async function fetchWeb(address: string, kind: Kind, options: WebFetchOptions & FeedValidators): Promise<Fetched> {
  const timeouts = { ...TIMEOUTS, ...options.timeouts }
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), timeouts.totalMs)
  const signal = options.signal ? AbortSignal.any([deadline.signal, options.signal]) : deadline.signal
  const headers = requestHeaders(kind, options)
  try {
    return await followRedirects(address, kind, options, headers, signal, timeouts)
  } catch (error) {
    const failure = error instanceof Failure ? error : new Failure('unavailable')
    if (failure.problem !== 'page_not_found') {
      const status = failure.status ? ` (${failure.status})` : ''
      const late = deadline.signal.aborted ? ' (timed out)' : ''
      logError(
        kind === 'feed' ? 'feed fetch' : `article ${kind} fetch`,
        new Error(`${failure.problem}${status}${late}`),
      )
    }
    return { ok: false, problem: failure.problem, status: failure.status }
  } finally {
    clearTimeout(timer)
  }
}

async function fetchWebPage(url: string, kind: 'page' | 'picture', options: WebFetchOptions): Promise<WebFetchResult> {
  const fetched = await fetchWeb(url, kind, options)
  /** Only a feed is refused as `not_feed`, so a page's or a picture's problem is always a `WebFetchProblem`. */
  if (!fetched.ok) return { ok: false, problem: fetched.problem as WebFetchProblem }
  const { finalUrl, body, response } = fetched
  return { ok: true, finalUrl, body, contentType: response.headers['content-type'] ?? null }
}

export function fetchPage(url: string, options: WebFetchOptions = {}): Promise<WebFetchResult> {
  return fetchWebPage(url, 'page', options)
}

export function fetchPicture(url: string, options: WebFetchOptions = {}): Promise<WebFetchResult> {
  return fetchWebPage(url, 'picture', options)
}

/** A validator header, or null when it is missing or too long to keep. */
function validator(value: string | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed && trimmed.length <= MAX_VALIDATOR ? trimmed : null
}

/**
 * Fetches a feed, or the page that may link to one, through the same guard as a page: every address and redirect
 * checked, and only the checked address connected to. With the last answer's validators, an unchanged feed answers
 * `notModified` and sends no body.
 */
export async function fetchFeed(url: string, options: WebFetchOptions & FeedValidators = {}): Promise<FeedFetchResult> {
  const fetched = await fetchWeb(url, 'feed', options)
  if (!fetched.ok) {
    const { problem, status } = fetched
    return status === 410 ? { ok: false, problem, gone: true } : { ok: false, problem }
  }
  const { finalUrl, body, response } = fetched
  if (response.statusCode === 304) return { ok: true, notModified: true }
  return {
    ok: true,
    finalUrl,
    body,
    contentType: response.headers['content-type'] ?? null,
    etag: validator(response.headers.etag),
    lastModified: validator(response.headers['last-modified']),
  }
}
