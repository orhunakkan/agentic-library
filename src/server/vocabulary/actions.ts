import '@tanstack/react-start/server-only'
import { pageIndexOf } from '~/shared/highlights/page-text'
import { MAX_WORDS_PER_BOOK, MAX_WORDS_PER_USER } from '~/shared/vocabulary/limits'
import { primaryLanguage } from '../../shared/lookup/languages.ts'
import { isUuid } from '../../shared/uuid.ts'
import { noStoreJson } from '../auth.ts'
import { openTextBook } from '../books/book.ts'
import { signedInEndpoints } from '../signed-in.ts'
import { parseSaveWord, parseWordChange } from './input.ts'
import { deleteWord, saveWord } from './store.ts'
import { toWordView } from './view.ts'

const MAX_BODY_BYTES = 8 * 1024

export type VocabularyErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'quota' | 'failed'

const words = signedInEndpoints<VocabularyErrorCode>({ maxBytes: MAX_BODY_BYTES })
const { fail } = words

/** The term lower-cased as the book's language does it, so a Turkish "İ" becomes "i". */
const termKey = (term: string, bookLanguage: string) => term.toLocaleLowerCase(primaryLanguage(bookLanguage))

export const handleWordSave = (request: Request) =>
  words.post(request, { log: 'word save', parse: parseSaveWord }, async ({ session, db, input }) => {
    const { userId } = session
    const book = await openTextBook(db, userId, input.book)
    if (!book) return fail(404, 'not_found')
    const pages = await book.pages()
    const page = pages[pageIndexOf(pages, input.position)]
    if (!page) return fail(400, 'invalid')
    const result = await saveWord(db, userId, book.ref, {
      chapter: page.chapterSlug,
      page: page.page,
      term: input.term,
      termKey: termKey(input.term, book.language),
      lemma: input.lemma,
      language: input.language,
      sentence: input.sentence,
      definition: input.definition,
    })
    if (result === 'missing') return fail(404, 'not_found')
    if (result === 'limit-book') return fail(409, 'quota', { scope: 'book', max: MAX_WORDS_PER_BOOK })
    if (result === 'limit-user') return fail(409, 'quota', { scope: 'user', max: MAX_WORDS_PER_USER })
    return noStoreJson(result.created ? 201 : 200, { word: toWordView(result.row, pages), existed: !result.created })
  })

export const handleWordChange = (request: Request, id: string) =>
  words.post(
    request,
    {
      log: 'word change',
      before: () => (isUuid(id) ? undefined : fail(404, 'not_found')),
      parse: parseWordChange,
    },
    async ({ session, db, input: change }) => {
      if (!('delete' in change)) return fail(400, 'invalid')
      return (await deleteWord(db, session.userId, id)) ? noStoreJson(200, { deleted: true }) : fail(404, 'not_found')
    },
  )
