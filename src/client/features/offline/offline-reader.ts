import { ACCOUNT_KEY } from '~/client/features/sync/local'
import { readItem } from '~/client/lib/storage-keys'
import { buildReaderView, type ReaderView } from '~/shared/content/reader-view'
import type { CoverStyle } from '~/shared/content/schema'
import type { OfflineBook } from '~/shared/offline/book'
import { type SpeechChapterData, speechChapter } from '~/shared/read-aloud/speech-text'
import { readMarks } from './marks-store'
import { mayOpen, type OfflineEnv, offlineEnv, readCopy, removeDownload } from './store'

export class OfflineMissing extends Error {
  name = 'OfflineMissing'
  constructor(readonly slug: string) {
    super(`${slug} is not downloaded on this device`)
  }
}

export const isOfflineMissing = (error: unknown): error is OfflineMissing =>
  error instanceof Error && error.name === 'OfflineMissing'

export interface OfflineReaderPage {
  view: ReaderView
  cover: CoverStyle
  audio: null
  offlineVersion: string
  offline: true
  /**
   * The account that may highlight and bookmark in the copy offline: this device's account, when the book's snapshot
   * is that account's; otherwise null, and the reader shows neither.
   */
  offlineAccount: string | null
}

/** This device's account, when the book's highlights and bookmarks kept here are that account's. */
async function offlineAccountFor(slug: string, env: OfflineEnv): Promise<string | null> {
  const account = readItem(env.storage, ACCOUNT_KEY)
  if (!account) return null
  const marks = await readMarks(slug, env)
  return marks?.account === account ? account : null
}

async function openCopy(slug: string, env: OfflineEnv): Promise<OfflineBook> {
  const copy = await readCopy(slug, env)
  if (!copy) throw new OfflineMissing(slug)
  if (!mayOpen(slug, env)) {
    await removeDownload(slug, env)
    throw new OfflineMissing(slug)
  }
  return copy
}

export async function readerPageFromCopy(
  slug: string,
  part: string,
  pageNumber: string | undefined,
  env: OfflineEnv = offlineEnv(),
): Promise<OfflineReaderPage> {
  const copy = await openCopy(slug, env)
  const view = buildReaderView(copy.context, copy.content, part, pageNumber)
  if (!view) throw new OfflineMissing(slug)
  return {
    view,
    cover: copy.cover,
    audio: null,
    offlineVersion: copy.version,
    offline: true,
    offlineAccount: await offlineAccountFor(slug, env),
  }
}

export async function speechFromCopy(
  slug: string,
  chapter: number,
  env: OfflineEnv = offlineEnv(),
): Promise<SpeechChapterData> {
  const copy = await openCopy(slug, env)
  const found = speechChapter(copy.content, chapter)
  if (!found) throw new OfflineMissing(slug)
  return { book: copy.speech, chapter: found }
}
