import { readFileSync } from 'node:fs'
import type { MessageDescriptor } from '@lingui/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AudiobookDraft } from '~/client/features/audiobook-import/read-audiobook'
import { AudiobookReadError } from '~/client/features/audiobook-import/read-audiobook'
import { narrationLengthMessage } from '~/client/features/import/length-text'
import {
  audioFiles,
  checkNarration as checkNarrationOf,
  clipBatches,
  importNarration as importNarrationOf,
  matchNarration,
  type NarrationCheck,
  type NarrationInput,
  type NarrationProgress,
  type NarrationReason,
  type NarrationSteps,
  narrationText as narrationMessage,
  narrationReason,
  sendClips,
} from '~/client/features/import/overlay-import'
import { byteSize } from '~/client/lib/byte-size'
import { CLIP_BATCH, MAX_OVERLAY_CLIPS, type OverlayClipInput } from '~/shared/audiobooks/overlay'
import { NO_DETAILS } from '~/shared/import/details'
import type { EpubOverlay } from '~/shared/import/epub'
import type { ZipEntry } from '~/shared/import/zip'
import { DEFAULT_LIMITS } from '~/shared/limits/limits'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const en = (message: MessageDescriptor) => english._(message)
const size = (bytes: number) => byteSize(english, bytes)

/** A check's or a result's reason in English, as an English page says it. */
function inEnglish<T extends object>(value: T): T | (Omit<T, 'reason'> & { reason: string }) {
  if (!('reason' in value)) return value
  return { ...value, reason: en(narrationReason(value.reason as NarrationReason, size, 'en')) }
}

const checkNarration = async (...args: Parameters<typeof checkNarrationOf>) =>
  inEnglish(await checkNarrationOf(...args))
const importNarration = async (...args: Parameters<typeof importNarrationOf>) =>
  inEnglish(await importNarrationOf(...args))
const narrationText = (ms: number, check: NarrationCheck) =>
  en(narrationMessage(en(narrationLengthMessage(ms)), check, en, size, 'en'))

const mp3 = new Uint8Array(readFileSync(new URL('../../../../fixtures/audio/chapter-1.mp3', import.meta.url)))
const m4b = new Uint8Array(readFileSync(new URL('../../../../fixtures/audio/three-chapters.m4b', import.meta.url)))
const opus = new Uint8Array(
  [...'OggS']
    .map((c) => c.charCodeAt(0))
    .concat(new Array(24).fill(0), [...[...'OpusHead'].map((c) => c.charCodeAt(0)), ...new Array(20).fill(0)]),
)

/** A stored entry of an EPUB, or a deflated one when `stored` is false. */
function entry(name: string, bytes: Uint8Array, stored = true): ZipEntry {
  return {
    name,
    size: bytes.length,
    read: async () => bytes,
    blob: () => (stored ? new Blob([bytes as Uint8Array<ArrayBuffer>]) : null),
  }
}

function overlay(audio: ZipEntry[] = [entry('OEBPS/audio/one.mp3', mp3), entry('OEBPS/audio/two.mp3', mp3)]) {
  return {
    audio: audio.map((e) => ({ path: e.name, entry: e, bytes: e.size })),
    clips: [
      { text: 'One.', audio: 0, beginMs: 0, endMs: 1000 },
      { text: 'Two.', audio: 1, beginMs: 0, endMs: 1000 },
      { text: 'Three.', audio: 1, beginMs: 1000, endMs: 2000 },
    ],
    narrator: 'Rex Reader',
    durationMs: 34_860_000,
  } satisfies EpubOverlay
}

const context = { audiobooks: true, audioBytesUsed: 0, bookCount: 0, limits: DEFAULT_LIMITS, locale: 'en' }

