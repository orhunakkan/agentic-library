import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { truncate } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EncodedPacketSink } from 'mediabunny'
import { parseBuffer } from 'music-metadata'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { openCutter, planPieces } from '~/server/audiobooks/pieces'
import { UnreadableAudio } from '~/server/audiobooks/unreadable-audio'

const fixture = (name: string) => fileURLToPath(new URL(`../../../fixtures/audio/${name}`, import.meta.url))

const dir = mkdtempSync(join(tmpdir(), 'pieces-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const GB = 1024 ** 3

/** A copy of `three-chapters.m4b` as `change` leaves it, then padded to `size` with nothing, which takes no disk. */
async function crafted(name: string, change: (bytes: Buffer) => Buffer, size: number): Promise<string> {
  const path = join(dir, name)
  writeFileSync(path, change(readFileSync(fixture('three-chapters.m4b'))))
  await truncate(path, Math.floor(size))
  return path
}

/** How much the process's memory grows while `work` goes on, in bytes. */
async function growth(work: () => Promise<unknown>): Promise<number> {
  const before = process.memoryUsage().arrayBuffers
  let most = 0
  const look = setInterval(() => {
    most = Math.max(most, process.memoryUsage().arrayBuffers - before)
  }, 1)
  await work()
  most = Math.max(most, process.memoryUsage().arrayBuffers - before)
  clearInterval(look)
  return most
}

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

  it('refuses a packet larger than a piece may be, without reading it', async () => {
    const path = await crafted(
      'packet.m4b',
      (bytes) => {
        /** The sizes follow the box's name, its version and flags, the shared size, which is 0, and the count. */
        const sizes = bytes.indexOf('stsz') + 16
        bytes.writeUInt32BE(GB, sizes + 4 * 20)
        /** The sound's own box takes in the padding, as it may be as large as the file. */
        const mdat = bytes.lastIndexOf('mdat') - 4
        bytes.writeUInt32BE(Math.floor(1.2 * GB) - mdat, mdat)
        return bytes
      },
      1.2 * GB,
    )
    const read = vi.spyOn(EncodedPacketSink.prototype, 'getNextPacket')
    const cutter = await openCutter(path, 'mp4')
    expect(await growth(() => expect(cutter.cut(0, 9000)).rejects.toThrow(UnreadableAudio))).toBeLessThan(0.1 * GB)
    expect(read).toHaveBeenCalled()
    await cutter.close()
  })

  it('refuses a file whose index is larger than any audiobook’s, without reading it', async () => {
    const path = await crafted(
      'index.m4b',
      (bytes) => {
        /** The moov goes to the end of the file, over the padding. */
        const moov = bytes.indexOf('moov') - 4
        const tail = bytes.subarray(moov)
        tail.writeUInt32BE(Math.floor(1.2 * GB) - moov, 0)
        return bytes
      },
      Math.floor(1.2 * GB),
    )
    expect(await growth(() => expect(openCutter(path, 'mp4')).rejects.toThrow(UnreadableAudio))).toBeLessThan(0.1 * GB)
    /** One that claims to go past the end of the file isn't a box, but could be read as one. */
    const past = await crafted(
      'past.m4b',
      (bytes) => {
        bytes.writeUInt32BE(2 * GB, bytes.indexOf('moov') - 4)
        return bytes
      },
      Math.floor(1.2 * GB),
    )
    expect(await growth(() => expect(openCutter(past, 'mp4')).rejects.toThrow(UnreadableAudio))).toBeLessThan(0.1 * GB)
  })

  it('passes on that the file is missing, for both kinds', async () => {
    await expect(openCutter(fixture('gone.m4b'), 'mp4')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(openCutter(fixture('gone.mp3'), 'mp3')).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
