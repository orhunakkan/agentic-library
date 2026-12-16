import '@tanstack/react-start/server-only'
import type { TranscriptRefusal, TranscriptSource } from '../../shared/audiobooks/transcript.ts'
import { isOneOf } from '../../shared/lib/json-shape.ts'
import type { Pool } from '../db.ts'
import { alignAudiobook } from './align-place.ts'
import { pairedEbook } from './pairing.ts'
import { wakeTranscripts } from './transcript-worker.ts'
import { deleteTranscript, resumeTranscript, startTranscript, stopTranscript } from './transcripts.ts'

export const TRANSCRIPT_INTENTS = [
  'transcribe',
  'transcript-stop',
  'transcript-resume',
  'transcript-delete',
  'transcript-match',
] as const
export type TranscriptIntent = (typeof TRANSCRIPT_INTENTS)[number]

const SOURCES: readonly TranscriptSource[] = ['server', 'openai']

/** What each refusal is called in the query the page's notices read. */
const ERRORS: Record<TranscriptRefusal, string> = {
  missing: 'missing',
  changed: 'transcript-changed',
  exists: 'transcript-exists',
  narrated: 'transcript-narrated',
  too_long: 'transcript-too-long',
  no_source: 'transcript-no-source',
  limit: 'transcript-limit',
}

/** What each form that worked is called in the same query. */
const DONE: Record<TranscriptIntent, string> = {
  transcribe: 'transcribing',
  'transcript-stop': 'transcript-stopped',
  'transcript-resume': 'transcribing',
  'transcript-delete': 'transcript-deleted',
  'transcript-match': 'transcript-matched',
}

/** Finds the paired ebook's sentences in the transcript again, leaving the reader's own matches of other chapters. */
async function matchAgain(db: Pool, userId: number, bookId: string): Promise<'ok' | 'changed'> {
  const ebook = await pairedEbook(db, userId, bookId)
  return ebook && (await alignAudiobook(db, userId, bookId, ebook.id)) ? 'ok' : 'changed'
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
  const act = (): Promise<'ok' | TranscriptRefusal> | TranscriptRefusal => {
    switch (intent) {
      case 'transcribe': {
        const source = form.get('source')
        return isOneOf(source, SOURCES) ? startTranscript(db, userId, bookId, source, ip) : 'no_source'
      }
      case 'transcript-resume':
        return resumeTranscript(db, userId, bookId, ip)
      case 'transcript-stop':
        return stopTranscript(db, userId, bookId)
      case 'transcript-delete':
        return deleteTranscript(db, userId, bookId)
      case 'transcript-match':
        return matchAgain(db, userId, bookId)
    }
  }
  const result = await act()
  if (result !== 'ok') return `error=${ERRORS[result]}`
  if (intent === 'transcribe' || intent === 'transcript-resume') wakeTranscripts(db)
  return `status=${DONE[intent]}`
}
