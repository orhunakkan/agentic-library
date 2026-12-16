import { fileURLToPath } from 'node:url'
import { EncodedPacket } from 'mediabunny'
import { parseBuffer } from 'music-metadata'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openCutter, planPieces } from '~/server/audiobooks/pieces'
import { UnreadableAudio } from '~/server/audiobooks/unreadable-audio'

const fixture = (name: string) => fileURLToPath(new URL(`../../../fixtures/audio/${name}`, import.meta.url))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('planPieces', () => {
  it('cuts each file into stretches, the last one as long as what is left', () => {
    expect(
      planPieces(
        [
          { n: 1, durationMs: 45_000 },
          { n: 2, durationMs: 20_000 },
        ],
        20_000,
      ),
    ).toEqual([
      { seq: 0, fileN: 1, startMs: 0, endMs: 20_000 },
      { seq: 1, fileN: 1, startMs: 20_000, endMs: 40_000 },
      { seq: 2, fileN: 1, startMs: 40_000, endMs: 45_000 },
      { seq: 3, fileN: 2, startMs: 0, endMs: 20_000 },
    ])
  })

  it('joins a last stretch under a second to the one before, and keeps one of a second', () => {
    expect(planPieces([{ n: 1, durationMs: 40_999 }], 20_000).at(-1)).toMatchObject({ startMs: 20_000, endMs: 40_999 })
    expect(planPieces([{ n: 1, durationMs: 41_000 }], 20_000).at(-1)).toMatchObject({ startMs: 40_000, endMs: 41_000 })
  })

  it('keeps a file shorter than a piece, however short', () => {
    expect(planPieces([{ n: 7, durationMs: 500 }], 20_000)).toEqual([{ seq: 0, fileN: 7, startMs: 0, endMs: 500 }])
  })

  it('answers nothing for no files', () => {
    expect(planPieces([], 20_000)).toEqual([])
  })
})

describe('openCutter', () => {
  it.each([
    ['three-chapters.m4b', 'mp4', 9046, 'piece.m4a', 'audio/mp4', 'MPEG-4/AAC'],
    ['chapter-1.mp3', 'mp3', 10_057, 'piece.mp3', 'audio/mpeg', 'MPEG 2 Layer 3'],
  ] as const)(
    'cuts %s into pieces that each play alone and together cover it',
    async (name, type, durationMs, pieceName, mediaType, codec) => {
      const cutter = await openCutter(fixture(name), type)
      let seconds = 0
      for (const { startMs, endMs } of planPieces([{ n: 1, durationMs }], 2000)) {
        const piece = await cutter.cut(startMs, endMs)
        expect(piece).toMatchObject({ name: pieceName, mediaType })
        /** The frame that plays at the start, so at most one frame (64 ms) early. */
        expect(piece.startMs).toBeLessThanOrEqual(startMs)
        expect(piece.startMs).toBeGreaterThan(startMs - 65)
        const { format } = await parseBuffer(piece.bytes, { mimeType: mediaType }, { duration: true })
        expect(format.codec).toBe(codec)
        expect(format.sampleRate).toBe(22_050)
        expect(Math.abs((format.duration ?? 0) * 1000 - (endMs - startMs))).toBeLessThan(130)
        seconds += format.duration ?? 0
      }
      await cutter.close()
      expect(Math.abs(seconds * 1000 - durationMs)).toBeLessThan(400)
    },
  )

  it('answers no bytes for a stretch of an MP4 past its sound', async () => {
    const cutter = await openCutter(fixture('three-chapters.m4b'), 'mp4')
    expect((await cutter.cut(60_000, 80_000)).bytes.length).toBe(0)
    await cutter.close()
  })

  it('refuses a truncated file, and one that isn’t MP4 at all', async () => {
    await expect(openCutter(fixture('truncated.m4b'), 'mp4')).rejects.toThrow(UnreadableAudio)
    await expect(openCutter(fixture('chapter-1.mp3'), 'mp4')).rejects.toThrow(UnreadableAudio)
  })

  it('refuses a piece larger than a call may send, as a damaged table could ask for', async () => {
    const cutter = await openCutter(fixture('three-chapters.m4b'), 'mp4')
    vi.spyOn(EncodedPacket.prototype, 'clone').mockImplementation(function (this: EncodedPacket) {
      return new EncodedPacket(new Uint8Array(5 * 1024 * 1024), 'key', this.timestamp, this.duration)
    })
    await expect(cutter.cut(0, 9000)).rejects.toThrow(UnreadableAudio)
    vi.restoreAllMocks()
    await cutter.close()
  })

  it('passes on that the file is missing, for both kinds', async () => {
    await expect(openCutter(fixture('gone.m4b'), 'mp4')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(openCutter(fixture('gone.mp3'), 'mp3')).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
