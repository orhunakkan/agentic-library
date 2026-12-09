import { describe, expect, it } from 'vitest'
import { openZip, openZipBlob, readZip, ZipError } from '~/shared/import/zip'
import { makeZip } from '../../../fixtures/zip'

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes)

/** Rewrites the uncompressed size the central directory gives the archive's first entry. */
function declareSize(zip: Uint8Array, size: number) {
  const view = new DataView(zip.buffer)
  const directory = view.getUint32(zip.length - 22 + 16, true)
  view.setUint32(directory + 24, size, true)
}

describe('readZip', () => {
  it('reads stored and deflated entries, and leaves out directories', async () => {
    const zip = makeZip([
      { name: 'stored.txt', data: 'kept as is', store: true },
      { name: 'dir/deflated.txt', data: 'squeezed '.repeat(1000) },
      { name: 'dir/', data: '', store: true },
      { name: 'ünïcode.md', data: '名前' },
    ])
    const files = await readZip(zip)
    expect([...files.keys()]).toEqual(['stored.txt', 'dir/deflated.txt', 'ünïcode.md'])
    expect(text(files.get('stored.txt'))).toBe('kept as is')
    expect(text(files.get('dir/deflated.txt'))).toBe('squeezed '.repeat(1000))
    expect(text(files.get('ünïcode.md'))).toBe('名前')
  })

  it('works on a view into a larger buffer', async () => {
    const zip = makeZip([{ name: 'a.txt', data: 'offset' }])
    const padded = new Uint8Array(zip.length + 10)
    padded.set(zip, 5)
    expect(text((await readZip(padded.subarray(5, 5 + zip.length))).get('a.txt'))).toBe('offset')
  })

  it('inflates nothing until an entry is read', () => {
    const entries = openZip(makeZip([{ name: 'a.txt', data: 'x'.repeat(5000) }]))
    expect(entries.get('a.txt')?.size).toBe(5000)
  })
})

describe('the bomb guard', () => {
  it('refuses an archive whose declared sizes add up past the limit', () => {
    const zip = makeZip([
      { name: 'a', data: '0'.repeat(600) },
      { name: 'b', data: '0'.repeat(600) },
    ])
    expect(() => openZip(zip, { maxTotalBytes: 1000 })).toThrow(/too large once uncompressed/)
    expect(() => openZip(zip, { maxTotalBytes: 1200 })).not.toThrow()
  })

  it('stops an entry that inflates past the size it declares', async () => {
    const zip = makeZip([{ name: 'bomb', data: '0'.repeat(100_000) }])
    declareSize(zip, 100)
    await expect(openZip(zip).get('bomb')?.read()).rejects.toThrow(/more than its declared size/)
  })

  it('refuses an entry that comes out shorter than declared', async () => {
    const zip = makeZip([{ name: 'short', data: 'abc' }])
    declareSize(zip, 10)
    await expect(openZip(zip).get('short')?.read()).rejects.toThrow(/less than its declared size/)
  })
})

describe('damaged archives', () => {
  const zip = makeZip([
    { name: 'one.txt', data: 'first file '.repeat(50) },
    { name: 'two.txt', data: 'second file '.repeat(50) },
  ])

  it('refuses something that is not a ZIP', () => {
    expect(() => openZip(new TextEncoder().encode('just some text, no archive here'))).toThrow(/not a ZIP file/)
    expect(() => openZip(new Uint8Array(3))).toThrow(/not a ZIP file/)
  })

  it('refuses an archive cut short', () => {
    const end = zip.subarray(zip.length - 22)
    const cut = new Uint8Array([...zip.subarray(0, 40), ...end])
    expect(() => openZip(cut)).toThrow(/truncated|bad ZIP/)
    expect(() => openZip(zip.subarray(0, zip.length - 30))).toThrow()
  })

  it('refuses a corrupt deflate stream', async () => {
    const broken = new Uint8Array(zip)
    const dataAt = 30 + 'one.txt'.length
    broken.fill(0xff, dataAt, dataAt + 8)
    await expect(openZip(broken).get('one.txt')?.read()).rejects.toThrow(/damaged|declared size/)
  })
})

