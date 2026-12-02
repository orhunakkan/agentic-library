import { type AnswerProblem, type ChangeResult, postChange } from '~/client/lib/post'
import type { BookmarkView } from '~/shared/bookmarks/bookmarks'
import type { PagePosition } from '~/shared/content/position'

/** The problems `postChange` answers: a bookmark never goes stale. */
export type BookmarkProblem = Exclude<AnswerProblem, 'stale'>

export type BookmarkResult<T> = ChangeResult<T, BookmarkProblem>

export function createdOf<T>(body: Record<string, unknown>, status: number) {
  return body.bookmark && typeof body.bookmark === 'object'
    ? { bookmark: body.bookmark as T, created: status === 201 }
    : undefined
}

export const deletedOf = (body: Record<string, unknown>) => (body.ok === true ? true : undefined)

export function createBookmark(request: {
  book: string
  position: PagePosition
}): Promise<BookmarkResult<{ bookmark: BookmarkView; created: boolean }>> {
  return postChange('/account/bookmarks/new', request, createdOf<BookmarkView>)
}

export function deleteBookmark(id: string): Promise<BookmarkResult<true>> {
  return postChange(`/account/bookmarks/${encodeURIComponent(id)}`, { intent: 'delete' }, deletedOf)
}
