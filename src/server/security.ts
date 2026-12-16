import { createHash, randomBytes } from 'node:crypto'
import { BlockList, isIP } from 'node:net'

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url')
}

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest()
}

export function isWellFormedToken(value: string | undefined | null): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
}

export function newAccessToken(): string {
  return `folio_at_${randomBytes(32).toString('base64url')}`
}

export function isWellFormedAccessToken(value: string | undefined | null): value is string {
  return typeof value === 'string' && /^folio_at_[A-Za-z0-9_-]{43}$/.test(value)
}

/** A connected app's tokens, each kind with its own prefix, so one is never taken for another. */
const OAUTH_PREFIX = { code: 'folio_oc_', access: 'folio_oa_', refresh: 'folio_or_' } as const

export function newOauthToken(kind: keyof typeof OAUTH_PREFIX): string {
  return `${OAUTH_PREFIX[kind]}${randomBytes(32).toString('base64url')}`
}

export function isWellFormedAppToken(value: string | undefined | null): value is string {
  return typeof value === 'string' && /^folio_oa_[A-Za-z0-9_-]{43}$/.test(value)
}

/** A key for an e-reader app to sign in to the OPDS catalogue with, as the password of HTTP Basic. */
export function newOpdsKey(): string {
  return `folio_ek_${randomBytes(32).toString('base64url')}`
}

export function isWellFormedOpdsKey(value: string | undefined | null): value is string {
  return typeof value === 'string' && /^folio_ek_[A-Za-z0-9_-]{43}$/.test(value)
}

/**
 * What a key's KOReader sync hash is: SHA-256 of the MD5 hex of the whole key, which is what KOReader's sync plugin
 * sends as `x-auth-key`. Takes that MD5 hex, in either case.
 */
export function syncKeyHash(keyMd5: string): Buffer {
  return hashToken(keyMd5.toLowerCase())
}

/** The MD5 hex of a new key, as KOReader will send it. */
export function keyMd5(key: string): string {
  return createHash('md5').update(key).digest('hex')
}

export function isSameOrigin(headers: Headers, appOrigin: string): boolean {
  const origin = headers.get('origin')
  if (origin !== null) return origin === appOrigin
  return headers.get('sec-fetch-site') === 'same-origin'
}

/**
 * An address as Postgres and the limits take it, or null when it isn't one: an IPv4 address written as IPv6
 * (`::ffff:203.0.113.7`, as a dual-stack socket gives it) becomes plain IPv4, and an IPv6 zone (`%eth0`), which names
 * the server's own interface and which Postgres refuses, is dropped.
 */
export function plainIp(value: string): string | null {
  const address = value.trim().replace(/%.*$/s, '')
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1]
  if (mapped && isIP(mapped) === 4) return mapped
  return isIP(address) ? address : null
}

/**
 * The network an address counts as for a limit: an IPv4 address itself, or an IPv6 address's /64, which one home or
 * server usually holds whole, so walking through its addresses doesn't get round the limit. Empty when there is none.
 */
export function networkOf(ip: string | null): string {
  const address = ip === null ? '' : (plainIp(ip) ?? '')
  if (isIP(address) === 4) return address
  if (isIP(address) !== 6) return ''
  const [head = '', tail] = address.split('::')
  const groups = (part: string | undefined) => (part ? part.split(':') : [])
  const counted = (parts: string[]) => parts.reduce((n, part) => n + (part.includes('.') ? 2 : 1), 0)
  const before = groups(head)
  const after = groups(tail)
  const zeros = tail === undefined ? [] : Array(8 - counted(before) - counted(after)).fill('0')
  const first = [...before, ...zeros, ...after].slice(0, 4).map((group) => parseInt(group, 16).toString(16))
  return `${first.join(':')}::/64`
}

const PREFIX_TEXT = /^\d{1,3}$/

/** An address, or a range such as 172.16.0.0/12, as TRUSTED_PROXIES lists them; no zone, as a socket gives none. */
export function isProxyEntry(entry: string): boolean {
  const [address = '', prefix, ...rest] = entry.split('/')
  const family = address.includes('%') ? 0 : isIP(address)
  if (!family || rest.length) return false
  if (prefix === undefined) return true
  return PREFIX_TEXT.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128)
}

/** Each list of trusted proxies as a BlockList, built once. Two processes: safe, a cache of what the settings say. */
const proxyLists = new WeakMap<readonly string[], BlockList>()

function proxyList(proxies: readonly string[]): BlockList {
  let list = proxyLists.get(proxies)
  if (!list) {
    list = new BlockList()
    for (const entry of proxies) {
      const [address = '', prefix] = entry.split('/')
      const family = isIP(address) === 4 ? 'ipv4' : 'ipv6'
      if (prefix === undefined) list.addAddress(address, family)
      else list.addSubnet(address, Number(prefix), family)
    }
    proxyLists.set(proxies, list)
  }
  return list
}

/**
 * The client's address: the socket's, or the `X-Real-IP` a trusted proxy (`proxies`, from TRUSTED_PROXIES) set when the
 * connection comes from one. Anyone else's `X-Real-IP` is ignored, so a client reaching Folio directly can't pick its
 * own address for the sign-in limits and the activity log. Null when the socket's address is unknown.
 */
export function clientIp(
  headers: Headers,
  socketIp: string | null | undefined,
  proxies: readonly string[],
): string | null {
  const socket = socketIp ? plainIp(socketIp) : null
  if (!socket) return null
  if (!proxyList(proxies).check(socket, isIP(socket) === 4 ? 'ipv4' : 'ipv6')) return socket
  const real = headers.get('x-real-ip')
  return (real && plainIp(real)) || socket
}
