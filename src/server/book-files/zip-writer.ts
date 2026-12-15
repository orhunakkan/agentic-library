import '@tanstack/react-start/server-only'
import { crc32, deflateRawSync } from 'node:zlib'

export interface ZipWriteEntry {
  name: string
  data: Uint8Array | string
  /** Stored without compression: the EPUB's `mimetype`, and pictures, which are compressed already. */
  store?: boolean
}

const LOCAL_HEADER = 0x04034b50
const DIRECTORY_ENTRY = 0x02014b50
const END_OF_DIRECTORY = 0x06054b50
/** Version 2.0, the least that reads deflate. */
const VERSION = 20
const UTF8_NAMES = 0x0800
/** ZIP64's markers: a count or an offset this large tells a reader to look for ZIP64 records, which this doesn't write. */
const ZIP64_COUNT = 0xffff
const ZIP64_OFFSET = 0xffffffff

/** A local time as MS-DOS writes it: the date and the time to two seconds, each in 16 bits. */
function dosDateTime(when: Date): { date: number; time: number } {
  const year = Math.min(Math.max(when.getFullYear(), 1980), 2107)
  return {
    date: ((year - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
    time: (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1),
  }
}

/**
 * The parts of an archive as its entries come: each entry's local header, name and body to write, and its directory
 * record kept for the end. UTF-8 names, no extra fields, every entry dated `modified`, and no ZIP64, so it throws at
 * 65,535 entries or 4 GB.
 */
function zipWriter(modified: Date) {
  const { date, time } = dosDateTime(modified)
  const central: Buffer[] = []
  let count = 0
  let offset = 0
  return {
    entry({ name: entryName, data: content, store }: ZipWriteEntry): Buffer[] {
      count += 1
      if (count >= ZIP64_COUNT) throw new RangeError('A ZIP without ZIP64 holds fewer than 65,535 entries')
      /** A view of the caller's bytes, not a copy: a book's pictures can come to 30 MB. */
      const data =
        typeof content === 'string'
          ? Buffer.from(content, 'utf8')
          : Buffer.from(content.buffer, content.byteOffset, content.byteLength)
      const body = store ? data : deflateRawSync(data)
      const name = Buffer.from(entryName, 'utf8')
      const method = store ? 0 : 8
      const crc = crc32(data)

      const header = Buffer.alloc(30)
      header.writeUInt32LE(LOCAL_HEADER, 0)
      header.writeUInt16LE(VERSION, 4)
      header.writeUInt16LE(UTF8_NAMES, 6)
      header.writeUInt16LE(method, 8)
      header.writeUInt16LE(time, 10)
      header.writeUInt16LE(date, 12)
      header.writeUInt32LE(crc, 14)
      header.writeUInt32LE(body.length, 18)
      header.writeUInt32LE(data.length, 22)
      header.writeUInt16LE(name.length, 26)

      const record = Buffer.alloc(46)
      record.writeUInt32LE(DIRECTORY_ENTRY, 0)
      record.writeUInt16LE(VERSION, 4)
      record.writeUInt16LE(VERSION, 6)
      record.writeUInt16LE(UTF8_NAMES, 8)
      record.writeUInt16LE(method, 10)
      record.writeUInt16LE(time, 12)
      record.writeUInt16LE(date, 14)
      record.writeUInt32LE(crc, 16)
      record.writeUInt32LE(body.length, 20)
      record.writeUInt32LE(data.length, 24)
      record.writeUInt16LE(name.length, 28)
      record.writeUInt32LE(offset, 42)

      central.push(record, name)
      offset += header.length + name.length + body.length
      if (offset >= ZIP64_OFFSET || data.length >= ZIP64_OFFSET)
        throw new RangeError('A ZIP without ZIP64 holds under 4 GB')
      return [header, name, body]
    },
    end(): Buffer[] {
      const directory = Buffer.concat(central)
      if (offset + directory.length >= ZIP64_OFFSET) throw new RangeError('A ZIP without ZIP64 holds under 4 GB')
      const end = Buffer.alloc(22)
      end.writeUInt32LE(END_OF_DIRECTORY, 0)
      end.writeUInt16LE(count, 8)
      end.writeUInt16LE(count, 10)
      end.writeUInt32LE(directory.length, 12)
      end.writeUInt32LE(offset, 16)
      return [directory, end]
    },
  }
}

/** A ZIP archive of `entries`, in the order given and in memory. Entries are deflated unless marked `store`. */
export function writeZip(entries: readonly ZipWriteEntry[], modified: Date): Uint8Array<ArrayBuffer> {
  const writer = zipWriter(modified)
  const archive = Buffer.concat([...entries.flatMap((entry) => writer.entry(entry)), ...writer.end()])
  /** A plain view of the archive, not a second copy of it. */
  return new Uint8Array(archive.buffer, archive.byteOffset, archive.byteLength)
}

async function* zipChunks(entries: AsyncIterable<ZipWriteEntry>, modified: Date): AsyncGenerator<Uint8Array, void> {
  const writer = zipWriter(modified)
  for await (const entry of entries) yield* writer.entry({ ...entry, store: true })
  yield* writer.end()
}

/**
 * A ZIP archive sent as its entries are made, each stored as it is. An entry is asked for only once the one before it
 * has been read, so one is in memory at a time, and no more are asked for once the reader stops. An entry that can't be
 * made fails the stream, so a cut-off archive never looks whole.
 */
export function zipStream(entries: AsyncIterable<ZipWriteEntry>, modified: Date): ReadableStream<Uint8Array> {
  const chunks = zipChunks(entries, modified)
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const next = await chunks.next()
        if (next.done) controller.close()
        else controller.enqueue(next.value)
      },
      async cancel() {
        await chunks.return()
      },
    },
    { highWaterMark: 0 },
  )
}
