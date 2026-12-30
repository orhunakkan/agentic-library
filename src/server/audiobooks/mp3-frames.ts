import '@tanstack/react-start/server-only'
import { open } from 'node:fs/promises'
import { MB } from '../../shared/import/limits.ts'
import type { Cutter } from './pieces.ts'
import { UnreadableAudio } from './unreadable-audio.ts'

/** How much of a file is read at a time while its frames are walked. */
export const READ_BYTES = 1 * MB

/** The most bytes a step of the walk looks at from one place: a first frame up to its Xing, Info or VBRI name. */
const LOOK_BYTES = 48

interface Frame {
  bytes: number
  samples: number
  rate: number
  mpeg1: boolean
  mono: boolean
}

const KBITS_MPEG1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const KBITS_MPEG2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
/** The sample rates of each MPEG version, by its header bits: 2.5, (reserved), 2 and 1. */
const RATES: readonly (readonly number[])[] = [
  [11_025, 12_000, 8_000],
  [],
  [22_050, 24_000, 16_000],
  [44_100, 48_000, 32_000],
]
const MPEG1 = 3
const LAYER3 = 1

/** The MPEG Layer III frame whose header is at `at`, or null when there is none, or its length can't be told. */
function frameAt(bytes: Uint8Array, at: number): Frame | null {
  if (bytes[at] !== 0xff || at + 4 > bytes.length) return null
  const [second, third, fourth] = bytes.subarray(at + 1, at + 4) as unknown as [number, number, number]
  if ((second & 0xe0) !== 0xe0 || ((second >> 1) & 3) !== LAYER3) return null
  const version = (second >> 3) & 3
  const mpeg1 = version === MPEG1
  const kbits = (mpeg1 ? KBITS_MPEG1 : KBITS_MPEG2)[third >> 4]
  const rate = RATES[version]?.[(third >> 2) & 3]
  if (!kbits || !rate) return null
  const padding = (third >> 1) & 1
  return {
    bytes: Math.floor(((mpeg1 ? 144_000 : 72_000) * kbits) / rate) + padding,
    samples: mpeg1 ? 1152 : 576,
    rate,
    mpeg1,
    mono: fourth >> 6 === 3,
  }
}

const textAt = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length))

/** Side-information length in bytes between the 4-byte frame header and a Xing/Info tag: MPEG-1 vs MPEG-2/2.5. */
function sideInfoBytes(frame: Pick<Frame, 'mpeg1' | 'mono'>): number {
  if (frame.mpeg1) return frame.mono ? 17 : 32
  return frame.mono ? 9 : 17
}

/** Whether the frame at `at` holds an encoder's notes on the file, where its sound would be, rather than sound. */
function isNotes(bytes: Uint8Array, at: number, frame: Frame): boolean {
  const name = textAt(bytes, at + 4 + sideInfoBytes(frame), 4)
  return name === 'Xing' || name === 'Info' || textAt(bytes, at + 36, 4) === 'VBRI'
}

/** The I of ID3, looked for first, as every byte of a long stretch that is no frame may be tried. */
const TAG_START = 0x49

/** The length of the ID3v2 tag at `at`, or 0 when there is none. */
function tagBytes(bytes: Uint8Array, at: number): number {
  if (bytes[at] !== TAG_START || at + 10 > bytes.length || textAt(bytes, at, 3) !== 'ID3') return 0
  const [flags, a, b, c, d] = bytes.subarray(at + 5, at + 10) as unknown as [number, number, number, number, number]
  if ((a | b | c | d) & 0x80) return 0
  const footer = flags & 0x10 ? 10 : 0
  return 10 + ((a << 21) | (b << 14) | (c << 7) | d) + footer
}

/** Where an MP3's sound is: the frame that plays at each whole second, by its byte and its time, and where it ends. */
interface Mp3Index {
  offsets: number[]
  timesMs: number[]
  end: number
}

type Read = (at: number, length: number) => Promise<Uint8Array<ArrayBuffer>>