describe('openZipBlob', () => {
  const zip = makeZip([
    { name: 'mimetype', data: 'application/epub+zip', store: true },
    { name: 'OEBPS/text.xhtml', data: '<p>deflated words</p>'.repeat(200) },
    { name: 'OEBPS/dir/', data: '', store: true },
    { name: 'OEBPS/audio/one.mp3', data: new Uint8Array(4000).map((_, i) => i % 251), store: true },
    { name: 'ünïcode.md', data: '名前' },
  ])
  const blob = new Blob([zip as Uint8Array<ArrayBuffer>])

  it('lists the same entries and reads the same bytes as openZip', async () => {
    const fromBytes = openZip(zip)
    const fromBlob = await openZipBlob(blob)
    expect([...fromBlob.keys()]).toEqual([...fromBytes.keys()])
    for (const [name, entry] of fromBytes) {
      expect(fromBlob.get(name)?.size, name).toBe(entry.size)
      expect(await fromBlob.get(name)?.read(), name).toEqual(await entry.read())
    }
  })

  it('answers a slice of the file for a stored entry, and null for a deflated one', async () => {
    const entries = await openZipBlob(blob)
    const audio = entries.get('OEBPS/audio/one.mp3')?.blob()
    expect(audio?.size).toBe(4000)
    expect(new Uint8Array(await (audio as Blob).arrayBuffer())).toEqual(
      await entries.get('OEBPS/audio/one.mp3')?.read(),
    )
    expect(entries.get('OEBPS/text.xhtml')?.blob()).toBeNull()
  })

  it('reads only the parts of the file it needs', async () => {
    const big = makeZip([
      { name: 'small.txt', data: 'tiny' },
      { name: 'big.bin', data: new Uint8Array(1_000_000), store: true },
    ])
    const sliced: number[] = []
    const watched = new Blob([big as Uint8Array<ArrayBuffer>])
    const slice = watched.slice.bind(watched)
    watched.slice = (start?: number, end?: number) => {
      sliced.push((end ?? watched.size) - (start ?? 0))
      return slice(start, end)
    }
    const entries = await openZipBlob(watched)
    expect(new TextDecoder().decode(await entries.get('small.txt')?.read())).toBe('tiny')
    expect(entries.get('big.bin')?.blob()?.size).toBe(1_000_000)
    expect(Math.max(...sliced.filter((n) => n !== 1_000_000))).toBeLessThan(70_000)
  })

  it('counts only what it would inflate against the bomb guard, as stored entries are read from the file', async () => {
    const mixed = new Blob([
      makeZip([
        { name: 'a', data: '0'.repeat(600) },
        { name: 'audio.mp3', data: new Uint8Array(5000), store: true },
      ]) as Uint8Array<ArrayBuffer>,
    ])
    await expect(openZipBlob(mixed, { maxTotalBytes: 1000 })).resolves.toBeInstanceOf(Map)
    await expect(openZipBlob(mixed, { maxTotalBytes: 500 })).rejects.toThrow(/too large once uncompressed/)
  })

  it('counts the stored entries it reads against the bomb guard, so one stretch of the file listed again and again can’t fill memory', async () => {
    const twice = new Blob([
      makeZip([
        { name: 'one.xhtml', data: 'x'.repeat(1000), store: true },
        { name: 'two.xhtml', data: 'y'.repeat(1000), store: true },
      ]) as Uint8Array<ArrayBuffer>,
    ])
    const entries = await openZipBlob(twice, { maxTotalBytes: 1500 })
    await expect(entries.get('one.xhtml')?.read()).resolves.toHaveLength(1000)
    await expect(entries.get('two.xhtml')?.read()).rejects.toThrow(/too large once uncompressed/)
    expect(entries.get('two.xhtml')?.blob()?.size).toBe(1000)
  })

  it('stops an entry that inflates past the size it declares', async () => {
    const bomb = makeZip([{ name: 'bomb', data: '0'.repeat(100_000) }])
    declareSize(bomb, 100)
    const entries = await openZipBlob(new Blob([bomb as Uint8Array<ArrayBuffer>]))
    await expect(entries.get('bomb')?.read()).rejects.toThrow(/more than its declared size/)
  })

  it('refuses something that is not a ZIP, and a file cut short, as openZip does', async () => {
    const asBlob = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>])
    await expect(openZipBlob(asBlob(new TextEncoder().encode('no archive here')))).rejects.toThrow(/not a ZIP file/)
    await expect(openZipBlob(new Blob([]))).rejects.toThrow(/not a ZIP file/)
    const end = zip.subarray(zip.length - 22)
    await expect(openZipBlob(asBlob(new Uint8Array([...zip.subarray(0, 40), ...end])))).rejects.toThrow(ZipError)
    await expect(openZipBlob(asBlob(zip.subarray(0, zip.length - 30)))).rejects.toThrow(ZipError)
    const lostData = new Uint8Array([...zip.subarray(0, 100), ...zip.subarray(zip.length - 400)])
    await expect(openZipBlob(asBlob(lostData))).rejects.toThrow(ZipError)
  })

  it('refuses a ZIP64 archive', async () => {
    const zip64 = new Uint8Array(zip)
    new DataView(zip64.buffer).setUint32(zip64.length - 22 + 16, 0xffffffff, true)
    await expect(openZipBlob(new Blob([zip64]))).rejects.toThrow(/ZIP64/)
  })
})

describe('openZip: blob()', () => {
  it('answers the stored bytes as a Blob, and null for a deflated entry', async () => {
    const entries = openZip(
      makeZip([
        { name: 'stored', data: 'as is', store: true },
        { name: 'deflated', data: 'squeezed' },
      ]),
    )
    expect(await entries.get('stored')?.blob()?.text()).toBe('as is')
    expect(entries.get('deflated')?.blob()).toBeNull()
  })
})
