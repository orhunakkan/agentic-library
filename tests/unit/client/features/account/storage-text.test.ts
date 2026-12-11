import { describe, expect, it } from 'vitest'
import { storageLines as linesIn, OVER_LIMIT } from '~/client/features/account/storage-text'
import { type AccountStorage, DEFAULT_LIMITS } from '~/shared/limits/limits'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const storageLines = (storage: AccountStorage) => linesIn(storage, english)

const MiB = 1024 ** 2
const GiB = 1024 ** 3
const HOSTED = { ...DEFAULT_LIMITS, userAudioBytes: GiB, audiobookBytes: GiB, userPictureBytes: 100 * MiB }

const storage = (over: Partial<AccountStorage> = {}): AccountStorage => ({
  bookCount: 3,
  articleCount: 12,
  audioBytes: 412 * MiB,
  pictureBytes: 40 * MiB,
  audiobooks: true,
  limits: HOSTED,
  ...over,
})

describe('storageLines', () => {
  it('says each line as a count or a size against its limit, with its meter', () => {
    expect(storageLines(storage())).toEqual([
      { key: 'books', label: 'Books', text: '3 of 25 books', value: 3, max: 25, over: false },
      { key: 'articles', label: 'Saved articles', text: '12 of 500 saved articles', value: 12, max: 500, over: false },
      {
        key: 'audio',
        label: 'Audiobooks',
        text: '412 MB of 1 GB of audiobooks',
        value: 412 * MiB,
        max: GiB,
        over: false,
      },
      {
        key: 'pictures',
        label: 'Pictures',
        text: '40 MB of 100 MB of pictures',
        value: 40 * MiB,
        max: 100 * MiB,
        over: false,
      },
    ])
  })

  it('counts one of one in the singular, and nothing used as 0', () => {
    const limits = { ...HOSTED, books: 1, articles: 1 }
    const [books, articles, audio] = storageLines(storage({ bookCount: 0, articleCount: 1, audioBytes: 0, limits }))
    expect(books?.text).toBe('0 of 1 book')
    expect(articles?.text).toBe('1 of 1 saved article')
    expect(audio?.text).toBe('0 KB of 1 GB of audiobooks')
  })

  it('writes a thousand or more without grouping, as it did before translation', () => {
    const limits = { ...HOSTED, books: 2000, articles: 1500 }
    const [books, articles] = storageLines(storage({ bookCount: 1200, articleCount: 1000, limits }))
    expect(books?.text).toBe('1200 of 2000 books')
    expect(articles?.text).toBe('1000 of 1500 saved articles')
  })

  it('leaves out the audiobooks when they are off on this server', () => {
    expect(storageLines(storage({ audiobooks: false })).map((line) => line.key)).toEqual([
      'books',
      'articles',
      'pictures',
    ])
  })

  it('shows a full meter and says so when usage is past a lowered limit', () => {
    const [books, , audio] = storageLines(storage({ bookCount: 30, audioBytes: 2 * GiB }))
    expect(books).toMatchObject({ text: '30 of 25 books', value: 25, max: 25, over: true })
    expect(audio).toMatchObject({ text: '2 GB of 1 GB of audiobooks', value: GiB, max: GiB, over: true })
    const [full] = storageLines(storage({ bookCount: 25 }))
    expect(full).toMatchObject({ value: 25, over: false })
    expect(english._(OVER_LIMIT)).toBe('Over the limit, delete some to add more.')
  })
})

describe('storageLines in the pseudo-locale', () => {
  it('leaves no English in a label or a line', () => {
    const lines = linesIn(storage({ bookCount: 1 }), testI18n('en-XA'))
    expect(untranslatedWords(lines.flatMap((line) => [line.label, line.text]))).toEqual([])
  })
})
