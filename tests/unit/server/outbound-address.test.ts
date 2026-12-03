import { describe, expect, it, vi } from 'vitest'
import { fixedLookup, systemResolve } from '~/server/outbound-address'

describe('fixedLookup', () => {
  it('answers only the checked address, alone or as a list', () => {
    const lookup = fixedLookup({ address: '93.184.216.34', family: 4 })
    const one = vi.fn()
    lookup('a.test', {}, one)
    expect(one).toHaveBeenCalledWith(null, '93.184.216.34', 4)
    const all = vi.fn()
    lookup('a.test', { all: true }, all)
    expect(all).toHaveBeenCalledWith(null, [{ address: '93.184.216.34', family: 4 }])
  })
})

describe('the system resolver', () => {
  it('gives every address of a name, each with its family', async () => {
    const addresses = await systemResolve('localhost')
    expect(addresses.length).toBeGreaterThan(0)
    for (const a of addresses)
      expect(a).toEqual({ address: expect.any(String), family: a.address.includes(':') ? 6 : 4 })
  })
  it('fails for a name that doesn’t exist', async () => {
    await expect(systemResolve('folio-test.invalid')).rejects.toThrow()
  })
})
