import '@tanstack/react-start/server-only'
import { open } from 'node:fs/promises'
import {
  BufferTarget,
  EncodedAudioPacketSource,
  type EncodedPacket,
  EncodedPacketSink,
  FilePathSource,
  Input,
  MP4,
  Mp4OutputFormat,
  Output,
} from 'mediabunny'
import { boxes } from '../../shared/audiobooks/drm.ts'
import {
  AUDIO_MEDIA_TYPE,
  type AudioFileType,
  type AudioMediaType,
  MIN_FILE_MS,
} from '../../shared/audiobooks/limits.ts'
import { MB } from '../../shared/import/limits.ts'
import { openMp3 } from './mp3-frames.ts'
import { UnreadableAudio } from './unreadable-audio.ts'

/** A stretch of one of an audiobook's files that is transcribed in one call. */
export interface Piece {
  seq: number
  fileN: number
  startMs: number
  endMs: number
}

/** A stretch of an audio file as a file of its own. It has no bytes when the file has no sound there. */
export interface CutPiece {
  bytes: Uint8Array<ArrayBuffer>
  name: string
  mediaType: AudioMediaType
  /** The time of its first frame in the file it was cut from, which is a little before the time asked for. */
  startMs: number
}

export interface Cutter {
  cut(fromMs: number, toMs: number): Promise<CutPiece>
  close(): Promise<void>
}

/** The largest file OpenAI takes. Five minutes at 320 kbit/s is 12 MB, so a piece past it comes from a damaged file. */
const MAX_PIECE_BYTES = 25 * MB
/** More packets than any AAC has in five minutes, so a damaged table can't keep the walk going. */
const MAX_PIECE_PACKETS = 100_000
/**
 * The largest box of an MP4 that is read whole, which is every one but the sound itself and padding: three times the
 * index of the longest file an audiobook may have.
 */
const MAX_INDEX_BYTES = 100 * MB
/** More boxes than a file of 48 hours in one-second fragments has. */
const MAX_FILE_BOXES = 400_000
const NOT_INDEX = new Set(['mdat', 'free', 'skip', 'wide'])

/** The stretches of each file to send, in order; a last one under a second joins the one before. */
export function planPieces(files: readonly { n: number; durationMs: number }[], pieceMs: number): Piece[] {
  const pieces: Piece[] = []
  for (const { n: fileN, durationMs } of files) {
    for (let startMs = 0; startMs < durationMs; ) {
      const left = durationMs - startMs
      const endMs = left < pieceMs + MIN_FILE_MS ? durationMs : startMs + pieceMs
      pieces.push({ seq: pieces.length, fileN, startMs, endMs })
      startMs = endMs
    }
  }
  return pieces
}

/** Whether the file system failed, as when a file is missing, rather than what is in the file. */
const isSystemError = (error: unknown) => error instanceof Error && 'code' in error && typeof error.code === 'string'

/** What `work` answers, with any failure to make sense of the file as an `UnreadableAudio`. */
async function readable<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof UnreadableAudio || isSystemError(error)) throw error
    throw new UnreadableAudio('The MP4 file could not be read', { cause: error })
  }
}

/**
 * Refuses a file whose index, or any other box Mediabunny may read whole, is larger than an audiobook's can be: a file
 * of mostly nothing could otherwise have the server fill its memory. Bytes after the last box that makes sense count too.
 */
async function checkIndexSize(path: string): Promise<void> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const read = async (start: number, end: number) => {
      const { buffer, bytesRead } = await file.read(new Uint8Array(end - start), 0, end - start, start)
      return buffer.subarray(0, bytesRead)
    }
    const budget = { left: MAX_FILE_BOXES }
    const found = await boxes(read, 0, size, budget)
    const largest = found.reduce(
      (most, box) => (NOT_INDEX.has(box.type) ? most : Math.max(most, box.end - box.start)),
      size - (found.at(-1)?.end ?? 0),
    )
    if (budget.left <= 0 || largest > MAX_INDEX_BYTES)
      throw new UnreadableAudio('The MP4 file’s index is larger than an audiobook’s can be')
  } finally {
    await file.close()
  }
}

