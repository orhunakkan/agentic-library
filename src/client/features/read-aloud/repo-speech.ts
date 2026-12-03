import { coverUrlOf, privateCover } from '~/shared/content/private-book'
import type { RepoView } from '~/shared/github-repos/contract'
import { repoHref } from '~/shared/github-repos/links'
import type { SpeechChapterData, SpeechPageText } from '~/shared/read-aloud/speech-text'
import type { FetchResult } from './controller'

const PREFIX = 'repo:'

/**
 * The key read aloud reads a repository's Markdown file under, in place of a book's slug. Read aloud keeps no place
 * for such a key, nor syncs one: the server has no kind of listening place for a file.
 */
export const repoSpeechKey = (repoId: string, path: string) => `${PREFIX}${repoId}:${encodeURIComponent(path)}`

export const isRepoSpeechKey = (key: string) => key.startsWith(PREFIX)

/** The chapter slug a file's one page is read under. */
const FILE_CHAPTER = 'file'

/**
 * A Markdown file as read aloud reads a book: the repository as its title and the path as its author, and one chapter
 * of one page whose text is the file's preview, as `mdText` reads it, so the sentence marked is the one said.
 */
export function repoSpeechData(
  repo: Pick<RepoView, 'id' | 'owner' | 'name'>,
  path: string,
  text: SpeechPageText,
  language: string,
): SpeechChapterData {
  const title = `${repo.owner}/${repo.name}`
  const href = repoHref(repo.id, path)
  return {
    book: {
      slug: repoSpeechKey(repo.id, path),
      title,
      author: path,
      href,
      coverUrl: coverUrlOf(null, title, path),
      cover: privateCover(title),
      image: null,
      language,
      chapterTitles: [path],
    },
    chapter: {
      index: 0,
      slug: FILE_CHAPTER,
      title: path,
      number: null,
      chapterCount: 1,
      pages: [{ position: { chapter: FILE_CHAPTER, page: 1 }, href, label: path, ...text }],
    },
  }
}

/** The files the viewer showed, newest last: enough to go back a few files and still listen. */
const FILES_KEPT = 8
const files = new Map<string, SpeechChapterData>()

/** Keeps a file's speech in memory, for read aloud to find by its key: online or offline, it is what the page shows. */
export function registerRepoSpeech(key: string, data: SpeechChapterData): void {
  files.delete(key)
  files.set(key, data)
  while (files.size > FILES_KEPT) files.delete(files.keys().next().value as string)
}

/** A chapter fetch that answers a repository file's key from memory, and asks `fetch` for anything else. */
export function withRepoSpeech(
  fetch: (book: string, chapter: number) => Promise<FetchResult>,
): (book: string, chapter: number) => Promise<FetchResult> {
  return async (book, chapter) => {
    if (!isRepoSpeechKey(book)) return fetch(book, chapter)
    const data = files.get(book)
    return data && chapter === 0 ? { ok: true, data } : { ok: false, reason: 'not-found' }
  }
}
