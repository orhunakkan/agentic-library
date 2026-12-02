import '@tanstack/react-start/server-only'
import { fromStored } from '~/shared/content/position'
import { type BookPage, pageIndexOf } from '~/shared/highlights/page-text'
import type { WordView } from '~/shared/vocabulary/contract'
import type { WordRow } from './store.ts'

export function toWordView(row: WordRow, pages: readonly BookPage[] | null): WordView {
  const page = pages ? pages[pageIndexOf(pages, fromStored(row.chapter, row.page))] : undefined
  return {
    id: row.id,
    term: row.term,
    lemma: row.lemma,
    language: row.language,
    sentence: row.sentence,
    definition: row.definition,
    source: page ? { pageHref: page.href, label: page.label } : null,
    cardId: row.cardId,
    lookups: row.lookups,
    createdAt: row.createdAt.toISOString(),
  }
}
