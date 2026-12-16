import { createSocket } from 'node:dgram'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fixedLookup, publicResolve, systemResolve } from '~/server/outbound-address'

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

describe('the public resolver', () => {
  const A = 1
  const AAAA = 28
  const sockets: ReturnType<typeof createSocket>[] = []
  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.close()
  })

  /** A nameserver on loopback that answers each question with the records given for its type, or not at all. */
  async function nameserver(records: Record<number, Buffer[]> | null): Promise<string> {
    const socket = createSocket('udp4')
    sockets.push(socket)
    socket.on('message', (query, from) => {
      if (!records) return
      const end = query.indexOf(0, 12) + 5
      const type = query.readUInt16BE(end - 4)
      const found = records[type] ?? []
      const header = Buffer.from([query[0] ?? 0, query[1] ?? 0, 0x81, 0x80, 0, 1, 0, found.length, 0, 0, 0, 0])
      const answers = found.map((data) =>
        Buffer.concat([Buffer.from([0xc0, 0x0c, 0, type, 0, 1, 0, 0, 0, 60, 0, data.length]), data]),
      )
      socket.send(Buffer.concat([header, query.subarray(12, end), ...answers]), from.port, from.address)
    })
    await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve))
    return `127.0.0.1:${socket.address().port}`
  }
  const SIX = Buffer.from('20010db8000000000000000000000001', 'hex')

  it('gives every address of a name, IPv4 first', async () => {
    const server = await nameserver({ [A]: [Buffer.from([203, 0, 113, 7])], [AAAA]: [SIX] })
    expect(await publicResolve('hooks.example.com', { servers: [server] })).toEqual([
      { address: '203.0.113.7', family: 4 },
      { address: '2001:db8::1', family: 6 },
    ])
  })

  it('takes a name with addresses of one family only', async () => {
    const server = await nameserver({ [AAAA]: [SIX] })
    expect(await publicResolve('hooks.example.com', { servers: [server] })).toEqual([
      { address: '2001:db8::1', family: 6 },
    ])
  })

  it('fails for a name with no address, and soon when the nameserver says nothing', async () => {
    const empty = await nameserver({})
    await expect(publicResolve('hooks.example.com', { servers: [empty] })).rejects.toThrow()
    const silent = await nameserver(null)
    await expect(publicResolve('hooks.example.com', { servers: [silent], timeoutMs: 50 })).rejects.toThrow()
  })
})
