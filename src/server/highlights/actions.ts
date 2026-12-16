import '@tanstack/react-start/server-only'
import { contextAt } from '~/shared/highlights/anchor'
import { parseHighlightFilter } from '~/shared/highlights/filter'
import { MAX_HIGHLIGHTS_PER_BOOK, MAX_HIGHLIGHTS_PER_USER } from '~/shared/highlights/limits'
import { pageIndexOf } from '~/shared/highlights/page-text'
import { tagsFromText } from '~/shared/highlights/tags'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { noStoreJson, seeOther } from '../auth.ts'
import { openTextBook } from '../books/book.ts'
import { type BookRef, refFor, slugOf } from '../books/ref.ts'
import { scheduleReadwisePush } from '../readwise/schedule.ts'
import { signedInEndpoints, signedInForm } from '../signed-in.ts'
import { nudgeWebhooks } from '../webhooks/schedule.ts'
import { parseBookUpdate } from './change.ts'
import { parseCreate } from './input.ts'
import {
  createHighlight,
  deleteForBook,
  deleteHighlight,
  getHighlight,
  isHighlightId,
  updateHighlight,
} from './store.ts'
import { toView } from './view.ts'

const MAX_CREATE_BYTES = 64 * 1024
const MAX_UPDATE_BYTES = 16 * 1024

export type HighlightErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'stale' | 'quota' | 'failed'

const highlights = signedInEndpoints<HighlightErrorCode>({ maxBytes: MAX_UPDATE_BYTES })
const { fail } = highlights

export const handleCreate = (request: Request) =>
  highlights.post(
    request,
    { log: 'highlight create', body: { json: MAX_CREATE_BYTES }, parse: parseCreate },
    async ({ session, db, input }) => {
      const { userId } = session
      const book = await openTextBook(db, userId, input.book)
      if (!book) return fail(404, 'not_found')
      const pages = await book.pages()
      const page = pages[pageIndexOf(pages, input.position)]
      if (!page || input.end > page.text.length) return fail(400, 'invalid')
      const context = contextAt(page.text, input.start, input.end)
      if (context.exact !== input.text) return fail(409, 'stale')
      const result = await createHighlight(db, userId, book.ref, {
        id: input.id,
        chapter: page.chapterSlug,
        page: page.page,
        start: input.start,
        end: input.end,
        ...context,
        color: input.color,
        style: input.style,
        note: input.note,
        tags: input.tags,
      })
      if (result === 'missing') return fail(404, 'not_found')
      if (result === 'limit-book') return fail(409, 'quota', { scope: 'book', max: MAX_HIGHLIGHTS_PER_BOOK })
      if (result === 'limit-user') return fail(409, 'quota', { scope: 'user', max: MAX_HIGHLIGHTS_PER_USER })
      if (result === 'taken') return fail(409, 'invalid')
      if (result.created) {
        scheduleReadwisePush(userId)
        nudgeWebhooks()
      }
      return noStoreJson(result.created ? 201 : 200, { highlight: toView(result.row, pages) })
    },
  )

export const handleChange = (request: Request, id: string) =>
  highlights.post(
    request,
    {
      log: 'highlight change',
      before: () => (isHighlightId(id) ? undefined : fail(404, 'not_found')),
      parse: parseBookUpdate,
    },
    async ({ session, db, input }) => {
      const { userId } = session
      if (input.intent === 'delete') {
        if (!(await deleteHighlight(db, userId, id))) return fail(404, 'not_found')
        nudgeWebhooks()
        return noStoreJson(200, { ok: true })
      }
      const { color, style, note, tags } = input
      const row = await updateHighlight(db, userId, id, { color, style, note, tags })
      if (!row) return fail(404, 'not_found')
      scheduleReadwisePush(userId)
      nudgeWebhooks()
      const book = await openTextBook(db, userId, slugOf(row.book))
      return noStoreJson(200, { highlight: toView(row, (await book?.pages()) ?? null) })
    },
  )

const PAGE = '/account/highlights'

/** The book's list on the Highlights page, with `outcome` and the filter the form carried, as the reader left it. */
function backToBook(book: BookRef, outcome: Record<string, string>, form: FormData): Response {
  const back = new URLSearchParams({ book: slugOf(book), ...outcome })
  /** A field the form didn't send is none; FormData answers null for it, which the filter reads as the tag "null". */
  const field = (name: string) => form.get(name) ?? undefined
  const { q, color, noted, tag } = parseHighlightFilter({
    q: field('q'),
    color: field('color'),
    noted: field('noted'),
    tag: field('tag'),
  })
  if (q) back.set('q', q)
  if (color) back.set('color', color)
  if (noted) back.set('noted', '1')
  if (tag) back.set('tag', tag)
  return seeOther(`${PAGE}?${back}`)
}

export const handleHighlightsForm = (request: Request) =>
  signedInForm(request, { log: 'highlights form', next: PAGE }, async ({ session, db, form }) => {
    const intent = form.get('intent')
    const id = form.get('id')
    const slug = form.get('book')
    if (intent === 'delete' && typeof id === 'string' && isHighlightId(id)) {
      const row = await getHighlight(db, session.userId, id)
      if (!row || !(await deleteHighlight(db, session.userId, id))) return seeOther(`${PAGE}?error=missing`)
      nudgeWebhooks()
      return backToBook(row.book, { status: 'deleted' }, form)
    }
    const text = form.get('tags')
    if (intent === 'tags' && typeof id === 'string' && isHighlightId(id) && typeof text === 'string') {
      const row = await getHighlight(db, session.userId, id)
      if (!row) return seeOther(`${PAGE}?error=missing`)
      const tags = tagsFromText(text)
      if (!tags) return backToBook(row.book, { error: 'tags' }, form)
      if (!(await updateHighlight(db, session.userId, id, { tags }))) return seeOther(`${PAGE}?error=missing`)
      scheduleReadwisePush(session.userId)
      nudgeWebhooks()
      return backToBook(row.book, { status: 'tagged' }, form)
    }
    if (intent === 'delete-book' && isBookSlug(slug)) {
      const deleted = await deleteForBook(db, session.userId, refFor(slug))
      if (deleted) nudgeWebhooks()
      return seeOther(deleted ? `${PAGE}?status=deleted-book` : `${PAGE}?error=missing`)
    }
    return seeOther(`${PAGE}?error=invalid`)
  })
