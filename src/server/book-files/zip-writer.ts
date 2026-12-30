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

interface EntryMeta {
  method: number
  time: number
  date: number
  crc: number
  compressedSize: number
  uncompressedSize: number
  nameLength: number
}

/** Writes the 24 bytes of version, flags, method, timestamps, CRC, sizes and name length shared by local and directory headers. */
function writeEntryMeta(target: Buffer, start: number, meta: EntryMeta): void {
  target.writeUInt16LE(VERSION, start)
  target.writeUInt16LE(UTF8_NAMES, start + 2)
  target.writeUInt16LE(meta.method, start + 4)
  target.writeUInt16LE(meta.time, start + 6)
  target.writeUInt16LE(meta.date, start + 8)
  target.writeUInt32LE(meta.crc, start + 10)
  target.writeUInt32LE(meta.compressedSize, start + 14)
  target.writeUInt32LE(meta.uncompressedSize, start + 18)
  target.writeUInt16LE(meta.nameLength, start + 22)
}

function localHeader(meta: EntryMeta): Buffer {
  const header = Buffer.alloc(30)
  header.writeUInt32LE(LOCAL_HEADER, 0)
  writeEntryMeta(header, 4, meta)
  return header
}

function directoryRecord(meta: EntryMeta, offset: number): Buffer {
  const record = Buffer.alloc(46)
  record.writeUInt32LE(DIRECTORY_ENTRY, 0)
  record.writeUInt16LE(VERSION, 4)
  writeEntryMeta(record, 6, meta)
  record.writeUInt32LE(offset, 42)
  return record
}

function endOfDirectory(count: number, directorySize: number, offset: number): Buffer {
  const end = Buffer.alloc(22)
  end.writeUInt32LE(END_OF_DIRECTORY, 0)
  end.writeUInt16LE(count, 8)
  end.writeUInt16LE(count, 10)
  end.writeUInt32LE(directorySize, 12)
  end.writeUInt32LE(offset, 16)
  return end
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
      const meta: EntryMeta = {
        method: store ? 0 : 8,
        time,
        date,
        crc: crc32(data),
        compressedSize: body.length,
        uncompressedSize: data.length,
        nameLength: name.length,
      }
      const header = localHeader(meta)
      central.push(directoryRecord(meta, offset), name)
      offset += header.length + name.length + body.length
      if (offset >= ZIP64_OFFSET || data.length >= ZIP64_OFFSET)
        throw new RangeError('A ZIP without ZIP64 holds under 4 GB')
      return [header, name, body]
    },
    end(): Buffer[] {
      const directory = Buffer.concat(central)
      if (offset + directory.length >= ZIP64_OFFSET) throw new RangeError('A ZIP without ZIP64 holds under 4 GB')
      return [directory, endOfDirectory(count, directory.length, offset)]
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