describe('checkNarration', () => {
  it('is ready for stored MP3 or MP4 audio within the limits', async () => {
    expect(await checkNarration(overlay(), context)).toEqual({ kind: 'ready' })
    expect(await checkNarration(overlay([entry('a.mp4', m4b), entry('b.mp4', m4b)]), context)).toEqual({
      kind: 'ready',
    })
  })

  it('is off when the server takes no audiobooks', async () => {
    expect(await checkNarration(overlay(), { ...context, audiobooks: false })).toEqual({ kind: 'off' })
  })

  it('refuses audio that isn’t MP3 or MP4, a mix of the two, and audio compressed in the EPUB', async () => {
    expect(await checkNarration(overlay([entry('a.opus', opus)]), context)).toEqual({
      kind: 'refused',
      reason: 'Folio imports audiobooks as M4B or MP3 files. This one is Opus.',
    })
    expect(await checkNarration(overlay([entry('a.mp3', mp3), entry('b.mp4', m4b)]), context)).toEqual({
      kind: 'refused',
      reason: 'Its audio files aren’t all MP3 or all MP4.',
    })
    expect(await checkNarration(overlay([entry('a.mp3', mp3, false)]), context)).toEqual({
      kind: 'refused',
      reason: 'Its audio files are compressed inside the EPUB.',
    })
  })

  it('names the limit the audio passes: one audiobook’s, the reader’s, or the library’s book count', async () => {
    const size = mp3.length * 2
    expect(
      await checkNarration(overlay(), { ...context, limits: { ...DEFAULT_LIMITS, audiobookBytes: size - 1 } }),
    ).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/^This audiobook is larger than /) })
    expect(
      await checkNarration(overlay(), {
        ...context,
        audioBytesUsed: 10,
        limits: { ...DEFAULT_LIMITS, userAudioBytes: size + 9 },
      }),
    ).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/^Your audiobooks would go over /) })
    expect(
      await checkNarration(overlay(), { ...context, bookCount: 4, limits: { ...DEFAULT_LIMITS, books: 5 } }),
    ).toEqual({ kind: 'refused', reason: 'Your library holds up to 5 books. Delete one to import another.' })
  })

  it('refuses more audio files or clips than an audiobook holds', async () => {
    const many = Array.from({ length: 501 }, (_, i) => entry(`${i}.mp3`, mp3))
    expect(await checkNarration(overlay(many), context)).toMatchObject({ kind: 'refused' })
    const long = { ...overlay(), clips: new Array(MAX_OVERLAY_CLIPS + 1).fill(overlay().clips[0]) }
    expect(await checkNarration(long, context)).toEqual({
      kind: 'refused',
      reason: 'It has more than 50,000 narrated sentences.',
    })
  })
})

describe('narrationText', () => {
  it('says how long the narration is, and what becomes of it', () => {
    expect(narrationText(34_860_000, { kind: 'ready' })).toBe(
      'Narrated: 9 hr 41 min. The audio is imported as an audiobook paired with this book, and the sentence being read is marked as it plays.',
    )
    expect(narrationText(90_000, { kind: 'off' })).toBe(
      'Narrated: 1 min. Audiobooks aren’t turned on for this server, so the narration will be left out.',
    )
    expect(narrationText(90_000, { kind: 'refused', reason: { code: 'files' } })).toBe(
      'Narrated: 1 min. The narration will be left out: An audiobook can have at most 500 MP3 files.',
    )
  })

  it('leaves no English in the pseudo-locale', () => {
    const pseudo = testI18n('en-XA')
    const xa = (message: MessageDescriptor) => pseudo._(message)
    const sized = (bytes: number) => byteSize(pseudo, bytes)
    const checks: NarrationCheck[] = [
      { kind: 'ready' },
      { kind: 'off' },
      { kind: 'refused', reason: { code: 'files' } },
    ]
    const texts = checks.map((check) =>
      xa(narrationMessage(xa(narrationLengthMessage(3_660_000)), check, xa, sized, 'en-XA')),
    )
    expect(untranslatedWords(texts)).toEqual([])
  })
})

describe('audioFiles', () => {
  it('makes a file of each audio entry, named and typed by its extension, from the EPUB’s own slice', async () => {
    const files = audioFiles(overlay([entry('OEBPS/Audio/00001.mp3', mp3), entry('OEBPS/Audio/00002.m4a', m4b)]))
    expect(files.map((f) => [f.name, f.type, f.size])).toEqual([
      ['00001.mp3', 'audio/mpeg', mp3.length],
      ['00002.m4a', 'audio/mp4', m4b.length],
    ])
    expect(new Uint8Array(await (files[0] as File).arrayBuffer())).toEqual(mp3)
  })
})

describe('clipBatches', () => {
  it('numbers each clip’s file as the audiobook got it, and batches by count', () => {
    const clips = Array.from({ length: CLIP_BATCH + 1 }, (_, i) => ({
      text: `Sentence ${i}.`,
      audio: i % 2,
      beginMs: i,
      endMs: i + 1,
    }))
    const batches = clipBatches(clips, [2, 1])
    expect(batches.map((b) => b.length)).toEqual([CLIP_BATCH, 1])
    expect(batches[0]?.slice(0, 2)).toEqual([
      { text: 'Sentence 0.', file: 2, beginMs: 0, endMs: 1 },
      { text: 'Sentence 1.', file: 1, beginMs: 1, endMs: 2 },
    ])
  })

  it('keeps each batch within the request’s size', () => {
    const clips = Array.from({ length: 10 }, (_, i) => ({ text: 'é'.repeat(4000), audio: 0, beginMs: i, endMs: i + 1 }))
    const batches = clipBatches(clips, [1], 30_000)
    expect(batches.map((b) => b.length)).toEqual([3, 3, 3, 1])
    for (const batch of batches)
      expect(
        new TextEncoder().encode(JSON.stringify({ intent: 'clips', from: 99999, clips: batch })).length,
      ).toBeLessThanOrEqual(30_000)
  })
})

