import { MAX_ZIP_TOTAL_BYTES } from './limits.ts'

const END_OF_DIRECTORY = 0x06054b50
const DIRECTORY_ENTRY = 0x02014b50
const LOCAL_HEADER = 0x04034b50

export class ZipError extends Error {
  name = 'ZipError'
}

export interface ZipEntry {
  name: string
  size: number
  read(): Promise<Uint8Array>
  /**
   * A stored (method 0) entry's bytes as a `Blob`, a slice of the file when the archive was opened from one, so a
   * large entry is never copied into memory; null for a compressed entry.
   */
  blob(): Blob | null
}

export interface ZipOptions {
  maxTotalBytes?: number
}

const utf8 = new TextDecoder('utf-8')

/** Whether a path in an archive is hidden: it is or is in a dot file or folder, or in macOS's `__MACOSX` folder. */
export const isHidden = (path: string) => path.split('/').some((part) => part.startsWith('.') || part === '__MACOSX')

/** The most the end-of-directory record can sit from the end of the file: its own 22 bytes and a comment. */
const END_SEARCH = 22 + 0xffff

interface Reader {
  u16(at: number): number
  u32(at: number): number
  bytes(at: number, length: number): Uint8Array
}

/** Reads little-endian numbers and bytes from `bytes`, as if they began at `base` in the archive. */
function readerOf(bytes: Uint8Array, base = 0): Reader {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const need = (at: number, length: number) => {
    if (at < base || at + length > base + bytes.length) throw new ZipError('truncated ZIP file')
    return at - base
  }
  return {
    u16: (at) => view.getUint16(need(at, 2), true),
    u32: (at) => view.getUint32(need(at, 4), true),
    bytes: (at, length) => bytes.subarray(need(at, length), need(at, length) + length),
  }
}

interface End {
  count: number
  directoryAt: number
  directorySize: number
  /** Where the record itself starts, which the directory must end before. */
  at: number
}

/** Finds the end-of-directory record in the archive's last bytes, `tail`, which start at `tailAt` in the file. */
function findEnd(tail: Uint8Array, tailAt: number): End {
  const read = readerOf(tail, tailAt)
  for (let i = tail.length - 22; i >= 0; i--) {
    if (read.u32(tailAt + i) !== END_OF_DIRECTORY) continue
    const at = tailAt + i
    const count = read.u16(at + 10)
    const directorySize = read.u32(at + 12)
    const directoryAt = read.u32(at + 16)
    if (count === 0xffff || directoryAt === 0xffffffff) throw new ZipError('ZIP64 archives are not supported')
    return { count, directoryAt, directorySize, at }
  }
  throw new ZipError('not a ZIP file: no end-of-directory record')
}

interface DirectoryEntry {
  name: string
  method: number
  size: number
  compressedSize: number
  localAt: number
}

/**
 * The central directory's file entries, directories left out. Refuses encryption, ZIP64 and compression other than
 * stored or deflate, and an archive whose entries add up past `maxTotalBytes`, counting stored entries only when
 * `countStored` (an archive read from a `Blob` slices them from the file rather than holding them).
 */
function readDirectory(
  read: Reader,
  end: End,
  maxTotalBytes: number,
  countStored: boolean,
): { entries: DirectoryEntry[]; total: number } {
  const entries: DirectoryEntry[] = []
  let total = 0
  let at = end.directoryAt
  for (let n = 0; n < end.count; n++) {
    if (read.u32(at) !== DIRECTORY_ENTRY) throw new ZipError(`bad ZIP directory entry at ${at}`)
    const flags = read.u16(at + 8)
    const method = read.u16(at + 10)
    const compressedSize = read.u32(at + 20)
    const size = read.u32(at + 24)
    const nameLength = read.u16(at + 28)
    const extraLength = read.u16(at + 30)
    const commentLength = read.u16(at + 32)
    const localAt = read.u32(at + 42)
    const name = utf8.decode(read.bytes(at + 46, nameLength))
    at += 46 + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue

    if (flags & 1) throw new ZipError(`${name} is encrypted`)
    if (compressedSize === 0xffffffff || size === 0xffffffff) throw new ZipError('ZIP64 archives are not supported')
    if (method !== 0 && method !== 8) throw new ZipError(`unsupported ZIP compression method ${method} for ${name}`)
    if (method === 0 && size !== compressedSize) throw new ZipError(`bad size for stored entry ${name}`)
    if (method !== 0 || countStored) total += size
    if (total > maxTotalBytes) throw new ZipError('the archive is too large once uncompressed')
    entries.push({ name, method, size, compressedSize, localAt })
  }
  return { entries, total }
}

