/** What makes an audiobook's transcript: the operator's transcription server, or OpenAI on the reader's own key. */
export type TranscriptSource = 'server' | 'openai'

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

/** A character of a script written without spaces between words, so each is matched to what was said on its own. */
export const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u
