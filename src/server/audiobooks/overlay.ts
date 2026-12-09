import '@tanstack/react-start/server-only'
import { MAX_AUDIO_FILES, MAX_FILE_MS } from '../../shared/audiobooks/limits.ts'
import {
  CLIP_BATCH,
  MAX_OVERLAY_CLIPS,
  OVERLAY_REQUEST_BYTES,
  type OverlayClipInput,
  type OverlayRequest,
} from '../../shared/audiobooks/overlay.ts'
import { MAX_CLIP_TEXT } from '../../shared/import/limits.ts'
import { exactly, isInt, isObject } from '../../shared/lib/json-shape.ts'
import { isUuid } from '../../shared/uuid.ts'
import { noStoreJson } from '../auth.ts'
import type { Pool } from '../db.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { type PairResult, pairAudiobook } from './pairing.ts'

export type AddClipsResult = 'ok' | 'missing' | 'invalid' | 'quota'

/**
 * Stores a batch of the reader's ready audiobook's read-along clips, numbered on from `from`. Refused as 'invalid'
 * when `from` isn't the number of clips stored (a gap or a repeat), or a clip names a file the audiobook hasn't;
 * 'quota' past `MAX_OVERLAY_CLIPS`. The audiobook's row is locked, so two batches can't both take one number.
 */
export function addClips(
  pool: Pool,
  userId: number,
  audiobookId: string,
  from: number,
  clips: readonly OverlayClipInput[],
): Promise<AddClipsResult> {
  return pool.begin(async (tx): Promise<AddClipsResult> => {
    const [book] = await tx<{ id: string }[]>`
      select id from user_books
      where id = ${audiobookId} and user_id = ${userId} and status = 'ready' and format = 'audio'
      for update`
    if (!book) return 'missing'
    const [{ stored } = { stored: 0 }] = await tx<{ stored: number }[]>`
      select count(*)::int as stored from user_book_overlay_clips where book_id = ${audiobookId}`
    if (from !== stored) return 'invalid'
    if (from + clips.length > MAX_OVERLAY_CLIPS) return 'quota'
    const files = new Set(
      (await tx<{ n: number }[]>`select n from user_book_audio_files where book_id = ${audiobookId}`).map((f) => f.n),
    )
    if (clips.some((clip) => !files.has(clip.file))) return 'invalid'
    await tx`
      insert into user_book_overlay_clips (book_id, seq, file_n, start_ms, end_ms, text)
      select ${audiobookId}, ${from} + m.i - 1, m.file_n, m.start_ms, m.end_ms, m.text
      from unnest(
        ${clips.map((c) => c.file)}::int[],
        ${clips.map((c) => c.beginMs)}::int[],
        ${clips.map((c) => c.endMs)}::int[],
        ${clips.map((c) => c.text)}::text[]
      ) with ordinality as m (file_n, start_ms, end_ms, text, i)`
    return 'ok'
  })
}

export type MatchResult = { matched: number; total: number } | Exclude<PairResult, 'ok'>

/**
 * Finds the reader's audiobook's clips on their ebook's pages, pairing the two first (or again, which matches afresh)
 * as `pairAudiobook` does. Answers how many clips were found of how many, or why the pair was refused.
 */
export async function matchOverlay(
  pool: Pool,
  userId: number,
  audiobookId: string,
  ebookId: string,
): Promise<MatchResult> {
  const paired = await pairAudiobook(pool, userId, audiobookId, ebookId)
  if (paired !== 'ok') return paired
  const [counts] = await pool<{ matched: number; total: number }[]>`
    select count(ebook_chapter)::int as matched, count(*)::int as total
    from user_book_overlay_clips where book_id = ${audiobookId}`
  return counts ?? { matched: 0, total: 0 }
}

/** A clip's text as stored: one to `MAX_CLIP_TEXT` characters, well-formed, with no NUL, which Postgres refuses. */
const isClipText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length >= 1 &&
  value.length <= MAX_CLIP_TEXT &&
  value.isWellFormed() &&
  !value.includes('\u0000')

function clipOf(value: unknown): OverlayClipInput | null {
  if (!isObject(value) || !exactly(value, ['text', 'file', 'beginMs', 'endMs'])) return null
  const { text, file, beginMs, endMs } = value
  if (!isClipText(text) || !isInt(file, 1, MAX_AUDIO_FILES) || !isInt(beginMs, 0, MAX_FILE_MS)) return null
  return isInt(endMs, beginMs + 1, MAX_FILE_MS) ? { text, file, beginMs, endMs } : null
}

/** The body of `POST /account/books/<id>/overlay`, or null when it isn't one. */
export function parseOverlayBody(value: unknown): OverlayRequest | null {
  if (!isObject(value)) return null
  if (value.intent === 'match') {
    const { ebook } = value
    return exactly(value, ['intent', 'ebook']) && typeof ebook === 'string' && isUuid(ebook)
      ? { intent: 'match', ebook }
      : null
  }
  if (value.intent !== 'clips' || !exactly(value, ['intent', 'from', 'clips'])) return null
  const { from, clips } = value
  if (!isInt(from, 0, MAX_OVERLAY_CLIPS) || !Array.isArray(clips) || !clips.length || clips.length > CLIP_BATCH)
    return null
  const parsed = clips.map(clipOf)
  return parsed.every((clip) => clip !== null) ? { intent: 'clips', from, clips: parsed } : null
}

const overlays = signedInEndpoints<'signed_out' | 'invalid' | 'not_found' | 'failed' | 'quota'>({
  maxBytes: OVERLAY_REQUEST_BYTES,
})

/**
 * `POST /account/books/<audiobook id>/overlay`: the importer of a narrated EPUB sends the clips of the audiobook it
 * made in batches, then the ebook to find them in. The audiobook and the ebook must be the reader's own.
 */
export const handleOverlay = (request: Request, id: string) =>
  overlays.post(
    request,
    {
      log: 'read-along clips',
      before: () => (isUuid(id) ? undefined : overlays.fail(404, 'not_found')),
      parse: parseOverlayBody,
    },
    async ({ session, db, input }) => {
      if (input.intent === 'match') {
        const matched = await matchOverlay(db, session.userId, id, input.ebook)
        if (matched === 'taken') return overlays.fail(400, 'invalid')
        return typeof matched === 'string' ? overlays.fail(404, 'not_found') : noStoreJson(200, matched)
      }
      const added = await addClips(db, session.userId, id, input.from, input.clips)
      if (added === 'missing') return overlays.fail(404, 'not_found')
      if (added === 'invalid') return overlays.fail(400, 'invalid')
      if (added === 'quota') return overlays.fail(409, 'quota', { max: MAX_OVERLAY_CLIPS })
      return noStoreJson(200, { stored: input.from + input.clips.length })
    },
  )
