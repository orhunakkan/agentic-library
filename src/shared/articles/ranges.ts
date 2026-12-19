export interface AddressRange {
  family: 'ipv4' | 'ipv6'
  network: string
  prefix: number
}

const v4 = (cidr: string): AddressRange => {
  const [network = '', prefix = '0'] = cidr.split('/')
  return { family: 'ipv4', network, prefix: Number(prefix) }
}
const v6 = (cidr: string): AddressRange => {
  const at = cidr.lastIndexOf('/')
  return { family: 'ipv6', network: cidr.slice(0, at), prefix: Number(cidr.slice(at + 1)) }
}

export const BLOCKED_RANGES: readonly AddressRange[] = [
  v4('0.0.0.0/8'),
  v4('10.0.0.0/8'),
  v4('100.64.0.0/10'),
  v4('127.0.0.0/8'),
  /** Azure's metadata and platform address, a public one that only its own virtual machines reach. */
  v4('168.63.129.16/32'),
  v4('169.254.0.0/16'),
  v4('172.16.0.0/12'),
  v4('192.0.0.0/24'),
  v4('192.0.2.0/24'),
  v4('192.88.99.0/24'),
  v4('192.168.0.0/16'),
  v4('198.18.0.0/15'),
  v4('198.51.100.0/24'),
  v4('203.0.113.0/24'),
  v4('224.0.0.0/4'),
  v4('240.0.0.0/4'),
  v6('::/128'),
  v6('::1/128'),
  v6('64:ff9b::/96'),
  v6('64:ff9b:1::/48'),
  v6('100::/64'),
  v6('2001::/23'),
  v6('2001:db8::/32'),
  v6('2002::/16'),
  v6('fc00::/7'),
  v6('fe80::/10'),
  v6('ff00::/8'),
]

export function ipv4Number(text: string): number | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  let address = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const value = Number(part)
    if (value > 255) return null
    address = address * 256 + value
  }
  return address
}

export function ipv6Number(text: string): bigint | null {
  let address = text.startsWith('[') && text.endsWith(']') ? text.slice(1, -1) : text
  address = address.split('%')[0] ?? ''
  if (!address.includes(':')) return null
  const groups: number[] = []
  const dottedTail = /(\d+\.\d+\.\d+\.\d+)$/.exec(address)?.[1]
  if (dottedTail) {
    const v4value = ipv4Number(dottedTail)
    if (v4value === null) return null
    address = `${address.slice(0, -dottedTail.length)}${(v4value >>> 16).toString(16)}:${(v4value & 0xffff).toString(16)}`
  }
  const halves = address.split('::')
  if (halves.length > 2) return null
  const parse = (part: string) => (part === '' ? [] : part.split(':'))
  const head = parse(halves[0] ?? '')
  const rest = halves.length === 2 ? parse(halves[1] ?? '') : []
  const missing = 8 - head.length - rest.length
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null
  for (const group of [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest]) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return null
    groups.push(Number.parseInt(group, 16))
  }
  return groups.reduce((value, group) => (value << 16n) | BigInt(group), 0n)
}

/** The IPv4 address an IPv6 one carries: mapped (::ffff:a.b.c.d), translated (::ffff:0:a.b.c.d) or compatible. */
export function embeddedIpv4(value: bigint): number | null {
  const high = value >> 32n
  if (high === 0xffffn || high === 0xffff0000n || high === 0n) return Number(value & 0xffffffffn)
  return null
}

/**
 * The private, loopback, shared (carrier-grade NAT, which Tailscale also uses) and unique-local ranges. A self-hosted
 * server may let readers' AI endpoints reach these, such as an Ollama on the same machine or network.
 */
const PRIVATE_NETWORKS = new Set(['10.0.0.0', '100.64.0.0', '127.0.0.0', '172.16.0.0', '192.168.0.0', '::1', 'fc00::'])

/**
 * The ranges refused whatever the settings: link-local (where cloud metadata services live), "this network",
 * multicast, documentation, translation and other reserved ranges.
 */
export const ALWAYS_BLOCKED: readonly AddressRange[] = [
  ...BLOCKED_RANGES.filter((r) => !PRIVATE_NETWORKS.has(r.network)),
  /** Cloud metadata services that sit inside the private ranges: AWS's and Google's over IPv6, and Alibaba Cloud's. */
  v6('fd00:ec2::254/128'),
  v6('fd20:ce::254/128'),
  v4('100.100.100.200/32'),
]

interface RangeCheck {
  ipv4: (address: number) => boolean
  ipv6: (value: bigint) => boolean
}

function rangeCheck(ranges: readonly AddressRange[]): RangeCheck {
  const ipv4Ranges = ranges
    .filter((range) => range.family === 'ipv4')
    .map((range) => ({ start: ipv4Number(range.network) as number, size: 2 ** (32 - range.prefix) }))
  const ipv6Ranges = ranges
    .filter((range) => range.family === 'ipv6')
    .map((range) => {
      const bits = BigInt(128 - range.prefix)
      return { start: ((ipv6Number(range.network) as bigint) >> bits) << bits, bits }
    })
  const ipv4 = (address: number) =>
    ipv4Ranges.some((range) => address >= range.start && address < range.start + range.size)
  const ipv6 = (value: bigint) => {
    const v4value = value === 1n ? null : embeddedIpv4(value)
    if (v4value !== null && ipv4(v4value)) return true
    return ipv6Ranges.some((range) => value >> range.bits === range.start >> range.bits)
  }
  return { ipv4, ipv6 }
}

const checks = new Map<readonly AddressRange[], RangeCheck>()

function checkFor(ranges: readonly AddressRange[]): RangeCheck {
  let check = checks.get(ranges)
  if (!check) {
    check = rangeCheck(ranges)
    checks.set(ranges, check)
  }
  return check
}

export const isBlockedIpv4 = (address: number, ranges: readonly AddressRange[] = BLOCKED_RANGES) =>
  checkFor(ranges).ipv4(address)

/** Whether an IPv6 address is in `ranges`, an embedded IPv4 address checked as IPv4. `::1` is loopback, not 0.0.0.1. */
export const isBlockedIpv6 = (value: bigint, ranges: readonly AddressRange[] = BLOCKED_RANGES) =>
  checkFor(ranges).ipv6(value)

/** Whether an address literal is in `ranges`, or null when `text` isn't an address. */
export function blockedAddress(text: string, ranges: readonly AddressRange[] = BLOCKED_RANGES): boolean | null {
  const four = ipv4Number(text)
  if (four !== null) return isBlockedIpv4(four, ranges)
  const six = ipv6Number(text)
  return six === null ? null : isBlockedIpv6(six, ranges)
}
