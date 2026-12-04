import type { ChapterMap } from '../../shared/audiobooks/chapter-map.ts'
import { MAX_AUDIO_CHAPTERS } from '../../shared/audiobooks/limits.ts'
import { isUuid } from '../../shared/uuid.ts'

export type PairForm =
  | { intent: 'pair'; ebook: string }
  | { intent: 'unpair' }
  | { intent: 'rematch' }
  | { intent: 'chapter-map'; map: ChapterMap }
  | { problem: 'invalid' }

const INVALID = { problem: 'invalid' } as const

/** An audio chapter's field, `c<position>` with the position from 1 and no leading zero. */
const CHAPTER_FIELD = /^c([1-9]\d{0,3})$/
/** A text chapter index, 0 to 999, or empty for "not in the ebook". */
const TEXT_INDEX = /^(0|[1-9]\d{0,2})?$/

/**
 * The chapter matches: one `c<position>` field per audio chapter, from 1 with no gap, each empty or a text chapter
 * index. Whether the indexes fit the books is checked when the map is saved.
 */
function parseMap(form: FormData): ChapterMap | null {
  const map: ChapterMap = []
  let fields = 0
  for (const [name, value] of form) {
    if (name === 'intent') continue
    const position = CHAPTER_FIELD.exec(name)?.[1]
    if (!position || typeof value !== 'string' || !TEXT_INDEX.test(value)) return null
    const i = Number(position) - 1
    if (i >= MAX_AUDIO_CHAPTERS || map[i] !== undefined) return null
    map[i] = value === '' ? null : Number(value)
    fields++
  }
  /** As many fields as the highest position, none repeated, so every position from 1 is there. */
  return fields > 0 && fields === map.length ? map : null
}

/**
 * The book form's pair, unpair, chapter matches and rematch posts: `intent`, and the fields its intent takes.
 * Anything else is invalid.
 */
export function parsePairForm(form: FormData): PairForm {
  /** A pair has exactly its two fields and an unpair or rematch its one, so a repeated or extra field fails the count. */
  const names = [...form.keys()]
  const intent = form.getAll('intent')
  if (intent.length !== 1) return INVALID
  if (intent[0] === 'unpair' || intent[0] === 'rematch') return names.length === 1 ? { intent: intent[0] } : INVALID
  if (intent[0] === 'chapter-map') {
    const map = parseMap(form)
    return map ? { intent: 'chapter-map', map } : INVALID
  }
  const ebook = form.get('ebook')
  if (intent[0] !== 'pair' || names.length !== 2 || typeof ebook !== 'string' || !isUuid(ebook)) return INVALID
  return { intent: 'pair', ebook }
}
