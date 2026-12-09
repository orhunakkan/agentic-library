import { md5 } from '@noble/hashes/legacy.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

const SAMPLE = 1024

/**
 * KOReader's "partial MD5" of a file, its default way to find a book on a sync server (`util.partialMD5` in KOReader's
 * `frontend/util.lua`): the MD5 of up to 1 KiB read at 0, 1 KiB, 4 KiB, 16 KiB and on, each offset four times the
 * last, stopping at the first past the end. The first sample is at 0 because LuaJIT's `lshift(1024, -2)` overflows
 * to 0. Lowercase hex.
 */
export function partialMd5(bytes: Uint8Array): string {
  const hash = md5.create()
  for (const offset of sampleOffsets(bytes.length)) hash.update(bytes.subarray(offset, offset + SAMPLE))
  return bytesToHex(hash.digest())
}

/** Where `partialMd5` samples a file of `size` bytes. */
function sampleOffsets(size: number): number[] {
  const offsets: number[] = []
  for (let i = -1; i <= 10; i++) {
    const offset = i < 0 ? 0 : SAMPLE << (2 * i)
    if (offset >= size) break
    offsets.push(offset)
  }
  return offsets
}

/** `partialMd5` of a file read by its samples' slices, so a large file is never read whole. */
export async function partialMd5Of(file: Blob): Promise<string> {
  const hash = md5.create()
  for (const offset of sampleOffsets(file.size))
    hash.update(new Uint8Array(await file.slice(offset, offset + SAMPLE).arrayBuffer()))
  return bytesToHex(hash.digest())
}

/** The MD5 of a file's name with its extension, as KOReader's "Filename" document matching hashes it. Lowercase hex. */
export function nameMd5(fileName: string): string {
  return bytesToHex(md5(utf8ToBytes(fileName)))
}
