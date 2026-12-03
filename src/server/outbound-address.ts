import '@tanstack/react-start/server-only'
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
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
 * A lookup that answers only the address already checked, so a request connects to it rather than resolving the name
 * again, which a DNS rebinding answer could aim at another address.
 */
export function fixedLookup(chosen: ResolvedAddress): LookupFunction {
  return (_host, options, callback) => {
    if ((options as { all?: boolean }).all) callback(null, [{ address: chosen.address, family: chosen.family }])
    else callback(null, chosen.address, chosen.family)
  }
}
