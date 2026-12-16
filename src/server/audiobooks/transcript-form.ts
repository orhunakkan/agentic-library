import '@tanstack/react-start/server-only'
import type { TranscriptRefusal, TranscriptSource } from '../../shared/audiobooks/transcript.ts'
import { isOneOf } from '../../shared/lib/json-shape.ts'
import type { Pool } from '../db.ts'
import { wakeTranscripts } from './transcript-worker.ts'
import { deleteTranscript, resumeTranscript, startTranscript, stopTranscript } from './transcripts.ts'

export const TRANSCRIPT_INTENTS = ['transcribe', 'transcript-stop', 'transcript-resume', 'transcript-delete'] as const
export type TranscriptIntent = (typeof TRANSCRIPT_INTENTS)[number]

const SOURCES: readonly TranscriptSource[] = ['server', 'openai']

/** What each refusal is called in the query the page's notices read. */
const ERRORS: Record<TranscriptRefusal, string> = {
  missing: 'missing',
  exists: 'transcript-exists',
  narrated: 'transcript-narrated',
  too_long: 'transcript-too-long',
  no_source: 'transcript-no-source',
  limit: 'transcript-limit',
}

/**
 * Does what one of the audiobook page's transcript forms asks, and answers the query to send the reader back with. The
 * work starts at once, in this process, and goes on after the answer.
 */
export async function postTranscript(
  db: Pool,
  { userId, ip }: { userId: number; ip: string | null },
  bookId: string,
  intent: TranscriptIntent,
  form: FormData,
): Promise<string> {
  if (intent === 'transcript-stop')
    return (await stopTranscript(db, userId, bookId)) === 'ok' ? 'status=transcript-stopped' : 'error=missing'
  if (intent === 'transcript-delete')
    return (await deleteTranscript(db, userId, bookId)) === 'ok' ? 'status=transcript-deleted' : 'error=missing'
  let started: 'ok' | TranscriptRefusal
  if (intent === 'transcript-resume') started = await resumeTranscript(db, userId, bookId, ip)
  else {
    const source = form.get('source')
    if (!isOneOf(source, SOURCES)) return 'error=transcript-no-source'
    started = await startTranscript(db, userId, bookId, source, ip)
  }
  if (started !== 'ok') return `error=${ERRORS[started]}`
  wakeTranscripts(db)
  return 'status=transcribing'
}
