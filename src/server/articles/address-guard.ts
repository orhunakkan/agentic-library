import '@tanstack/react-start/server-only'
import { BlockList, isIP } from 'node:net'
import { type AddressRange, BLOCKED_RANGES, embeddedIpv4, ipv6Number } from '../../shared/articles/ranges.ts'

export interface ResolvedAddress {
  address: string
  family: 4 | 6
}

/** Each list of ranges as a BlockList, built once. Two processes: safe, as the lists are constants of the code. */
const built = new Map<readonly AddressRange[], BlockList>()

/** A block list of `ranges`, built once for each list of ranges. */
export function blockList(ranges: readonly AddressRange[] = BLOCKED_RANGES): BlockList {
  const known = built.get(ranges)
  if (known) return known
  const list = new BlockList()
  for (const range of ranges) list.addSubnet(range.network, range.prefix, range.family)
  built.set(ranges, list)
  return list
}

const quad = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.')

/** Whether an address is in `ranges`, an embedded IPv4 address checked as IPv4. `::1` is loopback, not 0.0.0.1. */
export function isBlocked(address: string, ranges: readonly AddressRange[] = BLOCKED_RANGES): boolean {
  const list = blockList(ranges)
  const family = isIP(address)
  if (family === 4) return list.check(address, 'ipv4')
  if (family !== 6) return true
  const value = ipv6Number(address)
  if (value === null) return true
  const v4 = value === 1n ? null : embeddedIpv4(value)
  if (v4 !== null && list.check(quad(v4), 'ipv4')) return true
  return list.check(address, 'ipv6')
}

export function checkAddresses(
  addresses: readonly ResolvedAddress[],
  ranges: readonly AddressRange[] = BLOCKED_RANGES,
): boolean {
  return addresses.length > 0 && !addresses.some((a) => isBlocked(a.address, ranges))
}