/** A sliding window of bytes over an MP3 file, refilled on demand as frames are walked. */
function frameWindow(read: Read, size: number) {
  let chunk = new Uint8Array(0)
  let chunkAt = 0
  return {
    async ensure(at: number): Promise<{ chunk: Uint8Array; here: number }> {
      if (at < chunkAt || (at + LOOK_BYTES > chunkAt + chunk.length && chunkAt + chunk.length < size)) {
        chunk = await read(at, READ_BYTES)
        chunkAt = at
      }
      return { chunk, here: at - chunkAt }
    },
    /** Whether a frame like `frame` starts at `next`, or the file ends there. */
    async startsFrame(next: number, frame: Frame): Promise<boolean> {
      if (next === size) return true
      const inChunk = next + 4 <= chunkAt + chunk.length
      const following = inChunk ? frameAt(chunk, next - chunkAt) : frameAt(await read(next, 4), 0)
      return following !== null && following.rate === frame.rate && following.mpeg1 === frame.mpeg1
    },
  }
}

/**
 * Walks every frame of the file once, from header to header. Between frames it skips a tag, and past anything else it
 * looks for two frames in a row, as a lone header may be chance. A last frame that was cut short is left out.
 */
async function indexFrames(read: Read, size: number): Promise<Mp3Index> {
  const index: Mp3Index = { offsets: [], timesMs: [], end: 0 }
  const window = frameWindow(read, size)
  let timeMs = 0
  let at = 0
  let lost = true
  let first = true
  while (at + 4 <= size) {
    const { chunk, here } = await window.ensure(at)
    const tag = tagBytes(chunk, here)
    if (tag && at + tag <= size) {
      at += tag
      lost = true
      continue
    }
    const frame = frameAt(chunk, here)
    const next = frame ? at + frame.bytes : 0
    if (!frame || next > size || (lost && !(await window.startsFrame(next, frame)))) {
      at++
      lost = true
      continue
    }
    lost = false
    if (first) {
      first = false
      if (isNotes(chunk, here, frame)) {
        at = next
        continue
      }
    }
    const endsMs = timeMs + (frame.samples * 1000) / frame.rate
    while (index.offsets.length * 1000 < endsMs) {
      index.offsets.push(at)
      index.timesMs.push(timeMs)
    }
    timeMs = endsMs
    at = next
    index.end = next
  }
  return index
}

/** Reads up to `length` bytes starting at `at`, looping over short reads until full or EOF. */
function readerFor(file: Awaited<ReturnType<typeof open>>, size: number): Read {
  return async (at, length) => {
    const wanted = Math.max(0, Math.min(length, size - at))
    const buffer = new Uint8Array(wanted)
    let got = 0
    while (got < wanted) {
      const { bytesRead } = await file.read(buffer, got, wanted - got, at + got)
      if (!bytesRead) throw new UnreadableAudio('The MP3 file ended while it was read')
      got += bytesRead
    }
    return buffer
  }
}

/**
 * Opens an MP3 for cutting. A run of its frames is itself an MP3 file, so a piece is the bytes between two frames:
 * the one that plays at the whole second a stretch starts in, up to the one that plays at the second it ends.
 */
export async function openMp3(path: string): Promise<Cutter> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const read = readerFor(file, size)
    const { offsets, timesMs, end } = await indexFrames(read, size)
    if (!offsets.length) throw new UnreadableAudio('The MP3 file has no Layer III frames')
    return {
      cut: async (fromMs, toMs) => {
        const from = Math.floor(fromMs / 1000)
        const start = offsets[from] ?? end
        const stop = offsets[Math.ceil(toMs / 1000)] ?? end
        return {
          bytes: await read(start, stop - start),
          name: 'piece.mp3',
          mediaType: 'audio/mpeg',
          startMs: Math.round(timesMs[from] ?? fromMs),
        }
      },
      close: () => file.close(),
    }
  } catch (error) {
    await file.close()
    throw error
  }
}
