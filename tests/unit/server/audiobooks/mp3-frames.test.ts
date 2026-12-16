import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { openMp3, READ_BYTES } from '~/server/audiobooks/mp3-frames'
import { UnreadableAudio } from '~/server/audiobooks/unreadable-audio'

const dir = mkdtempSync(join(tmpdir(), 'mp3-frames-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

let files = 0
const fileOf = (...parts: Uint8Array[]) => {
  const path = join(dir, `${++files}.mp3`)
  writeFileSync(path, Buffer.concat(parts))
  return path
}

/** The header bits of each Layer III version: MPEG 1, 2 and 2.5. */
const VERSION = { 1: 0b11, 2: 0b10, 2.5: 0b00 } as const

interface FrameOptions {
  version?: keyof typeof VERSION
  /** The header's bitrate index: 9 is 128 kbit/s in MPEG 1 and 80 kbit/s in MPEG 2 and 2.5. */
  bitrate?: number
  rate?: number
  padding?: boolean
  mono?: boolean
  /** Filled into the frame's body, so a test can tell frames apart. */
  fill?: number
}

const KBITS = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
}
const RATES = { 1: [44_100, 48_000, 32_000], 2: [22_050, 24_000, 16_000], 2.5: [11_025, 12_000, 8_000] }

function frame({ version = 1, bitrate = 9, rate = 0, padding = false, mono = false, fill = 0 }: FrameOptions = {}) {
  const kbits = KBITS[version === 1 ? 1 : 2][bitrate] as number
  const hertz = RATES[version][rate] as number
  const size = Math.floor(((version === 1 ? 144 : 72) * kbits * 1000) / hertz) + (padding ? 1 : 0)
  const bytes = new Uint8Array(size).fill(fill)
  bytes[0] = 0xff
  bytes[1] = 0xe0 | (VERSION[version] << 3) | 0b011
  bytes[2] = (bitrate << 4) | (rate << 2) | (padding ? 2 : 0)
  bytes[3] = mono ? 0xc0 : 0
  return bytes
}

/** `count` frames in a row, each filled with its own number. */
const frames = (count: number, options: FrameOptions = {}) =>
  Array.from({ length: count }, (_, i) => frame({ ...options, fill: i % 200 }))

function named(name: string, at: number, options: FrameOptions = {}) {
  const bytes = frame(options)
  bytes.set(Buffer.from(name), at)
  return bytes
}

/** An ID3v2 tag of `size` bytes after its header, all of which look like the start of a frame. */
function id3(size: number) {
  const tag = new Uint8Array(10 + size).fill(0xff)
  tag.set(Buffer.from('ID3'))
  tag.set([3, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127], 3)
  return tag
}

const FRAME_MS = (1152 * 1000) / 44_100

async function cutAll(path: string, fromMs: number, toMs: number) {
  const cutter = await openMp3(path)
  try {
    return await cutter.cut(fromMs, toMs)
  } finally {
    await cutter.close()
  }
}

describe('openMp3', () => {
  it('cuts at the frame that plays at a second, so two pieces in a row share no frame and lose none', async () => {
    const all = frames(200)
    const path = fileOf(...all)
    const first = await cutAll(path, 0, 2000)
    const second = await cutAll(path, 2000, 60_000)
    expect(first.startMs).toBe(0)
    expect(first.name).toBe('piece.mp3')
    expect(first.mediaType).toBe('audio/mpeg')
    /** Frame 76 plays from 1985 ms to 2011 ms. */
    expect(second.startMs).toBe(Math.round(76 * FRAME_MS))
    expect(first.bytes.length).toBe(all.slice(0, 76).reduce((n, f) => n + f.length, 0))
    expect(Buffer.concat([first.bytes, second.bytes]).equals(Buffer.concat(all))).toBe(true)
  })

  it('counts time by frames, whatever their bitrates and padding', async () => {
    const all = Array.from({ length: 120 }, (_, i) => frame({ bitrate: 1 + (i % 14), padding: i % 3 === 0, fill: i }))
    const piece = await cutAll(fileOf(...all), 1000, 2000)
    expect(piece.startMs).toBe(Math.round(38 * FRAME_MS))
    expect(Buffer.from(piece.bytes).equals(Buffer.concat(all.slice(38, 76)))).toBe(true)
  })

  it.each([
    [1, 1152, 44_100],
    [2, 576, 22_050],
    [2.5, 576, 11_025],
  ] as const)('reads MPEG %s frames', async (version, samples, hertz) => {
    const piece = await cutAll(fileOf(...frames(200, { version, bitrate: 4, mono: true })), 1000, 2000)
    const each = (samples * 1000) / hertz
    expect(piece.startMs).toBe(Math.round(Math.floor(1000 / each) * each))
  })

  it.each([
    ['Xing', 36, {}],
    ['Info', 21, { mono: true }],
    ['Xing', 21, { version: 2 }],
    ['Info', 13, { version: 2, mono: true }],
    ['VBRI', 36, {}],
  ] as const)('leaves out a first frame that holds a %s header at byte %i', async (name, at, options) => {
    const all = frames(80, options)
    const piece = await cutAll(fileOf(named(name, at, options), ...all), 0, 60_000)
    expect(piece.startMs).toBe(0)
    expect(Buffer.from(piece.bytes).equals(Buffer.concat(all))).toBe(true)
  })

  it('skips a tag at the start, even one longer than a read, and one in the middle, adding no time for it', async () => {
    const all = frames(160)
    const path = fileOf(id3(READ_BYTES + 5000), ...all.slice(0, 100), id3(3000), ...all.slice(100))
    const start = await cutAll(path, 0, 1000)
    expect(Buffer.from(start.bytes).equals(Buffer.concat(all.slice(0, 38)))).toBe(true)
    const end = await cutAll(path, 3000, 60_000)
    expect(end.startMs).toBe(Math.round(114 * FRAME_MS))
    expect(Buffer.from(end.bytes).equals(Buffer.concat(all.slice(114)))).toBe(true)
  })

  it('finds the sound again past bytes that are no frame, not trusting one that only looks like a header', async () => {
    const all = frames(160)
    const lookalike = new Uint8Array(500)
    lookalike.set(frame().subarray(0, 4), 60)
    const path = fileOf(lookalike, ...all.slice(0, 100), lookalike, ...all.slice(100))
    const end = await cutAll(path, 3000, 60_000)
    expect(end.startMs).toBe(Math.round(114 * FRAME_MS))
    expect(Buffer.from(end.bytes).equals(Buffer.concat(all.slice(114)))).toBe(true)
    const start = await cutAll(path, 0, 1000)
    expect(Buffer.from(start.bytes).equals(Buffer.concat(all.slice(0, 38)))).toBe(true)
  })

  it('follows frames across the end of each read', async () => {
    /** 417 bytes each, so no read of 1 MB ends between two of them. */
    const all = frames(6000)
    const path = fileOf(...all)
    const piece = await cutAll(path, 150_000, 200_000)
    expect(piece.startMs).toBe(Math.round(5742 * FRAME_MS))
    expect(Buffer.from(piece.bytes).equals(Buffer.concat(all.slice(5742)))).toBe(true)
  })

  it('answers no bytes past the end of the sound, as when a file claims to be longer than it is', async () => {
    const piece = await cutAll(fileOf(...frames(100)), 60_000, 80_000)
    expect(piece.bytes.length).toBe(0)
  })

  it('leaves out a last frame that was cut short', async () => {
    const all = frames(100)
    const piece = await cutAll(fileOf(...all, frame().subarray(0, 200)), 0, 60_000)
    expect(Buffer.from(piece.bytes).equals(Buffer.concat(all))).toBe(true)
  })

  it('refuses a file with no Layer III frames', async () => {
    await expect(openMp3(fileOf(new Uint8Array(5000)))).rejects.toThrow(UnreadableAudio)
    await expect(openMp3(fileOf(new Uint8Array(0)))).rejects.toThrow(UnreadableAudio)
    await expect(openMp3(fileOf(id3(1000)))).rejects.toThrow(UnreadableAudio)
  })

  it('passes on that the file is missing', async () => {
    await expect(openMp3(join(dir, 'gone.mp3'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
