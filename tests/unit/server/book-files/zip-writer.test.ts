import { describe, expect, it } from 'vitest'
import { writeZip, type ZipWriteEntry, zipStream } from '~/server/book-files/zip-writer'
import { openZip, readZip } from '~/shared/import/zip'

const MODIFIED = new Date(2026, 11, 8, 14, 30, 42)
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes)

/** The fields of the local header at `at`, read as the ZIP format lays them out. */
function localHeader(zip: Uint8Array, at: number) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const nameLength = view.getUint16(at + 26, true)
  return {
    signature: view.getUint32(at, true),
    flags: view.getUint16(at + 6, true),
    method: view.getUint16(at + 8, true),
    time: view.getUint16(at + 10, true),
    date: view.getUint16(at + 12, true),
    extraLength: view.getUint16(at + 28, true),
    name: text(zip.subarray(at + 30, at + 30 + nameLength)),
  }
}

describe('writeZip', () => {
  it('writes entries the ZIP reader reads back, stored and deflated', async () => {
    const picture = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
    const prose = 'The same sentence, again and again. '.repeat(200)
    const zip = writeZip(
      [
        { name: 'mimetype', data: 'application/epub+zip', store: true },
        { name: 'OEBPS/text/chapter-0001.xhtml', data: prose },
        { name: 'OEBPS/images/1.jpg', data: picture, store: true },
      ],
      MODIFIED,
    )
    const files = await readZip(zip)
    expect([...files.keys()]).toEqual(['mimetype', 'OEBPS/text/chapter-0001.xhtml', 'OEBPS/images/1.jpg'])
    expect(text(files.get('mimetype'))).toBe('application/epub+zip')
    expect(text(files.get('OEBPS/text/chapter-0001.xhtml'))).toBe(prose)
    expect(files.get('OEBPS/images/1.jpg')).toEqual(picture)
    expect(zip.length).toBeLessThan(prose.length)
  })

  it('puts the first entry first, stored, with no extra field, so mimetype sits at byte 38', () => {
    const zip = writeZip(
      [
        { name: 'mimetype', data: 'application/epub+zip', store: true },
        { name: 'b.txt', data: 'b' },
      ],
      MODIFIED,
    )
    const first = localHeader(zip, 0)
    expect(first).toMatchObject({ signature: 0x04034b50, method: 0, extraLength: 0, name: 'mimetype' })
    expect(text(zip.subarray(38, 38 + 20))).toBe('application/epub+zip')
    expect(localHeader(zip, 58)).toMatchObject({ signature: 0x04034b50, method: 8, name: 'b.txt' })
  })

  it('names entries in UTF-8 and flags them so', async () => {
    const zip = writeZip([{ name: 'OEBPS/images/çiçek-ß-日本.png', data: 'x' }], MODIFIED)
    expect(localHeader(zip, 0).flags).toBe(0x0800)
    expect([...(await readZip(zip)).keys()]).toEqual(['OEBPS/images/çiçek-ß-日本.png'])
  })

  it('dates each entry from `modified`, in DOS time to two seconds', () => {
    const { date, time } = localHeader(writeZip([{ name: 'a', data: '' }], MODIFIED), 0)
    expect({ year: (date >> 9) + 1980, month: (date >> 5) & 15, day: date & 31 }).toEqual({
      year: 2026,
      month: 12,
      day: 8,
    })
    expect({ hours: time >> 11, minutes: (time >> 5) & 63, seconds: (time & 31) * 2 }).toEqual({
      hours: 14,
      minutes: 30,
      seconds: 42,
    })
  })

  it('writes an empty archive the reader opens', () => {
    expect(openZip(writeZip([], MODIFIED)).size).toBe(0)
  })

  it('refuses as many entries as ZIP64’s marker, 65,535, which readers take for a ZIP64 archive', () => {
    const entries = Array.from({ length: 65_535 }, (_, i) => ({ name: `${i}`, data: '', store: true }))
    expect(() => writeZip(entries, MODIFIED)).toThrow(/fewer than 65,535 entries/)
    expect(openZip(writeZip(entries.slice(1), MODIFIED)).size).toBe(65_534)
  })
})

describe('zipStream', () => {
  const ENTRIES: ZipWriteEntry[] = [
    { name: 'first.epub', data: new Uint8Array([80, 75, 3, 4, 1, 2, 3]), store: true },
    { name: 'çiçek (2).epub', data: 'A book, stored as it is. '.repeat(50), store: true },
    { name: 'empty.epub', data: '', store: true },
  ]

  async function* each(entries: readonly ZipWriteEntry[]) {
    yield* entries
  }

  const bytesOf = async (stream: ReadableStream<Uint8Array>) =>
    new Uint8Array(await new Response(stream as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer())

  it('writes the same archive as writeZip for stored entries, which the ZIP reader reads back', async () => {
    const zip = await bytesOf(zipStream(each(ENTRIES), MODIFIED))
    expect(zip).toEqual(writeZip(ENTRIES, MODIFIED))
    const files = await readZip(zip)
    expect([...files.keys()]).toEqual(['first.epub', 'çiçek (2).epub', 'empty.epub'])
    expect(files.get('first.epub')).toEqual(new Uint8Array([80, 75, 3, 4, 1, 2, 3]))
  })

  it('stores every entry, marked or not, as what it holds is compressed already', async () => {
    const unmarked = ENTRIES.map(({ name, data }) => ({ name, data }))
    expect(await bytesOf(zipStream(each(unmarked), MODIFIED))).toEqual(writeZip(ENTRIES, MODIFIED))
  })

  it('writes an empty archive when there are no entries', async () => {
    expect(openZip(await bytesOf(zipStream(each([]), MODIFIED))).size).toBe(0)
  })

  it('asks for an entry only once the one before it is read, and stops asking when the reader leaves', async () => {
    const asked: string[] = []
    let stopped = false
    async function* watched() {
      try {
        for (const entry of ENTRIES) {
          asked.push(entry.name)
          yield entry
        }
      } finally {
        stopped = true
      }
    }
    const reader = zipStream(watched(), MODIFIED).getReader()
    expect(asked).toEqual([])
    await reader.read()
    expect(asked).toEqual(['first.epub'])
    await reader.cancel()
    expect(asked).toEqual(['first.epub'])
    expect(stopped).toBe(true)
  })

  it('stops after the entry being made when the reader leaves in the middle of it', async () => {
    const begun = Promise.withResolvers<void>()
    const made = Promise.withResolvers<void>()
    let asked = 0
    let stopped = false
    async function* slow() {
      try {
        for (const entry of ENTRIES) {
          asked += 1
          begun.resolve()
          await made.promise
          yield entry
        }
      } finally {
        stopped = true
      }
    }
    const reader = zipStream(slow(), MODIFIED).getReader()
    const reading = reader.read()
    await begun.promise
    const leaving = reader.cancel()
    made.resolve()
    await leaving
    expect((await reading).done).toBe(true)
    expect([asked, stopped]).toEqual([1, true])
  })

  it('fails the stream when an entry can’t be made, so the file never looks whole', async () => {
    async function* failing() {
      yield { name: 'first.epub', data: 'a' }
      throw new Error('gone')
    }
    await expect(bytesOf(zipStream(failing(), MODIFIED))).rejects.toThrow('gone')
  })

  it('refuses as many entries as writeZip does', async () => {
    const entries = Array.from({ length: 65_535 }, (_, i) => ({ name: `${i}`, data: '' }))
    await expect(bytesOf(zipStream(each(entries), MODIFIED))).rejects.toThrow(/fewer than 65,535 entries/)
  })
})
