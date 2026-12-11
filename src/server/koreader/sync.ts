import '@tanstack/react-start/server-only'
import { privateBookSlug } from '../../shared/content/book-slug.ts'
import { type KoBook, toFolio, toKoreader } from '../../shared/koreader/position.ts'
import { isObject } from '../../shared/lib/json-shape.ts'
import { NO_STORE, requestIp, retryAfterHeader } from '../auth.ts'
import { refFor } from '../books/ref.ts'
import { getDb, isDatabaseConfigured, type Pool } from '../db.ts'
import { readJsonBody } from '../json-body.ts'
import { findSyncKey, type SyncKeyOwner } from '../opds/keys.ts'
import { takePace } from '../pace.ts'
import { logError } from '../redact.ts'
import { networkOf } from '../security.ts'
import { readingFor, saveBatch } from '../sync/store.ts'
import { type BookOutline, loadOutlines } from '../user-books.ts'
import { findByDigest, type KoreaderFile, saveKoPlace } from './files.ts'

/**
 * KOReader's progress sync (KOSync) under /koreader: KOReader's "Progress sync" plugin, given Folio's address as its
 * custom sync server, keeps its place in a book in step with Folio's. It signs in on every request with `x-auth-user`
 * (the username) and `x-auth-key` (the MD5 of an e-reader key). Nothing here reads the session cookie, so no request
 * needs the same-origin check. Every answer is JSON and kept out of caches.
 */

const MAX_PUSH_BYTES = 8 * 1024
const PROGRESS_MAX = 2000
const DEVICE_MAX = 100
const STORED_DEVICE_MAX = 60
const USERNAME_HEADER_MAX = 100
const KEY_HEADER_MAX = 64
const KOREADER_DEVICE = 'KOReader on '
/** The device_id a place read in Folio goes back to KOReader with. */
const FOLIO_DEVICE_ID = 'folio'
const DIGEST = /^[0-9a-f]{32}$/i

const json = (status: number, body: object, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'cache-control': NO_STORE, ...headers } })

const unauthorized = () => json(401, { code: 2001, message: 'Unauthorized' })
const invalid = () => json(400, { code: 2003, message: 'Invalid request' })
const limited = (retryAt: Date) =>
  json(
    429,
    { message: 'Too many requests. Try again later.' },
    { 'retry-after': retryAfterHeader(retryAt, Date.now()) },
  )

export const handleKoreaderHealthcheck = () => json(200, { state: 'OK' })

/** Readers are never registered through KOReader: accounts are made in Folio. */
export const handleKoreaderRegister = () =>
  json(403, { code: 2005, message: 'Make an e-reader key on your Folio account page and use it as the password.' })

interface SyncContext {
  db: Pool
  owner: SyncKeyOwner
}

/**
 * Serves one signed-in KOSync request. Failed sign-ins are counted by address and username together, so one reader's
 * wrong or revoked key holds back no one else behind the same address (or every reader, when the address isn't known).
 * Past 30 in 10 minutes, a wrong key gets 429 instead of 401; the right key still signs in. A key is 256 random bits,
 * so the limit isn't what keeps it from being guessed: it stops an e-reader retrying a dead key from being answered
 * 401 forever. A key past its hourly requests is refused too.
 */
async function signedIn(request: Request, log: string, work: (ctx: SyncContext) => Promise<Response>) {
  const username = request.headers.get('x-auth-user') ?? ''
  const keyMd5 = request.headers.get('x-auth-key') ?? ''
  const failures = `${requestIp(request) ?? ''} ${username.trim().toLowerCase().slice(0, USERNAME_HEADER_MAX)}`
  if (!isDatabaseConfigured()) return json(503, { code: 2000, message: 'Unavailable. Try again later.' })
  const db = getDb()
  /**
   * Counts the failure, first for the network and then for the address and username; at either limit it is 429, and
   * isn't counted past it, so one network can make at most its limit of rows however many usernames it tries.
   */
  const failed = async () => {
    const blockedUntil =
      (await takePace(db, 'kosync-sign-in-address', networkOf(requestIp(request)))) ??
      (await takePace(db, 'kosync-sign-in', failures))
    return blockedUntil ? limited(blockedUntil) : unauthorized()
  }
  try {
    if (!username || username.length > USERNAME_HEADER_MAX || !keyMd5 || keyMd5.length > KEY_HEADER_MAX)
      return await failed()
    const owner = await findSyncKey(db, username, keyMd5)
    if (!owner) return await failed()
    const retryAt = await takePace(db, 'kosync', owner.keyId)
    if (retryAt) return limited(retryAt)
    return await work({ db, owner })
  } catch (error) {
    logError(log, error)
    return json(500, { code: 2000, message: 'Something went wrong. Try again in a few minutes.' })
  }
}

export const handleKoreaderAuth = (request: Request) =>
  signedIn(request, 'koreader auth', async () => json(200, { authorized: 'OK' }))

interface Push {
  document: string
  progress: string
  percentage: number
  device: string
  deviceId: string
}

