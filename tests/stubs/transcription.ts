import { readFileSync } from 'node:fs'

/** A transcription request as a stub read it: its text fields by name, lists under their first value, and its file. */
export interface SeenTranscription {
  fields: Record<string, string>
  file: { name: string; type: string; bytes: number }
}

/** What a stub answers a transcription request: a status and a JSON body. `signal` aborts when the caller hangs up. */
export type TranscriptionAnswer = (
  request: SeenTranscription,
  signal: AbortSignal,
) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>

/** The multipart body of a transcription request, read as bytes, or null when it isn't one with a file. */
export async function readTranscription(body: Uint8Array, contentType: string): Promise<SeenTranscription | null> {
  let form: FormData
  try {
    form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData()
  } catch {
    return null
  }
  const file = form.get('file')
  if (!(file instanceof File)) return null
  const fields: Record<string, string> = {}
  for (const [name, value] of form) if (typeof value === 'string') fields[name] ??= value
  return { fields, file: { name: file.name, type: file.type, bytes: file.size } }
}

/** What whisper.cpp answered for a few seconds of speech, in its own shape: tokens, two of them parts of one word. */
export const WHISPER_ANSWER: unknown = JSON.parse(
  readFileSync(new URL('./transcription/whisper-cpp.json', import.meta.url), 'utf8'),
)