const draft = (files: File[]): AudiobookDraft => ({
  type: 'mp3',
  files,
  title: 'From the tags',
  author: 'Tag Author',
  narrator: 'Tag Narrator',
  language: 'de',
  details: NO_DETAILS,
  cover: null,
  chapters: files.map((_, i) => ({ title: `Track ${i + 1}`, fileN: i + 1, startMs: 0, durationMs: 10_000 })),
  from: 'files',
  totalMs: files.length * 10_000,
  bytes: files.reduce((n, f) => n + f.size, 0),
})

function steps(overrides: Partial<NarrationSteps> = {}) {
  const calls: string[] = []
  const all: NarrationSteps = {
    read: vi.fn(async (files: readonly File[]) => {
      calls.push(`read ${files.map((f) => f.name).join(',')}`)
      return draft([...files].reverse())
    }),
    start: vi.fn(async () => {
      calls.push('start')
      return { ok: true as const, value: { id: 'audio-1' } }
    }),
    cover: vi.fn(async () => {
      calls.push('cover')
    }),
    upload: vi.fn(
      async (_id: string, files: readonly Blob[], _signal: AbortSignal, onProgress: (bytes: number) => void) => {
        calls.push(`upload ${files.length}`)
        onProgress(files.reduce((n, f) => n + f.size, 0))
        return { ok: true as const }
      },
    ),
    finish: vi.fn(async () => {
      calls.push('finish')
      return { ok: true as const, value: true as const }
    }),
    discard: vi.fn((id: string) => {
      calls.push(`discard ${id}`)
    }),
    clips: vi.fn(async (_id: string, from: number, clips: OverlayClipInput[]) => {
      calls.push(`clips ${from}+${clips.length} files ${clips.map((c) => c.file).join(',')}`)
      return 'ok' as const
    }),
    match: vi.fn(async (_id: string, ebook: string) => {
      calls.push(`match ${ebook}`)
      return { matched: 3, total: 3 }
    }),
    ...overrides,
  }
  return { steps: all, calls }
}

const input = (more: Partial<NarrationInput> = {}): NarrationInput => ({
  ebookId: 'ebook-1',
  overlay: overlay(),
  book: {
    title: 'The Narrated Harbour',
    author: 'Ada Tester',
    language: 'en',
    details: { ...NO_DETAILS, publishedYear: 2020 },
  },
  cover: null,
  audioBytesUsed: 0,
  limits: DEFAULT_LIMITS,
  ...more,
})

