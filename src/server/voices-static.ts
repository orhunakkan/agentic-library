import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  FOLIO_VOICES,
  type FolioVoice,
  type FolioVoiceFile,
  filesOfVoice,
  KOKORO_FILES,
  voiceFileName,
} from '../shared/read-aloud/folio-voices.ts'
import { rangeResponse } from './byte-range.ts'
import { IMMUTABLE_CACHE_CONTROL } from './static-cache.ts'

export const VOICES_PREFIX = '/voices/'
export const VOICE_CACHE_CONTROL = IMMUTABLE_CACHE_CONTROL

const TYPES = {
  onnx: 'application/octet-stream',
  bin: 'application/octet-stream',
  json: 'application/json',
  md: 'text/markdown; charset=utf-8',
} as const

function indexVoices(voices: readonly FolioVoice[]): Map<string, FolioVoiceFile> {
  return new Map<string, FolioVoiceFile>([
    ...Object.values(KOKORO_FILES).map((file): [string, FolioVoiceFile] => [voiceFileName(file, file.shared), file]),
    ...voices.flatMap((v) => filesOfVoice(v).map((f): [string, FolioVoiceFile] => [voiceFileName(f, v.id), f])),
  ])
}

const BY_NAME = indexVoices(FOLIO_VOICES)

export interface VoiceFile {
  path: string
  type: string
  bytes: number
}

export function voiceFile(pathname: string, dir: string, voices?: readonly FolioVoice[]): VoiceFile | null {
  if (!pathname.startsWith(VOICES_PREFIX)) return null
  const name = pathname.slice(VOICES_PREFIX.length)
  const file = (voices ? indexVoices(voices) : BY_NAME).get(name)
  if (!file) return null
  const ext = name.slice(name.lastIndexOf('.') + 1) as keyof typeof TYPES
  return { path: join(dir, name), type: TYPES[ext], bytes: file.bytes }
}

export const voiceHeaders = (file: VoiceFile) => ({
  'content-type': file.type,
  'cache-control': VOICE_CACHE_CONTROL,
  'x-content-type-options': 'nosniff',
})

const notFound = () =>
  new Response('Not found', {
    status: 404,
    headers: { 'content-type': 'text/plain', 'x-content-type-options': 'nosniff' },
  })

export async function voiceResponse(request: Request, dir: string): Promise<Response> {
  const file = voiceFile(new URL(request.url).pathname, dir)
  if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) return notFound()
  const info = await stat(file.path).catch(() => null)
  if (!info?.isFile()) return notFound()
  return rangeResponse(request, file.path, info.size, voiceHeaders(file))
}
