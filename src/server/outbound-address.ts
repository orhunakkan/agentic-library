import '@tanstack/react-start/server-only'
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { Resolver } from 'node:dns/promises'
import type { LookupFunction } from 'node:net'
import type { ResolvedAddress } from './articles/address-guard.ts'

/** Every address the system resolver gives for a name, in its order. */
export function systemResolve(host: string): Promise<ResolvedAddress[]> {
  return new Promise((resolve, reject) =>
    dnsLookup(host, { all: true, order: 'verbatim' }, (error, addresses: LookupAddress[]) =>
      error ? reject(error) : resolve(addresses.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }))),
    ),
  )
}

/**
 * Every address public DNS gives for a name, IPv4 first. The system resolver runs on a few threads this process shares,
 * so names whose nameserver never answers would hold up every other lookup; this one asks the nameservers itself, gives
 * up after `timeoutMs` a try, and holds no thread. It doesn't read the hosts file, so it is for public names.
 */
export async function publicResolve(
  host: string,
  { servers, timeoutMs = 2_000 }: { servers?: readonly string[]; timeoutMs?: number } = {},
): Promise<ResolvedAddress[]> {
  const resolver = new Resolver({ timeout: timeoutMs, tries: 2 })
  if (servers) resolver.setServers(servers)
  const [four, six] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)])
  const addresses: ResolvedAddress[] = [
    ...(four.status === 'fulfilled' ? four.value : []).map((address) => ({ address, family: 4 as const })),
    ...(six.status === 'fulfilled' ? six.value : []).map((address) => ({ address, family: 6 as const })),
  ]
  if (!addresses.length) throw four.status === 'rejected' ? four.reason : new Error(`no address for ${host}`)
  return addresses
}

/**
 * A lookup that answers only the address already checked, so a request connects to it rather than resolving the name
 * again, which a DNS rebinding answer could aim at another address.
 */
export function fixedLookup(chosen: ResolvedAddress): LookupFunction {
  return (_host, options, callback) => {
    if ((options as { all?: boolean }).all) callback(null, [{ address: chosen.address, family: chosen.family }])
    else callback(null, chosen.address, chosen.family)
  }
}