const shortString = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max

/**
 * A place as KOReader pushes it: `document` (32 hex characters), `progress` (at most 2,000 characters, or a page
 * number sent as a number, taken as its text), `percentage` (a number from 0 to 1), `device` and `device_id` (at most
 * 100 characters each). Other fields, such as `metadata`, are ignored. Null for anything else.
 */
export function parsePush(value: unknown): Push | null {
  if (!isObject(value)) return null
  const { document, percentage, device, device_id: deviceId } = value
  const progress =
    typeof value.progress === 'number' && Number.isFinite(value.progress) ? String(value.progress) : value.progress
  if (typeof document !== 'string' || !DIGEST.test(document) || !shortString(progress, PROGRESS_MAX)) return null
  if (typeof percentage !== 'number' || !(percentage >= 0 && percentage <= 1)) return null
  if (!shortString(device, DEVICE_MAX) || !shortString(deviceId, DEVICE_MAX)) return null
  return { document: document.toLowerCase(), progress, percentage, device, deviceId }
}

/** The book KOReader's places are mapped onto: its chapters' page counts, and the file's spine map or page count. */
function koBook(file: KoreaderFile, outline: BookOutline): KoBook {
  return {
    pageCounts: outline.chapters.map((chapter) => chapter.pageCount),
    format: file.format,
    fragments: file.fragments,
    pdfPages: file.pdfPages,
  }
}

/** The linked book a digest names, with its outline: null when the reader has none, or it has no chapters. */
async function linkedBook(db: Pool, userId: number, digest: string) {
  if (!DIGEST.test(digest)) return null
  const file = await findByDigest(db, userId, digest)
  const outline = file && (await loadOutlines(db, userId, [file.bookId])).get(file.bookId)
  return file && outline?.chapters.length ? { file, outline } : null
}

/**
 * `PUT /koreader/syncs/progress`: moves Folio's place in the linked book to the chapter and page KOReader's place maps
 * to, newest wins as with any device, and keeps KOReader's place as it was sent.
 */
export const handleKoreaderPush = (request: Request) =>
  signedIn(request, 'koreader push', async ({ db, owner }) => {
    const body = await readJsonBody(request, MAX_PUSH_BYTES)
    const input = body.ok ? parsePush(body.value) : null
    if (!input) return invalid()
    const linked = await linkedBook(db, owner.userId, input.document)
    if (!linked) return json(404, { message: 'This book isn’t linked in your Folio library.' })
    const { file, outline } = linked
    const place = toFolio(koBook(file, outline), input.progress, input.percentage)
    const chapter = outline.chapters[place.chapterIndex]
    const at = new Date()
    const deviceName = input.device.trim()
    const device = (deviceName ? `${KOREADER_DEVICE}${deviceName}` : 'KOReader').slice(0, STORED_DEVICE_MAX)
    await saveBatch(db, owner.userId, device, {
      reading: [
        {
          ref: refFor(privateBookSlug(file.bookId)),
          chapter: chapter?.slug ?? null,
          page: place.page,
          at: at.getTime(),
        },
      ],
      listening: [],
      settings: null,
    })
    await saveKoPlace(db, owner.userId, file.bookId, {
      progress: input.progress,
      percentage: input.percentage,
      deviceId: input.deviceId,
      at,
    })
    return json(200, { document: input.document, timestamp: Math.floor(at.getTime() / 1000) })
  })

/**
 * `GET /koreader/syncs/progress/<document>`: Folio's place in the linked book. While Folio's place is still the one
 * KOReader last sent, that place goes back as it was sent, so it is exact between KOReader devices; a place read in
 * Folio since is converted. An unknown document, or a book with no place, answers `{}`, as KOReader expects.
 */
export const handleKoreaderPull = (request: Request, document: string) =>
  signedIn(request, 'koreader pull', async ({ db, owner }) => {
    const linked = await linkedBook(db, owner.userId, document)
    const reading = linked && (await readingFor(db, owner.userId, refFor(privateBookSlug(linked.file.bookId))))
    if (!linked || !reading) return json(200, {})
    const { file, outline } = linked
    const timestamp = Math.floor(reading.at.getTime() / 1000)
    const { ko } = file
    if (ko && ko.at.getTime() >= reading.at.getTime()) {
      const device = reading.device.startsWith(KOREADER_DEVICE)
        ? reading.device.slice(KOREADER_DEVICE.length)
        : reading.device
      return json(200, {
        document,
        progress: ko.progress,
        percentage: ko.percentage,
        device,
        device_id: ko.deviceId,
        timestamp,
      })
    }
    const chapterIndex = outline.chapters.findIndex((chapter) => chapter.slug === reading.chapter)
    if (chapterIndex < 0) return json(200, {})
    const { progress, percentage } = toKoreader(koBook(file, outline), { chapterIndex, page: reading.page })
    return json(200, { document, progress, percentage, device: reading.device, device_id: FOLIO_DEVICE_ID, timestamp })
  })
