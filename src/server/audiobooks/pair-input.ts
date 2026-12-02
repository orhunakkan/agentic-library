import { isUuid } from '../../shared/uuid.ts'

export type PairForm = { intent: 'pair'; ebook: string } | { intent: 'unpair' } | { problem: 'invalid' }

const INVALID = { problem: 'invalid' } as const

/** The book form's pair and unpair posts: `intent`, and for a pair the ebook's id. Anything else is invalid. */
export function parsePairForm(form: FormData): PairForm {
  /** A pair has exactly its two fields and an unpair its one, so a repeated or extra field fails the count. */
  const names = [...form.keys()]
  const intent = form.get('intent')
  const ebook = form.get('ebook')
  if (intent === 'unpair') return names.length === 1 ? { intent } : INVALID
  if (intent !== 'pair' || names.length !== 2 || typeof ebook !== 'string' || !isUuid(ebook)) return INVALID
  return { intent, ebook }
}
