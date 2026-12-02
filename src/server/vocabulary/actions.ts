import '@tanstack/react-start/server-only'
import { pageIndexOf } from '~/shared/highlights/page-text'
import { MAX_WORDS_PER_BOOK, MAX_WORDS_PER_USER } from '~/shared/vocabulary/limits'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { primaryLanguage } from '../../shared/lookup/languages.ts'
import { isUuid } from '../../shared/uuid.ts'
import { recordEvent } from '../audit.ts'
import { noStoreJson, requestIp, seeOther } from '../auth.ts'
import { openTextBook } from '../books/book.ts'
import { refFor } from '../books/ref.ts'
import { signedInEndpoints, signedInForm } from '../signed-in.ts'
import { parseSaveWord, parseWordChange } from './input.ts'
import { deleteBookWords, deleteWord, saveWord, setSaveWords } from './store.ts'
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

const PAGE = '/account/vocabulary'

/** The Words page's form: delete a book's words, or turn saving lookups on or off. */
export const handleVocabularyForm = (request: Request) =>
  signedInForm(request, { log: 'vocabulary form', next: PAGE }, async ({ session, db, form }) => {
    const { userId } = session
    const intent = form.get('intent')
    if (intent === 'delete-book') {
      const slug = form.get('book')
      if (!isBookSlug(slug)) return seeOther(`${PAGE}?error=invalid`)
      const deleted = await deleteBookWords(db, userId, refFor(slug))
      return seeOther(deleted ? `${PAGE}?status=deleted-book` : `${PAGE}?error=missing`)
    }
    const save = form.get('save')
    if (intent !== 'save-words' || (save !== 'on' && save !== 'off')) return seeOther(`${PAGE}?error=invalid`)
    const on = save === 'on'
    const previous = await setSaveWords(db, userId, on)
    if (previous !== on)
      await recordEvent(db, 'vocabulary.saving_changed', {
        userId,
        ip: requestIp(request),
        detail: { from: previous, to: on },
      })
    return seeOther(`${PAGE}?status=${on ? 'saving-on' : 'saving-off'}`)
  })
