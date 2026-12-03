import { describe, expect, it } from 'vitest'
import {
  AUDIO_CACHE,
  AUDIO_CHECK_PREFIX,
  AUDIO_SUMMARY_HEADER,
  audioCheckKey,
  audioFileName,
  audioKeyOf,
  decodeAudioSummary,
  encodeAudioSummary,
  type OfflineAudiobook,
  offlineAudioUrl,
  parseOfflineAudiobook,
  summaryOfAudio,
} from '~/shared/offline/audio'
import { BOOK_ID, privateAudiobook } from '../../../fixtures/private-books'

const MB = 1024 * 1024

/** A saved copy of the fixture audiobook: two chapters in one M4B of 30 MB, for the account `ada`. */
const copy = (patch: Partial<OfflineAudiobook> = {}): OfflineAudiobook => {
  const page = privateAudiobook()
  return { v: 1, id: BOOK_ID, account: 'ada', page, files: page.files, bytes: 30 * MB, savedAt: 99, ...patch }
}

/** The copy as `JSON.parse` would give it back, with `change` applied to that plain value. */
const stored = (change: (value: Record<string, unknown>) => void = () => {}): unknown => {
  const value = JSON.parse(JSON.stringify(copy()))
  change(value)
  return value
}

/** An audiobook in three MP3 files, one chapter each, as its page names them. */
const threeFiles = () => {
  const files = [1, 2, 3].map((n) => ({ n, bytes: n * MB, mediaType: 'audio/mpeg' as const }))
  const page = privateAudiobook({
    type: 'mp3',
    fileCount: 3,
    files,
    chapters: files.map(({ n }) => ({ position: n, title: `Part ${n}`, fileN: n, startMs: 0, durationMs: 60_000 })),
  })
  return copy({ page, files, bytes: 6 * MB })
}

describe('the names', () => {
  it('give the cache, the copy’s entry, its check stamp and its summary header', () => {
    expect(AUDIO_CACHE).toBe('folio-audio-v1')
    expect(offlineAudioUrl(BOOK_ID)).toBe(`/offline-audio/${BOOK_ID}.json`)
    expect(AUDIO_CHECK_PREFIX).toBe('audio:')
    expect(audioCheckKey(BOOK_ID)).toBe(`audio:${BOOK_ID}`)
    expect(AUDIO_SUMMARY_HEADER).toBe('x-folio-audio')
  })

  it('name each file by its number and its type', () => {
    expect(audioFileName({ n: 1, mediaType: 'audio/mp4' })).toBe('1.m4b')
    expect(audioFileName({ n: 12, mediaType: 'audio/mpeg' })).toBe('12.mp3')
  })

  it('read a key of the audio cache back as the copy’s entry or its cover', () => {
    expect(audioKeyOf(offlineAudioUrl(BOOK_ID))).toEqual({ kind: 'copy', id: BOOK_ID })
    expect(audioKeyOf(`/account/books/${BOOK_ID}/cover`)).toEqual({ kind: 'cover', id: BOOK_ID })
    expect(audioKeyOf('/offline-audio/nav.json')).toBeNull()
    expect(audioKeyOf(`/account/books/${'-'.repeat(36)}/cover`)).toBeNull()
    expect(audioKeyOf(`/offline-audio/${BOOK_ID}/1.json`)).toBeNull()
    expect(audioKeyOf(`/account/books/${BOOK_ID}/audio/1`)).toBeNull()
    expect(audioKeyOf('/offline/u-x.json')).toBeNull()
  })
})

