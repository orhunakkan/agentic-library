import { describe, expect, it } from 'vitest'
import {
  type AudiobookProblem,
  isResumable,
  problem,
  problemText as problemMessage,
  READ_REASONS,
} from '~/client/features/audiobook-import/audiobook-problems'
import { byteSize } from '~/client/lib/byte-size'
import { SERVER_UNREADABLE } from '~/shared/audiobooks/unreadable'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const problemText = (p: AudiobookProblem) => english._(problemMessage(p, (bytes) => byteSize(english, bytes), 'en'))

describe('problemText', () => {
  it('says each pick-time problem in the plan’s words', () => {
    const cases: [AudiobookProblem, string][] = [
      [problem('mixed'), 'Pick one M4B file, or the MP3 files of one audiobook.'],
      [
        problem('drm'),
        'This audiobook is copy-protected (DRM), so Folio can’t play it. Folio imports M4B and MP3 files without DRM.',
      ],
      [problem('aax'), 'Audible’s AAX files are copy-protected (DRM), so Folio can’t play them.'],
      [{ code: 'type', type: 'M4A' }, 'Folio imports audiobooks as M4B or MP3 files. This one is M4A.'],
      [{ code: 'type', type: 'FLAC' }, 'Folio imports audiobooks as M4B or MP3 files. This one is FLAC.'],
      [{ code: 'type', type: null }, 'Folio imports audiobooks as M4B or MP3 files. This one is not an audio file.'],
      [{ code: 'large', max: 1024 ** 3 }, 'This audiobook is larger than 1 GB.'],
      [{ code: 'large', max: 1.5 * 1024 ** 3 }, 'This audiobook is larger than 1.5 GB.'],
      [problem('files'), 'An audiobook can have at most 500 MP3 files.'],
      [problem('chapters'), 'This audiobook has more than 1,000 chapters.'],
      [problem('long'), 'One of this audiobook’s chapters is longer than 24 hours.'],
      [{ code: 'room', max: 1024 ** 3 }, 'Your audiobooks would go over 1 GB. Delete one to make room.'],
      [{ code: 'room', max: 100 * 1024 ** 2 }, 'Your audiobooks would go over 100 MB. Delete one to make room.'],
      [{ code: 'unreadable', reason: 'End-Of-Stream.' }, 'This file couldn’t be read: End-Of-Stream.'],
      [problem('off'), 'Audiobook imports aren’t turned on for this server yet.'],
    ]
    for (const [p, text] of cases) expect(problemText(p)).toBe(text)
  })

  it('says each server answer', () => {
    const cases: [AudiobookProblem, string][] = [
      [problem('server-full'), 'The server is short of space for audiobooks right now. Try again later.'],
      [{ code: 'books', max: 2 }, 'Your library holds up to 2 books. Delete one to import another.'],
      [problem('rate'), 'You’ve imported 10 books in the last hour. Try again later.'],
      [
        { code: 'server-unreadable', reason: 'it isn’t an M4B file' },
        'Folio couldn’t read this audiobook on the server: it isn’t an M4B file.',
      ],
      [problem('signed-out'), 'You’ve been signed out. Sign in again, then import the audiobook again.'],
      [problem('interrupted'), 'The import was interrupted. Try again.'],
      [
        problem('invalid'),
        'The audiobook couldn’t be saved as it is. Check the title, author and language, then try again.',
      ],
      [problem('stopped'), 'The upload stopped. Check your connection, then press Resume.'],
      [problem('failed'), 'Something went wrong while saving. Try again in a few minutes.'],
    ]
    for (const [p, text] of cases) expect(problemText(p)).toBe(text)
  })

  it('offers Resume only for a stopped upload', () => {
    expect(isResumable(problem('stopped'))).toBe(true)
    expect(isResumable(problem('server-full'))).toBe(false)
  })
})

describe('the reasons a file couldn’t be read', () => {
  it('says each of the browser’s and the server’s own reasons as a sentence', () => {
    for (const reason of Object.values(READ_REASONS))
      expect(problemText({ code: 'unreadable', reason })).toBe(`This file couldn’t be read: ${reason}.`)
    for (const reason of Object.values(SERVER_UNREADABLE))
      expect(problemText({ code: 'server-unreadable', reason })).toBe(
        `Folio couldn’t read this audiobook on the server: ${reason}.`,
      )
  })
})

describe('the audiobook problems in the pseudo-locale', () => {
  it('leave no English, but for Folio’s name and a format’s', () => {
    const pseudo = testI18n('en-XA')
    const size = (bytes: number) => byteSize(pseudo, bytes)
    const problems: AudiobookProblem[] = [
      ...(
        [
          'mixed',
          'drm',
          'aax',
          'files',
          'chapters',
          'long',
          'off',
          'server-full',
          'rate',
          'signed-out',
          'interrupted',
          'invalid',
          'stopped',
          'failed',
        ] as const
      ).map(problem),
      { code: 'books', max: 2 },
      { code: 'large', max: 1024 ** 3 },
      { code: 'room', max: 1024 ** 3 },
      { code: 'type', type: null },
      { code: 'type', type: 'FLAC' },
      ...Object.values(READ_REASONS).map((reason): AudiobookProblem => ({ code: 'unreadable', reason })),
      ...Object.values(SERVER_UNREADABLE).map((reason): AudiobookProblem => ({ code: 'server-unreadable', reason })),
    ]
    const texts = problems.map((p) => pseudo._(problemMessage(p, size, 'en-XA')))
    expect(untranslatedWords(texts, ['Folio', 'FLAC'])).toEqual([])
  })
})
