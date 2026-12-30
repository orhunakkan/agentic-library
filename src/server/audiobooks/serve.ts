import '@tanstack/react-start/server-only'
import { stat } from 'node:fs/promises'
import { titleFileBase } from '../../shared/import/slug.ts'
import { isUuid } from '../../shared/uuid.ts'
import { sessionForRequest } from '../auth.ts'
import { rangeResponse } from '../byte-range.ts'
import { getDb, isDatabaseConfigured } from '../db.ts'
import { logError } from '../redact.ts'
import { parseFileNumber } from './actions.ts'
import { audiobooksDir, audioPath } from './files.ts'
import { type MediaType, readyAudioFile, typeOfMedia } from './store.ts'

const AUDIO_HEADERS = {
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
  'cache-control': 'private, no-store',
} as const

const audioText = (status: number, text: string) =>
  new Response(text, { status, headers: { 'content-type': 'text/plain', ...AUDIO_HEADERS } })

const notFound = () => audioText(404, 'Not found')

/**
 * Audiobook files found missing, so each is logged once. Two processes: safe: each process logs it once, so twice at
 * most.
 */
const missingLogged = new Set<string>()

/**
 * The name to save an audiobook's file as: its title's slug, numbered when the book has several files, with M4B's
 * extension for an M4B file (as Folio takes M4B only) and MP3's otherwise.
 */
export function audioFileName(
  file: { title: string; fileCount: number; mediaType: MediaType },
  fileNumber: number,
): string {
  const base = titleFileBase(file.title)
  const extension = file.mediaType === 'audio/mp4' ? 'm4b' : 'mp3'
  return file.fileCount > 1 ? `${base}-${fileNumber}.${extension}` : `${base}.${extension}`
}

function logMissingOnce(path: string, fileNumber: number): void {
  if (missingLogged.has(path)) return
  missingLogged.add(path)
  logError('audiobook serve', new Error(`a ready audiobook's file ${fileNumber} is missing`))
}

export async function serveAudio(request: Request, id: string, number: string): Promise<Response> {
  const fileNumber = parseFileNumber(number)
  if (!isUuid(id) || fileNumber === null || !isDatabaseConfigured()) return notFound()
  const root = await audiobooksDir()
  if (!root) return notFound()
  const session = await sessionForRequest(request)
  if (!session) return notFound()
  try {
    const file = await readyAudioFile(getDb(), session.userId, id, fileNumber)
    if (!file) return notFound()
    const path = audioPath(root, session.userId, id, fileNumber, typeOfMedia(file.mediaType))
    const info = await stat(path).catch(() => null)
    if (!info?.isFile()) {
      logMissingOnce(path, fileNumber)
      return notFound()
    }
    const download = new URL(request.url).searchParams.get('download') === '1'
    return rangeResponse(request, path, info.size, {
      'content-type': file.mediaType,
      ...AUDIO_HEADERS,
      ...(download && { 'content-disposition': `attachment; filename="${audioFileName(file, fileNumber)}"` }),
    })
  } catch (error) {
    logError('audiobook serve', error)
    return audioText(503, 'Unavailable')
  }
}
