import {
  type AudiobookChapterInput,
  type AudiobookPair,
  type AudiobookPlayerInput,
  buildPrivateAudiobookPage,
  buildPrivateBookPage,
  type PrivateAudiobookPage,
  type PrivateAudiobookPageInput,
  type PrivateBookPage,
  type PrivateBookPageInput,
} from '~/shared/content/private-book'
import { NO_DETAILS } from '~/shared/import/details'

/** A private book's id, the shape the account routes take. */
export const BOOK_ID = '0b7a1c3e-5d4f-4a2b-9c8d-1e2f3a4b5c6d'

/** When the fixtures were imported, so the dates they show are fixed. */
const READY_AT = new Date('2026-03-14T12:00:00Z')

const COVER = { width: 400, height: 600, sha256: 'a'.repeat(64), source: 'upload' } as const

/** The ids of the books a fixture is paired with: the ebook an audiobook names, and the audiobook an ebook plays. */
export const EBOOK_ID = '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b'
export const AUDIOBOOK_ID = '9c8d7e6f-5a4b-4c3d-8e2f-1a0b9c8d7e6f'

/** The audiobook an ebook fixture is paired with, as the player plays it: two chapters in two files. */
export const PAIRED_AUDIOBOOK: AudiobookPlayerInput = {
  id: AUDIOBOOK_ID,
  title: 'The Voyage Out (Unabridged)',
  author: 'Virginia Woolf',
  cover: null,
  chapters: [
    { position: 1, title: 'The Thames', fileN: 1, startMs: 0, durationMs: 600_000 },
    { position: 2, title: 'The Euphrosyne', fileN: 2, startMs: 0, durationMs: 900_000 },
  ],
}

/**
 * An imported book's page, built by the same code as the server's, with two chapters and a description, and the
 * audiobook it is paired with when given one.
 */
export function privateBook(
  input: Partial<PrivateBookPageInput> & { withCover?: boolean; audiobook?: AudiobookPlayerInput | null } = {},
): PrivateBookPage {
  const { withCover = false, audiobook = null, ...rest } = input
  return buildPrivateBookPage(
    {
      id: BOOK_ID,
      title: 'The Voyage Out',
      author: 'Virginia Woolf',
      language: 'en',
      details: { ...NO_DETAILS, description: 'A ship sails for South America.\n\nRachel learns to think.' },
      cover: withCover ? COVER : null,
      openLibraryWork: null,
      readyAt: READY_AT,
      chapters: [
        { slug: 'chapter-1', title: 'The Thames', pageCount: 3 },
        { slug: 'chapter-2', title: 'The Euphrosyne', pageCount: 2 },
      ],
      ...rest,
    },
    audiobook,
  )
}

const CHAPTERS: AudiobookChapterInput[] = [
  { position: 1, title: 'Departure', fileN: 1, startMs: 0, durationMs: 600_000 },
  { position: 2, title: 'At Sea', fileN: 1, startMs: 600_000, durationMs: 1_200_000 },
]

/**
 * An imported audiobook's page, built by the same code as the server's, with two chapters in one M4B file, and its
 * pair: unpaired with no ebooks to choose from, unless given one.
 */
export function privateAudiobook(
  input: Partial<PrivateAudiobookPageInput> & { withCover?: boolean; pair?: AudiobookPair } = {},
): PrivateAudiobookPage {
  const { withCover = false, pair = { ebook: null, choices: [] }, ...rest } = input
  return buildPrivateAudiobookPage(
    {
      id: BOOK_ID,
      title: 'The Waves',
      author: 'Virginia Woolf',
      language: 'en',
      details: { ...NO_DETAILS, description: 'Six voices, one life.' },
      cover: withCover ? { ...COVER, source: 'audio' } : null,
      openLibraryWork: null,
      readyAt: READY_AT,
      narrator: 'Juliet Stevenson',
      audioMs: 1_800_000,
      audioBytes: 30 * 1024 * 1024,
      type: 'mp4',
      fileCount: 1,
      files: [{ n: 1, bytes: 30 * 1024 * 1024, mediaType: 'audio/mp4' }],
      chapters: CHAPTERS,
      ...rest,
    },
    pair,
  )
}