describe('importNarration', () => {
  it('reads the audio in the EPUB’s order, starts the audiobook with the book’s details, uploads, finishes, sends the clips and matches', async () => {
    const { steps: s, calls } = steps()
    const progress: NarrationProgress[] = []
    const cover = { blob: new Blob(['jpeg']), width: 400, height: 600, from: 'epub' as const }
    const result = await importNarration(input({ cover }), s, (p) => progress.push(p))
    expect(result).toEqual({ ok: true, audiobookId: 'audio-1', matched: 3, total: 3 })
    expect(calls).toEqual([
      'read one.mp3,two.mp3',
      'start',
      'cover',
      'upload 2',
      'finish',
      'clips 0+3 files 2,1,1',
      'match ebook-1',
    ])
    expect(s.read).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ keepOrder: true }))
    expect(s.start).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'The Narrated Harbour',
        author: 'Ada Tester',
        narrator: 'Rex Reader',
        language: 'en',
        cover: true,
        files: [
          { type: 'mp3', bytes: mp3.length },
          { type: 'mp3', bytes: mp3.length },
        ],
        chapters: [
          { title: 'Track 1', fileN: 1, startMs: 0, durationMs: 10_000 },
          { title: 'Track 2', fileN: 2, startMs: 0, durationMs: 10_000 },
        ],
        details: expect.objectContaining({ publishedYear: 2020 }),
      }),
    )
    expect(s.cover).toHaveBeenCalledWith('audio-1', cover.blob, 'epub')
    expect(progress.map((p) => p.step)).toEqual(['reading', 'uploading', 'uploading', 'checking', 'placing'])
  })

  it('sends the clips in batches, numbered on from the last', async () => {
    const many = {
      ...overlay(),
      clips: Array.from({ length: CLIP_BATCH * 2 + 5 }, (_, i) => ({
        text: `S${i}.`,
        audio: 0,
        beginMs: i,
        endMs: i + 1,
      })),
    }
    const { steps: s, calls } = steps()
    await importNarration(input({ overlay: many }), s, () => {})
    expect(calls.filter((c) => c.startsWith('clips')).map((c) => c.split(' ')[1])).toEqual([
      '0+2000',
      '2000+2000',
      '4000+5',
    ])
  })

  it('takes the narrator from the audio’s tags when the EPUB names none', async () => {
    const { steps: s } = steps()
    await importNarration(input({ overlay: { ...overlay(), narrator: null } }), s, () => {})
    expect(s.start).toHaveBeenCalledWith(expect.objectContaining({ narrator: 'Tag Narrator' }))
  })

  it('gives the reason when the audio can’t be read, and starts nothing', async () => {
    const { steps: s, calls } = steps({
      read: vi.fn(async () => {
        throw new AudiobookReadError({ code: 'drm' })
      }),
    })
    expect(await importNarration(input(), s, () => {})).toEqual({
      ok: false,
      reason:
        'This audiobook is copy-protected (DRM), so Folio can’t play it. Folio imports M4B and MP3 files without DRM.',
    })
    expect(calls).toEqual([])
  })

  it('gives the reason when the server refuses to start the audiobook', async () => {
    const { steps: s, calls } = steps({
      start: vi.fn(async () => ({ ok: false as const, problem: { code: 'rate' as const } })),
    })
    expect(await importNarration(input(), s, () => {})).toEqual({
      ok: false,
      reason: 'You’ve imported 10 books in the last hour. Try again later.',
    })
    expect(calls).toEqual(['read one.mp3,two.mp3'])
  })

  it('discards the audiobook when the upload, the finish, the clips or the match fails', async () => {
    const failures: [Partial<NarrationSteps>, string][] = [
      [
        {
          upload: vi.fn(async () => ({ ok: false as const, problem: { code: 'stopped' as const }, received: [0, 0] })),
        },
        'The upload stopped',
      ],
      [
        { finish: vi.fn(async () => ({ ok: false as const, problem: { code: 'server-full' as const } })) },
        'The server is short of space',
      ],
      [{ clips: vi.fn(async () => 'quota' as const) }, 'It has more than 50,000 narrated sentences.'],
      [{ clips: vi.fn(async () => 'failed' as const) }, 'Folio couldn’t save the timing of its sentences.'],
      [{ match: vi.fn(async () => null) }, 'Folio couldn’t pair it with the book.'],
    ]
    for (const [override, reason] of failures) {
      const { steps: s, calls } = steps(override)
      const result = await importNarration(input(), s, () => {})
      expect(result).toMatchObject({ ok: false, reason: expect.stringContaining(reason) })
      expect(calls.at(-1)).toBe('discard audio-1')
    }
  })

  it('gives up when the files have no blob, without starting anything', async () => {
    const { steps: s, calls } = steps()
    const result = await importNarration(input({ overlay: overlay([entry('a.mp3', mp3, false)]) }), s, () => {})
    expect(result).toEqual({ ok: false, reason: 'Its audio files are compressed inside the EPUB.' })
    expect(calls).toEqual([])
  })

  it('stops when cancelled, discarding what it started', async () => {
    const controller = new AbortController()
    const { steps: s, calls } = steps({
      upload: vi.fn(async () => {
        controller.abort()
        throw new DOMException('Cancelled', 'AbortError')
      }),
    })
    await expect(importNarration(input(), s, () => {}, controller.signal)).rejects.toThrow('Cancelled')
    expect(calls.at(-1)).toBe('discard audio-1')
  })
})

describe('the overlay client', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const answering = (status: number, body: unknown) => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }))
    vi.stubGlobal('fetch', fetch)
    return fetch
  }

  it('posts a batch of clips, and reads ok, quota and anything else as failed', async () => {
    const fetch = answering(200, { stored: 3 })
    const clips = [{ text: 'One.', file: 1, beginMs: 0, endMs: 1 }]
    expect(await sendClips('a b', 2, clips)).toBe('ok')
    expect(fetch).toHaveBeenCalledWith('/account/books/a%20b/overlay', expect.objectContaining({ method: 'POST' }))
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({
      intent: 'clips',
      from: 2,
      clips,
    })
    answering(409, { error: 'quota', max: MAX_OVERLAY_CLIPS })
    expect(await sendClips('a', 0, clips)).toBe('quota')
    answering(400, { error: 'invalid' })
    expect(await sendClips('a', 0, clips)).toBe('failed')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await sendClips('a', 0, clips)).toBe('failed')
  })

  it('asks for a match, and reads the counts or null', async () => {
    answering(200, { matched: 7, total: 9 })
    expect(await matchNarration('a', 'e')).toEqual({ matched: 7, total: 9 })
    answering(200, { matched: 'seven' })
    expect(await matchNarration('a', 'e')).toBeNull()
    answering(404, { error: 'not_found' })
    expect(await matchNarration('a', 'e')).toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    expect(await matchNarration('a', 'e')).toBeNull()
  })
})
