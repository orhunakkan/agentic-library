import '@tanstack/react-start/server-only'
import { MAX_CARDS_PER_BOOK, MAX_CARDS_PER_USER } from '~/shared/flashcards/limits'
import { pageIndexOf } from '~/shared/highlights/page-text'
import { MAX_WORDS_PER_BOOK, MAX_WORDS_PER_USER } from '~/shared/vocabulary/limits'
import { isBookSlug } from '../../shared/content/book-slug.ts'
import { primaryLanguage } from '../../shared/lookup/languages.ts'
import { isUuid } from '../../shared/uuid.ts'
import { recordEvent } from '../audit.ts'
import { noStoreJson, requestIp, seeOther } from '../auth.ts'
import { openTextBook } from '../books/book.ts'
import { refFor, slugOf } from '../books/ref.ts'
import type { Pool } from '../db.ts'
import { toCardView } from '../flashcards/view.ts'
import { signedInEndpoints, signedInForm } from '../signed-in.ts'
import { parseSaveWord, parseWordChange } from './input.ts'
import {
  bookWords,
  cardForWord,
  deleteBookWords,
  deleteWord,
  getSaveWords,
  getWord,
  saveWord,
  setSaveWords,
} from './store.ts'
import { toWordView } from './view.ts'

const MAX_BODY_BYTES = 8 * 1024

/** `off`: the reader turned saving words off, which a tab opened before then may not know yet. */
export type VocabularyErrorCode = 'signed_out' | 'not_found' | 'invalid' | 'quota' | 'off' | 'failed'

const words = signedInEndpoints<VocabularyErrorCode>({ maxBytes: MAX_BODY_BYTES })
const { fail } = words

/** The term lower-cased as the book's language does it, so a Turkish "İ" becomes "i". */
const termKey = (term: string, bookLanguage: string) => term.toLocaleLowerCase(primaryLanguage(bookLanguage))

export const handleWordSave = (request: Request) =>
  words.post(request, { log: 'word save', parse: parseSaveWord }, async ({ session, db, input }) => {
    const { userId } = session
    const book = await openTextBook(db, userId, input.book)
    if (!book) return fail(404, 'not_found')
    if (!(await getSaveWords(db, userId))) return fail(409, 'off')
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
      const { userId } = session
      if ('delete' in change)
        return (await deleteWord(db, userId, id)) ? noStoreJson(200, { deleted: true }) : fail(404, 'not_found')
      const word = await getWord(db, userId, id)
      const book = word && (await openTextBook(db, userId, slugOf(word.book)))
      if (!word || !book) return fail(404, 'not_found')
      const made = await cardForWord(db, userId, word)
      if (made === 'missing') return fail(404, 'not_found')
      if (made === 'limit-book') return fail(409, 'quota', { scope: 'book', max: MAX_CARDS_PER_BOOK })
      if (made === 'limit-user') return fail(409, 'quota', { scope: 'user', max: MAX_CARDS_PER_USER })
      const pages = await book.pages()
      return noStoreJson(made.created ? 201 : 200, {
        word: toWordView(made.word, pages),
        card: toCardView(made.card, pages),
        existed: !made.created,
      })
    },
  )

const PAGE = '/account/vocabulary'

/**
 * Makes a card for each of the book's words that has none, in the order they were saved, and stops at the first
 * flashcard cap. Answers the page to go back to.
 */
async function makeBookCards(db: Pool, userId: number, slug: string): Promise<string> {
  const book = await openTextBook(db, userId, slug)
  if (!book) return `${PAGE}?error=missing`
  const back = `${PAGE}?book=${slug}`
  let made = 0
  for (const word of await bookWords(db, userId, book.ref)) {
    if (word.cardId) continue
    const result = await cardForWord(db, userId, word)
    if (result === 'missing') return `${PAGE}?error=missing`
    if (typeof result === 'string')
      return `${back}&error=quota&scope=${result === 'limit-book' ? 'book' : 'user'}&made=${made}`
    if (result.created) made++
  }
  return `${back}&status=cards-made&made=${made}`
}

/** The Words page's form: delete a book's words or make cards of them, or turn saving lookups on or off. */
export const handleVocabularyForm = (request: Request) =>
  signedInForm(request, { log: 'vocabulary form', next: PAGE }, async ({ session, db, form }) => {
    const { userId } = session
    const intent = form.get('intent')
    if (intent === 'cards-book') {
      const slug = form.get('book')
      return seeOther(isBookSlug(slug) ? await makeBookCards(db, userId, slug) : `${PAGE}?error=invalid`)
    }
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