/** Where an entry's data starts, after its local header. */
function dataStart(read: Reader, entry: DirectoryEntry): number {
  if (read.u32(entry.localAt) !== LOCAL_HEADER) throw new ZipError(`bad ZIP local header for ${entry.name}`)
  return entry.localAt + 30 + read.u16(entry.localAt + 26) + read.u16(entry.localAt + 28)
}

export function openZip(
  zip: Uint8Array,
  { maxTotalBytes = MAX_ZIP_TOTAL_BYTES }: ZipOptions = {},
): Map<string, ZipEntry> {
  const tailAt = Math.max(0, zip.length - END_SEARCH)
  const end = findEnd(zip.subarray(tailAt), tailAt)
  const read = readerOf(zip)
  const files = new Map<string, ZipEntry>()
  for (const entry of readDirectory(read, end, maxTotalBytes, true).entries) {
    const { name, method, size } = entry
    const data = read.bytes(dataStart(read, entry), entry.compressedSize)
    files.set(name, {
      name,
      size,
      read: () => (method === 0 ? Promise.resolve(data) : inflateRaw(data, size, name)),
      blob: () => (method === 0 ? new Blob([data as Uint8Array<ArrayBuffer>]) : null),
    })
  }
  return files
}

async function readBlobSlice(blob: Blob, at: number, length: number): Promise<Uint8Array> {
  if (at < 0 || at + length > blob.size) throw new ZipError('truncated ZIP file')
  return new Uint8Array(await blob.slice(at, at + length).arrayBuffer())
}

function createByteBudget(initial: number, maxTotalBytes: number): (bytes: number) => void {
  let held = initial
  return (bytes) => {
    held += bytes
    if (held > maxTotalBytes) throw new ZipError('the archive is too large once uncompressed')
  }
}

async function blobZipEntry(
  blob: Blob,
  entry: DirectoryEntry,
  directoryAt: number,
  hold: (bytes: number) => void,
): Promise<ZipEntry> {
  const { name, method, size, compressedSize } = entry
  if (entry.localAt + 30 + compressedSize > directoryAt) throw new ZipError('truncated ZIP file')
  /** Reads an entry's 30-byte local header, then answers where its data starts, checking the data is in the file. */
  const locate = async () => {
    const dataAt = dataStart(readerOf(await readBlobSlice(blob, entry.localAt, 30), entry.localAt), entry)
    if (dataAt + compressedSize > directoryAt) throw new ZipError('truncated ZIP file')
    return dataAt
  }
  if (method === 0) {
    const dataAt = await locate()
    const data = blob.slice(dataAt, dataAt + size)
    return {
      name,
      size,
      read: async () => {
        hold(size)
        return new Uint8Array(await data.arrayBuffer())
      },
      blob: () => data,
    }
  }
  return {
    name,
    size,
    read: async () => inflateRaw(await readBlobSlice(blob, await locate(), compressedSize), size, name),
    blob: () => null,
  }
}

/**
 * Opens a ZIP from a `Blob` (a `File`) without holding it: it reads the end record and the central directory by
 * slices, the local header of each stored entry (so `blob()` can answer its slice at once), and a compressed entry's
 * header and data only when it is read. A stored entry counts against `maxTotalBytes` only when it is read into
 * memory, not when it is sliced, so a narrated EPUB's audio doesn't; reading it whole does, as does reading one
 * stretch of the file that the directory lists under many names.
 */
export async function openZipBlob(
  blob: Blob,
  { maxTotalBytes = MAX_ZIP_TOTAL_BYTES }: ZipOptions = {},
): Promise<Map<string, ZipEntry>> {
  const tailAt = Math.max(0, blob.size - END_SEARCH)
  const end = findEnd(await readBlobSlice(blob, tailAt, blob.size - tailAt), tailAt)
  if (end.directoryAt + end.directorySize > end.at) throw new ZipError('truncated ZIP file')
  const directory = readerOf(await readBlobSlice(blob, end.directoryAt, end.directorySize), end.directoryAt)

  const files = new Map<string, ZipEntry>()
  const { entries, total } = readDirectory(directory, end, maxTotalBytes, false)
  const hold = createByteBudget(total, maxTotalBytes)
  for (const entry of entries) files.set(entry.name, await blobZipEntry(blob, entry, end.directoryAt, hold))
  return files
}

async function inflateRaw(data: Uint8Array, size: number, name: string): Promise<Uint8Array> {
  const out = new Uint8Array(size)
  let written = 0
  const reader = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (written + value.length > size) throw new ZipError(`${name} inflates to more than its declared size`)
      out.set(value, written)
      written += value.length
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error instanceof ZipError ? error : new ZipError(`${name} is damaged: ${(error as Error).message}`)
  }
  if (written !== size) throw new ZipError(`${name} inflates to less than its declared size`)
  return out
}

export async function readZip(zip: Uint8Array, options?: ZipOptions): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>()
  for (const [name, entry] of openZip(zip, options)) files.set(name, await entry.read())
  return files
}