describe('parseOfflineAudiobook', () => {
  it('reads back a copy, as saved', () => {
    expect(parseOfflineAudiobook(stored())).toEqual(copy())
    expect(parseOfflineAudiobook(JSON.parse(JSON.stringify(threeFiles())))).toEqual(threeFiles())
  })

  it('refuses anything that isn’t a copy', () => {
    expect(parseOfflineAudiobook(null)).toBeNull()
    expect(parseOfflineAudiobook([])).toBeNull()
    expect(parseOfflineAudiobook('copy')).toBeNull()
  })

  it('refuses another version, an extra key or a missing one', () => {
    expect(parseOfflineAudiobook(stored((v) => (v.v = 2)))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => (v.extra = true)))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => delete v.savedAt))).toBeNull()
  })

  it('refuses an id that isn’t a UUID, an empty account and sizes that aren’t counts', () => {
    expect(parseOfflineAudiobook(stored((v) => (v.id = 'nav')))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => (v.account = '')))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => (v.account = 7)))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => (v.savedAt = -1)))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => (v.bytes = 1.5)))).toBeNull()
  })

  it('refuses a page of another book, or one with no player', () => {
    const other = '11111111-2222-4333-8444-555555555555'
    expect(parseOfflineAudiobook(stored((v) => ((v.page as Record<string, unknown>).id = other)))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => ((v.page as Record<string, unknown>).slug = 'u-x')))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => delete (v.page as Record<string, unknown>).player))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => ((v.page as Record<string, unknown>).title = 3)))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => (v.page = [])))).toBeNull()
  })

  it('keeps a cover only at this book’s own address', () => {
    const withCover = privateAudiobook({ withCover: true })
    const covered = (change: (page: Record<string, unknown>) => void = () => {}) => {
      const value = JSON.parse(JSON.stringify(copy({ page: withCover })))
      change(value.page)
      return value
    }
    const player = (page: Record<string, unknown>) => (page.player as { book: Record<string, unknown> }).book
    expect(parseOfflineAudiobook(covered())).not.toBeNull()
    expect(parseOfflineAudiobook(stored())).not.toBeNull()
    expect(
      parseOfflineAudiobook(covered((page) => ((page.image as { src: string }).src = 'https://example.com/c.png'))),
    ).toBeNull()
    expect(
      parseOfflineAudiobook(covered((page) => ((page.image as { src: string }).src = '/account/books/x/cover'))),
    ).toBeNull()
    expect(parseOfflineAudiobook(covered((page) => (player(page).coverUrl = 'javascript:alert(1)')))).toBeNull()
    expect(parseOfflineAudiobook(covered((page) => (page.image = 'cover.png')))).toBeNull()
  })

  it('refuses files not numbered 1 on, of another type, or an extra key in one', () => {
    const file = (patch: Record<string, unknown>) => (v: Record<string, unknown>) => {
      v.files = [{ n: 1, bytes: 30 * MB, mediaType: 'audio/mp4', ...patch }]
    }
    expect(parseOfflineAudiobook(stored(file({ n: 2 })))).toBeNull()
    expect(parseOfflineAudiobook(stored(file({ n: 0 })))).toBeNull()
    expect(parseOfflineAudiobook(stored(file({ mediaType: 'audio/ogg' })))).toBeNull()
    expect(parseOfflineAudiobook(stored(file({ bytes: -1 })))).toBeNull()
    expect(parseOfflineAudiobook(stored(file({ path: '../x' })))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => (v.files = [])))).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => (v.files = 'all')))).toBeNull()
  })

  it('refuses more than 500 files', () => {
    const files = Array.from({ length: 501 }, (_, i) => ({ n: i + 1, bytes: 1, mediaType: 'audio/mpeg' }))
    expect(parseOfflineAudiobook(stored((v) => Object.assign(v, { files, bytes: 501 })))).toBeNull()
  })

  it('refuses a total that isn’t the files’ sum', () => {
    expect(parseOfflineAudiobook(stored((v) => (v.bytes = 30 * MB + 1)))).toBeNull()
  })

  it('refuses a chapter in a file the copy hasn’t, or at another book’s address', () => {
    const episodes = (v: Record<string, unknown>) =>
      ((v.page as Record<string, unknown>).player as { episodes: unknown[] }).episodes
    expect(parseOfflineAudiobook(stored((v) => ((episodes(v)[1] as { audioUrl: string }).audioUrl += '0')))).toBeNull()
    expect(
      parseOfflineAudiobook(
        stored((v) => ((episodes(v)[1] as { audioUrl: string }).audioUrl = `/account/books/${BOOK_ID}/audio/01`)),
      ),
    ).toBeNull()
    expect(
      parseOfflineAudiobook(
        stored((v) => ((episodes(v)[0] as { audioUrl: string }).audioUrl = 'https://example.com/a.mp3')),
      ),
    ).toBeNull()
    expect(parseOfflineAudiobook(stored((v) => (episodes(v)[0] = null)))).toBeNull()
    expect(
      parseOfflineAudiobook(stored((v) => (((v.page as Record<string, unknown>).player as object) = { episodes: [] }))),
    ).toBeNull()
  })

  it('refuses files that differ from the page’s', () => {
    expect(
      parseOfflineAudiobook(
        stored((v) => ((v.page as Record<string, unknown>).files = [{ n: 1, bytes: 5, mediaType: 'audio/mp4' }])),
      ),
    ).toBeNull()
  })
})

describe('the summary', () => {
  it('holds what a list shows, and reads back', () => {
    const summary = summaryOfAudio(copy())
    expect(summary).toEqual({
      id: BOOK_ID,
      account: 'ada',
      title: 'The Waves',
      author: 'Virginia Woolf',
      bytes: 30 * MB,
      savedAt: 99,
    })
    expect(decodeAudioSummary(encodeAudioSummary(summary))).toEqual(summary)
  })

  it('reads nothing from a missing, broken or wrong header', () => {
    const summary = summaryOfAudio(copy())
    const encode = (patch: Record<string, unknown>) => encodeURIComponent(JSON.stringify({ ...summary, ...patch }))
    expect(decodeAudioSummary(null)).toBeNull()
    expect(decodeAudioSummary('%E0%A4%A')).toBeNull()
    expect(decodeAudioSummary(encode({ id: 'nav' }))).toBeNull()
    expect(decodeAudioSummary(encode({ account: '' }))).toBeNull()
    expect(decodeAudioSummary(encode({ title: null }))).toBeNull()
    expect(decodeAudioSummary(encode({ author: 1 }))).toBeNull()
    expect(decodeAudioSummary(encode({ bytes: -1 }))).toBeNull()
    expect(decodeAudioSummary(encode({ savedAt: 'now' }))).toBeNull()
  })
})
