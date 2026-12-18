/** What makes an audiobook's transcript: the operator's transcription server, or OpenAI on the reader's own key. */
export const TRANSCRIPT_SOURCES = ['server', 'openai'] as const
export type TranscriptSource = (typeof TRANSCRIPT_SOURCES)[number]

/** Why a piece of an audiobook wasn't transcribed. The last three may pass, so they are tried again. */
export type TranscribeProblem =
  | 'key_rejected'
  | 'billing'
  | 'no_key'
  | 'no_model'
  | 'no_times'
  | 'bad_audio'
  | 'file_missing'
  | 'busy'
  | 'unreachable'
  | 'failed'

/**
 * Why a transcript wasn't started, or anything done to it: no such audiobook, it has one already, it has the timings of
 * a narrated EPUB, it is too long, what would make it isn't set up, the day's limit is reached, or it `changed`, so it
 * isn't in the state the page showed, as when it was done just before the reader pressed Stop.
 */
export type TranscriptRefusal = 'missing' | 'changed' | 'exists' | 'narrated' | 'too_long' | 'no_source' | 'limit'

/** An audiobook's transcript as its page shows it, or what could make one. */
export type TranscriptView =
  | { state: 'none'; sources: TranscriptSource[] }
  | {
      state: 'waiting' | 'stopped' | 'failed' | 'done'
      source: TranscriptSource
      /** How many of its pieces are transcribed, of how many. */
      done: number
      pieces: number
      /** Why the last try failed, or the whole; null when nothing has. */
      problem: TranscribeProblem | null
      /** How many of the paired ebook's sentences it marks, of how many; null until that was tried. */
      marks: { matched: number; sentences: number } | null
    }

/** A character of a script written without spaces between words, so each is matched to what was said on its own. */
export const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
