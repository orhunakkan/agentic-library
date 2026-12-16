import '@tanstack/react-start/server-only'
import { access } from 'node:fs/promises'
import {
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  FilePathSource,
  Input,
  MP4,
  Mp4OutputFormat,
  Output,
} from 'mediabunny'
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

/** The stretches of each file to send, in order; a last one under a second joins the one before. */
export function planPieces(files: readonly { n: number; durationMs: number }[], pieceMs: number): Piece[] {
  const pieces: Piece[] = []
  for (const { n, durationMs } of files) {
    for (let startMs = 0; startMs < durationMs; ) {
      const left = durationMs - startMs
      const endMs = left < pieceMs + MIN_FILE_MS ? durationMs : startMs + pieceMs
      pieces.push({ seq: pieces.length, fileN: n, startMs, endMs })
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

/** Opens an MP4 for cutting: a piece's encoded packets are copied into an MP4 of their own, and nothing is decoded. */
async function openMp4(path: string): Promise<Cutter> {
  await access(path)
  const source = new FilePathSource(path, {
    /** A read ahead that fails while nothing waits for it: the read that needs those bytes fails too, and says so. */
    handleUnhandledError: () => {},
  })
  const input = new Input({ source, formats: [MP4] })
  try {
    return await readable(async () => {
      const track = await input.getPrimaryAudioTrack()
      const decoderConfig = await track?.getDecoderConfig()
      if (!track || !decoderConfig) throw new UnreadableAudio('The MP4 file has no AAC audio')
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

async function cutMp4(
  sink: EncodedPacketSink,
  decoderConfig: AudioDecoderConfig,
  fromMs: number,
  toMs: number,
): Promise<CutPiece> {
  const piece = { name: 'piece.m4a', mediaType: AUDIO_MEDIA_TYPE.mp4 }
  let packet = (await sink.getPacket(fromMs / 1000)) ?? (await sink.getFirstPacket())
  if (!packet || packet.timestamp * 1000 >= toMs || (packet.timestamp + packet.duration) * 1000 <= fromMs)
    return { ...piece, bytes: new Uint8Array(0), startMs: fromMs }
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat(), target })
  const audio = new EncodedAudioPacketSource('aac')
  output.addAudioTrack(audio)
  await output.start()
  const start = packet.timestamp
  let bytes = 0
  for (let count = 0; packet && packet.timestamp * 1000 < toMs; count++) {
    const copy = packet.clone({ timestamp: packet.timestamp - start })
    bytes += copy.byteLength
    if (bytes > MAX_PIECE_BYTES || count >= MAX_PIECE_PACKETS) {
      await output.cancel()
      throw new UnreadableAudio('The MP4 file’s audio is larger than it can be')
    }
    await audio.add(copy, count === 0 ? { decoderConfig } : undefined)
    packet = await sink.getNextPacket(packet)
  }
  await output.finalize()
  return {
    ...piece,
    bytes: new Uint8Array(target.buffer as ArrayBuffer),
    startMs: Math.max(0, Math.round(start * 1000)),
  }
}

/** An audio file open for cutting; opening reads its index, so it is kept for all its pieces. */
export const openCutter = (path: string, type: AudioFileType): Promise<Cutter> =>
  type === 'mp3' ? openMp3(path) : openMp4(path)