/** Opens an MP4 for cutting: a piece's encoded packets are copied into an MP4 of their own, and nothing is decoded. */
async function openMp4(path: string): Promise<Cutter> {
  await checkIndexSize(path)
  const source = new FilePathSource(path, {
    /** A read ahead that fails while nothing waits for it: the read that needs those bytes fails too, and says so. */
    handleUnhandledError: () => {},
  })
  const input = new Input({ source, formats: [MP4] })
  try {
    return await readable(async () => {
      const track = await input.getPrimaryAudioTrack()
      const decoderConfig = await track?.getDecoderConfig()
      if (!track || !decoderConfig || (await track.getCodec()) !== 'aac')
        throw new UnreadableAudio('The MP4 file has no AAC audio')
      const sink = new EncodedPacketSink(track)
      return { cut: (fromMs, toMs) => readable(() => cutMp4(sink, decoderConfig, fromMs, toMs)), close }
    })
  } catch (error) {
    input.dispose()
    throw error
  }

  async function close(): Promise<void> {
    input.dispose()
  }
}

/** A packet's size is read before the packet, so one that claims to be huge is refused, not read. */
const SIZE_ONLY = { metadataOnly: true }

async function cutMp4(
  sink: EncodedPacketSink,
  decoderConfig: AudioDecoderConfig,
  fromMs: number,
  toMs: number,
): Promise<CutPiece> {
  const piece = { name: 'piece.m4a', mediaType: AUDIO_MEDIA_TYPE.mp4 }
  const from = fromMs / 1000
  const found = await sink.getPacket(from, SIZE_ONLY)
  const first = found ?? (await sink.getFirstPacket(SIZE_ONLY))
  if (!first || first.timestamp * 1000 >= toMs || (first.timestamp + first.duration) * 1000 <= fromMs)
    return { ...piece, bytes: new Uint8Array(0), startMs: fromMs }
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat(), target })
  const audio = new EncodedAudioPacketSource('aac')
  output.addAudioTrack(audio)
  await output.start()
  let bytes = 0
  let count = 0
  /** Adds the packet `size` tells of, which `read` reads once it is known to fit, and answers it. */
  const add = async (size: EncodedPacket, read: () => Promise<EncodedPacket | null>) => {
    bytes += size.byteLength
    if (bytes > MAX_PIECE_BYTES || count >= MAX_PIECE_PACKETS)
      throw new UnreadableAudio('The MP4 file’s audio is larger than it can be')
    const packet = await read()
    if (!packet) throw new UnreadableAudio('The MP4 file’s audio ends where its index says it goes on')
    const copy = packet.clone({ timestamp: packet.timestamp - first.timestamp })
    await audio.add(copy, count++ === 0 ? { decoderConfig } : undefined)
    return packet
  }
  try {
    let packet = await add(first, () => (found ? sink.getPacket(from) : sink.getFirstPacket()))
    for (;;) {
      const last = packet
      const next = await sink.getNextPacket(last, SIZE_ONLY)
      if (!next || next.timestamp * 1000 >= toMs) break
      packet = await add(next, () => sink.getNextPacket(last))
    }
  } catch (error) {
    await output.cancel()
    throw error
  }
  await output.finalize()
  const startMs = Math.max(0, Math.round(first.timestamp * 1000))
  return { ...piece, bytes: new Uint8Array(target.buffer as ArrayBuffer), startMs }
}

/** An audio file open for cutting; opening reads its index, so it is kept for all its pieces. */
export const openCutter = (path: string, type: AudioFileType): Promise<Cutter> =>
  type === 'mp3' ? openMp3(path) : openMp4(path)
