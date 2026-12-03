import { MAX_AUDIO_FILES } from '../audiobooks/limits'
import { privateBookHref, privateBookSlug } from '../content/book-slug'
import type { AudiobookFile, PrivateAudiobookPage } from '../content/private-book'
import { exactly, isInt, isObject } from '../lib/json-shape'
import { isUuid } from '../uuid'
import { decodeHeader, isCount } from './summary'

/** The page data of each downloaded audiobook, and its cover; the audio itself is in the Origin Private File System. */
export const AUDIO_CACHE = 'folio-audio-v1'
export const AUDIO_COPY_VERSION = 1
export const AUDIO_SUMMARY_HEADER = 'x-folio-audio'

/** The folder in the Origin Private File System that holds a folder of files for each downloaded audiobook. */
export const AUDIO_FOLDER = 'folio-audio'

const ROOT = '/offline-audio/'

/** A downloaded audiobook: its page, as the server built it, and the files kept on this device, for one account. */
export interface OfflineAudiobook {
  v: typeof AUDIO_COPY_VERSION
  id: string
  account: string
  page: PrivateAudiobookPage
  files: AudiobookFile[]
  bytes: number
  savedAt: number
}

/** What a list of copies shows, kept in the entry's header so listing never reads the page. */
export interface AudioCopySummary {
  id: string
  account: string
  title: string
  author: string
  bytes: number
  savedAt: number
}

/** The copy's entry in the audio cache, written once every file is whole. */
export const offlineAudioUrl = (id: string) => `${ROOT}${id}.json`

/** A copy's key in the offline-checked stamps, beside the private books' slugs and the repositories'. */
export const AUDIO_CHECK_PREFIX = 'audio:'
export const audioCheckKey = (id: string) => `${AUDIO_CHECK_PREFIX}${id}`

export const audioFileName = (file: Pick<AudiobookFile, 'n' | 'mediaType'>) =>
  `${file.n}.${file.mediaType === 'audio/mp4' ? 'm4b' : 'mp3'}`

/** What a key in the audio cache holds: a copy's entry, or its cover. */
export type AudioKey = { kind: 'copy' | 'cover'; id: string } | null

const COVER = /^\/account\/books\/([0-9a-f-]{36})\/cover$/

export function audioKeyOf(pathname: string): AudioKey {
  const cover = COVER.exec(pathname)?.[1]
  if (cover) return isUuid(cover) ? { kind: 'cover', id: cover } : null
  if (!pathname.startsWith(ROOT) || !pathname.endsWith('.json')) return null
  const id = pathname.slice(ROOT.length, -'.json'.length)
  return isUuid(id) ? { kind: 'copy', id } : null
}

const isId = (value: unknown): value is string => typeof value === 'string' && isUuid(value)

const MEDIA_TYPES: readonly unknown[] = ['audio/mp4', 'audio/mpeg']

/** Files numbered 1 on, with nothing but a size and a type each, at most `MAX_AUDIO_FILES`. */
function isFileList(value: unknown): value is AudiobookFile[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_AUDIO_FILES) return false
  return value.every(
    (file, i) =>
      isObject(file) &&
      exactly(file, ['n', 'bytes', 'mediaType']) &&
      file.n === i + 1 &&
      isCount(file.bytes) &&
      MEDIA_TYPES.includes(file.mediaType),
  )
}

const sameFiles = (a: readonly AudiobookFile[], b: unknown) =>
  Array.isArray(b) &&
  a.length === b.length &&
  a.every((file, i) => {
    const other: unknown = b[i]
    return isObject(other) && other.n === file.n && other.bytes === file.bytes && other.mediaType === file.mediaType
  })

/** Whether every chapter plays from one of the copy's files, at this book's own address. */
function playsFromFiles(id: string, player: unknown, count: number): boolean {
  if (!isObject(player) || !isObject(player.book) || player.book.slug !== privateBookSlug(id)) return false
  const { episodes } = player
  if (!Array.isArray(episodes) || episodes.length === 0) return false
  const prefix = `${privateBookHref(id)}/audio/`
  return episodes.every((episode) => {
    if (!isObject(episode) || typeof episode.id !== 'string' || typeof episode.audioUrl !== 'string') return false
    if (!episode.audioUrl.startsWith(prefix)) return false
    const n = episode.audioUrl.slice(prefix.length)
    return /^[1-9]\d*$/.test(n) && isInt(Number(n), 1, count)
  })
}

/**
 * Whether the page's cover, and the player's, are this book's own: its cover route, or the player's drawn cover. The
 * copy is read back from storage, so it is held to the addresses the server gives, as the chapters' are.
 */
function coversAreOwn(id: string, page: Record<string, unknown>): boolean {
  const own = new RegExp(`^${privateBookHref(id)}/cover\\?v=[0-9a-f]{8}$`)
  const image = page.image
  if (image !== null && !(isObject(image) && typeof image.src === 'string' && own.test(image.src))) return false
  const book = isObject(page.player) && isObject(page.player.book) ? page.player.book : null
  const coverUrl = book?.coverUrl
  return typeof coverUrl === 'string' && (own.test(coverUrl) || coverUrl.startsWith('data:image/svg+xml'))
}

const KEYS = ['v', 'id', 'account', 'page', 'files', 'bytes', 'savedAt']

export function parseOfflineAudiobook(value: unknown): OfflineAudiobook | null {
  if (!isObject(value) || !exactly(value, KEYS) || value.v !== AUDIO_COPY_VERSION) return null
  const { id, account, page, files, bytes, savedAt } = value
  if (!isId(id) || typeof account !== 'string' || account === '') return null
  if (!isCount(bytes) || !isCount(savedAt) || !isFileList(files)) return null
  if (files.reduce((sum, file) => sum + file.bytes, 0) !== bytes) return null
  if (!isObject(page) || page.id !== id || page.slug !== privateBookSlug(id)) return null
  if (typeof page.title !== 'string' || typeof page.author !== 'string') return null
  if (!sameFiles(files, page.files) || !playsFromFiles(id, page.player, files.length)) return null
  if (!coversAreOwn(id, page)) return null
  return value as unknown as OfflineAudiobook
}

export function summaryOfAudio(copy: OfflineAudiobook): AudioCopySummary {
  const { id, account, page, bytes, savedAt } = copy
  return { id, account, title: page.title, author: page.author, bytes, savedAt }
}

export const encodeAudioSummary = (summary: AudioCopySummary) => encodeURIComponent(JSON.stringify(summary))

export function decodeAudioSummary(value: string | null): AudioCopySummary | null {
  const parsed = decodeHeader(value)
  if (!parsed) return null
  const { id, account, title, author, bytes, savedAt } = parsed
  if (!isId(id) || typeof account !== 'string' || account === '') return null
  if (typeof title !== 'string' || typeof author !== 'string' || !isCount(bytes) || !isCount(savedAt)) return null
  return { id, account, title, author, bytes, savedAt }
}
