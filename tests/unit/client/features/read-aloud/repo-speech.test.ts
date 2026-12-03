import { describe, expect, it, vi } from 'vitest'
import {
  isRepoSpeechKey,
  registerRepoSpeech,
  repoSpeechData,
  repoSpeechKey,
  withRepoSpeech,
} from '~/client/features/read-aloud/repo-speech'
import { privateBookSlug } from '~/shared/content/book-slug'

const REPO = { id: '7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f', owner: 'folio-test', name: 'sample' }
const TEXT = { text: 'Guide\nInstall it.', blocks: [{ start: 0, end: 5, kind: 'heading' as const }] }

describe('repoSpeechKey', () => {
  it('names a file to read by its repository and path, and tells such keys from a book’s', () => {
    const key = repoSpeechKey(REPO.id, 'docs/My guide.md')
    expect(key).toBe(`repo:${REPO.id}:docs%2FMy%20guide.md`)
    expect(isRepoSpeechKey(key)).toBe(true)
    expect(isRepoSpeechKey('pride-and-prejudice')).toBe(false)
    expect(isRepoSpeechKey(privateBookSlug('6f1c0000-0000-4000-8000-000000000000'))).toBe(false)
  })
})

describe('repoSpeechData', () => {
  it('is a book of one chapter of one page: the file’s text, under the repository’s name and the path', () => {
    const data = repoSpeechData(REPO, 'docs/guide.md', TEXT, 'en-GB')
    const key = repoSpeechKey(REPO.id, 'docs/guide.md')
    expect(data.book).toMatchObject({
      slug: key,
      title: 'folio-test/sample',
      author: 'docs/guide.md',
      href: `/account/repos/${REPO.id}?path=docs%2Fguide.md`,
      language: 'en-GB',
      chapterTitles: ['docs/guide.md'],
      image: null,
    })
    expect(data.book.coverUrl).toMatch(/^data:image\/svg\+xml/)
    expect(data.chapter).toEqual({
      index: 0,
      slug: 'file',
      title: 'docs/guide.md',
      number: null,
      chapterCount: 1,
      pages: [
        {
          position: { chapter: 'file', page: 1 },
          href: `/account/repos/${REPO.id}?path=docs%2Fguide.md`,
          label: 'docs/guide.md',
          ...TEXT,
        },
      ],
    })
  })
})

describe('withRepoSpeech', () => {
  it('answers a registered file’s key from memory, before asking the server', async () => {
    const server = vi.fn(async () => ({ ok: false as const, reason: 'failed' as const }))
    const fetch = withRepoSpeech(server)
    const data = repoSpeechData(REPO, 'README.md', TEXT, 'en')
    registerRepoSpeech(data.book.slug, data)
    expect(await fetch(data.book.slug, 0)).toEqual({ ok: true, data })
    expect(await fetch(data.book.slug, 1)).toEqual({ ok: false, reason: 'not-found' })
    expect(await fetch(repoSpeechKey(REPO.id, 'never-shown.md'), 0)).toEqual({ ok: false, reason: 'not-found' })
    expect(server).not.toHaveBeenCalled()
    await fetch('essays', 2)
    expect(server).toHaveBeenCalledWith('essays', 2)
  })

  it('keeps the latest files only', async () => {
    const fetch = withRepoSpeech(async () => ({ ok: false, reason: 'failed' }))
    const keys = Array.from({ length: 10 }, (_, i) => {
      const data = repoSpeechData(REPO, `f${i}.md`, TEXT, 'en')
      registerRepoSpeech(data.book.slug, data)
      return data.book.slug
    })
    expect((await fetch(keys[0] as string, 0)).ok).toBe(false)
    expect((await fetch(keys[9] as string, 0)).ok).toBe(true)
  })
})
