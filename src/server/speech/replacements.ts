import '@tanstack/react-start/server-only'
import { codePointCount } from '../../shared/lib/code-point-count.ts'
import { collapse } from '../../shared/lookup/term.ts'
import {
  type CompiledReplacements,
  compileReplacements,
  MAX_REPLACEMENTS,
  REPLACEMENT_MAX,
  type SpeechReplacement,
} from '../../shared/read-aloud/replacements.ts'
import { isUuid } from '../../shared/uuid.ts'
import type { Db, Pool } from '../db.ts'

export interface ReplacementRow extends SpeechReplacement {
  id: string
  createdAt: Date
}

/** The reader's pronunciation list, in alphabetical order. */
export const listReplacements = (db: Db, userId: number): Promise<ReplacementRow[]> =>
  db<ReplacementRow[]>`
    select id, phrase, say, created_at as "createdAt" from speech_replacements
    where user_id = ${userId} order by lower(phrase), id`

/** The reader's list, ready to apply: null when it is empty. */
export const compiledReplacementsOf = async (db: Db, userId: number): Promise<CompiledReplacements | null> =>
  compileReplacements(await listReplacements(db, userId))

/** Adds to the reader's list, unless the phrase is there already, whatever its case, or the list is full. */
export function addReplacement(
  pool: Pool,
  userId: number,
  { phrase, say }: SpeechReplacement,
): Promise<ReplacementRow | 'quota' | 'exists'> {
  return pool.begin(async (tx): Promise<ReplacementRow | 'quota' | 'exists'> => {
    await tx`select id from users where id = ${userId} for update`
    const [count] = await tx<{ kept: string }[]>`
      select count(*) as kept from speech_replacements where user_id = ${userId}`
    if (Number(count?.kept ?? 0) >= MAX_REPLACEMENTS) return 'quota'
    const [row] = await tx<ReplacementRow[]>`
      insert into speech_replacements (user_id, phrase, say) values (${userId}, ${phrase}, ${say})
      on conflict (user_id, lower(phrase)) do nothing
      returning id, phrase, say, created_at as "createdAt"`
    return row ?? 'exists'
  })
}

/** Whether there was one with this id in the reader's list to delete. */
export async function deleteReplacement(db: Db, userId: number, id: string): Promise<boolean> {
  if (!isUuid(id)) return false
  const deleted = await db`delete from speech_replacements where id = ${id} and user_id = ${userId}`
  return deleted.count > 0
}

/** A field's text with its spaces tidied, or null when it isn't clean text of at most `REPLACEMENT_MAX` characters. */
function fieldText(value: FormDataEntryValue | null): string | null {
  if (typeof value !== 'string' || !value.isWellFormed() || /\p{Cc}/u.test(value)) return null
  const text = collapse(value)
  return codePointCount(text) <= REPLACEMENT_MAX ? text : null
}

/** What the Pronunciation page's add form sent, or null when it can't be kept. An empty `say` says nothing. */
export function parseReplacement(form: FormData): SpeechReplacement | null {
  const phrase = fieldText(form.get('phrase'))
  const say = fieldText(form.get('say'))
  return phrase && say !== null ? { phrase, say } : null
}
