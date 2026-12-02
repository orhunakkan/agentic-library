import { Link } from '@tanstack/react-router'
import { BookA } from 'lucide-react'
import { useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { AccountPage, Button, Notice, Section } from '~/client/features/account/ui'
import { saveProblemText } from '~/client/features/flashcards/flashcard-problems'
import { cn } from '~/client/lib/cn'
import type { BookVocabulary, WordBookSummary, WordView } from '~/shared/vocabulary/contract'
import { deleteWord, makeCard, type VocabularyProblem } from './vocabulary-client'

export const VOCABULARY_NOTICES = [
  'deleted-book',
  'saving-on',
  'saving-off',
  'missing',
  'invalid',
  'unavailable',
] as const

export type VocabularyNotice = (typeof VOCABULARY_NOTICES)[number]

/** What making every card of a book came to, on the book's page. */
export type CardsNotice = 'cards-made' | 'quota'

const NOTICE_TEXT: Record<VocabularyNotice, string> = {
  'deleted-book': 'Deleted every word in that book.',
  'saving-on': 'Words you look up are saved here again.',
  'saving-off': 'Words you look up are no longer saved.',
  missing: 'Those words weren’t found. They may have been deleted already.',
  invalid: 'That request wasn’t understood. Try again.',
  unavailable: 'Something went wrong. Try again in a few minutes.',
}

const SUCCESS: readonly VocabularyNotice[] = ['deleted-book', 'saving-on', 'saving-off']

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

const PAGE = '/account/vocabulary'

/** The "Save words I look up" switch: a form that posts the opposite of the reader's setting, so it works without JS. */
function SavingSwitch({ on }: { on: boolean }) {
  return (
    <form method="post" action={PAGE} className="flex items-start justify-between gap-4">
      <input type="hidden" name="intent" value="save-words" />
      <input type="hidden" name="save" value={on ? 'off' : 'on'} />
      <div className="min-w-0 text-[14.5px]">
        <p id="save-words-label" className="font-medium text-ink">
          Save words I look up
        </p>
        <p id="save-words-hint" className="mt-1 text-muted">
          Words you look up in the dictionary are kept here with their sentence and page. Turning this off keeps the
          words already saved.
        </p>
      </div>
      <button
        type="submit"
        role="switch"
        aria-checked={on}
        aria-labelledby="save-words-label"
        aria-describedby="save-words-hint"
        data-testid="vocabulary-save-words"
        className="grid min-h-11 shrink-0 place-items-center rounded-full px-1 focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span
          aria-hidden
          className={cn('relative block h-6 w-11 rounded-full transition-colors', on ? 'bg-accent-fill' : 'bg-line')}
        >
          <span
            className={cn(
              'absolute top-0.5 left-0.5 size-5 rounded-full bg-surface shadow-sm transition-transform',
              on && 'translate-x-5',
            )}
          />
        </span>
      </button>
    </form>
  )
}

export function VocabularyBooksPage({
  books,
  saveWords,
  notice,
}: {
  books: WordBookSummary[]
  saveWords: boolean
  notice?: VocabularyNotice
}) {
  const success = notice !== undefined && SUCCESS.includes(notice)
  return (
    <AccountPage
      eyebrow="Account"
      title="Words"
      titleTestId="vocabulary-title"
      lead="Words you looked up in the dictionary, by book, with the sentence you met them in."
      nav
    >
      {notice && (
        <Notice kind={success ? 'success' : 'error'} data-testid={success ? 'vocabulary-notice' : 'vocabulary-error'}>
          {NOTICE_TEXT[notice]}
        </Notice>
      )}
      <Section id="saving" title="Saving">
        <SavingSwitch on={saveWords} />
      </Section>
      <Section id="books" title="Your books">
        {books.length === 0 ? (
          <p className="text-[14.5px] text-muted" data-testid="vocabulary-empty">
            No words yet. Select a word in a book and look it up in the dictionary.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {books.map((book) => (
              <li
                key={book.slug}
                className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                data-testid="vocabulary-book"
                data-key={book.slug}
              >
                <BookA className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
                <div className="min-w-0 flex-1 text-[14.5px]">
                  {book.removed ? (
                    <p className="font-medium text-ink">{book.title}</p>
                  ) : (
                    <Link
                      to={PAGE}
                      search={{ book: book.slug }}
                      className="font-medium text-ink transition hover:text-accent"
                      data-testid="vocabulary-book-link"
                      data-key={book.slug}
                    >
                      {book.title}
                    </Link>
                  )}
                  <p className="text-muted" data-testid="vocabulary-book-count" data-key={book.slug}>
                    {count(book.words, 'word', 'words')}
                  </p>
                </div>
                <form method="post" action={PAGE} className="shrink-0">
                  <input type="hidden" name="intent" value="delete-book" />
                  <input type="hidden" name="book" value={book.slug} />
                  <Button variant="danger" data-testid="vocabulary-delete-book" data-key={book.slug}>
                    Delete all<span className="sr-only"> words for {book.title}</span>
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </AccountPage>
  )
}

/** The notice after "Make cards for all": how many cards it made, or the flashcard cap it stopped at. */
function CardsMade({ notice, made, scope }: { notice: CardsNotice; made: number; scope?: 'book' | 'user' }) {
  const cards = count(made, 'flashcard', 'flashcards')
  if (notice === 'quota')
    return (
      <Notice kind="error" data-testid="vocabulary-cards-error">
        {made > 0 && `Made ${cards} first. `}
        {saveProblemText(scope === 'user' ? 'quota-user' : 'quota-book')}
      </Notice>
    )
  return (
    <Notice kind="success" data-testid="vocabulary-cards-made">
      {made === 0
        ? 'Every word already has a card.'
        : `Made ${cards}. Review ${made === 1 ? 'it' : 'them'} on the Flashcards page.`}
    </Notice>
  )
}

export function BookVocabularyPage({
  data,
  notice,
  made = 0,
  scope,
}: {
  data: BookVocabulary
  notice?: CardsNotice
  made?: number
  scope?: 'book' | 'user'
}) {
  const [words, setWords] = useState<WordView[]>(data.words)
  const remove = (id: string) => setWords((all) => all.filter((w) => w.id !== id))
  const replace = (word: WordView) => setWords((all) => all.map((w) => (w.id === word.id ? word : w)))
  const without = words.filter((w) => w.cardId === null).length
  const slug = data.book.slug
  return (
    <AccountPage
      eyebrow="Account"
      title="Words"
      titleTestId="vocabulary-title"
      lead={
        <AppLink
          href={data.book.href}
          data-testid="vocabulary-open-book"
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          {data.book.title}
        </AppLink>
      }
    >
      {notice && <CardsMade notice={notice} made={made} scope={scope} />}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 text-[14.5px]">
        <Link
          to={PAGE}
          data-testid="vocabulary-all-books"
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          ← All books
        </Link>
        {without > 0 && (
          <form method="post" action={PAGE}>
            <input type="hidden" name="intent" value="cards-book" />
            <input type="hidden" name="book" value={slug} />
            <Button variant="secondary" data-testid="vocabulary-cards-book">
              Make cards for all ({without.toLocaleString('en-GB')})
            </Button>
          </form>
        )}
      </div>
      <Section id="words" title={`Words (${words.length.toLocaleString('en-GB')})`} titleTestId="vocabulary-word-count">
        {words.length === 0 ? (
          <p className="text-[14.5px] text-muted" data-testid="vocabulary-words-empty">
            No words left in this book.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {words.map((word) => (
              <WordItem
                key={word.id}
                word={word}
                bookSlug={slug}
                bookLanguage={data.book.language}
                onDeleted={() => remove(word.id)}
                onCard={replace}
              />
            ))}
          </ul>
        )}
      </Section>
    </AccountPage>
  )
}

const small =
  'inline-flex min-h-9 items-center rounded-full px-3 text-[13px] font-medium transition disabled:opacity-50'
const danger = `${small} text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40`

const lookedUp = (n: number) => (n === 1 ? 'Looked up once' : `Looked up ${n.toLocaleString('en-GB')} times`)

/** "Make card" for a word without one, or "Card made" linking to the book's flashcards. */
function WordCard({ word, bookSlug, onCard }: { word: WordView; bookSlug: string; onCard: (word: WordView) => void }) {
  const [state, setState] = useState<'idle' | 'making' | VocabularyProblem>('idle')
  const make = async () => {
    setState('making')
    const result = await makeCard(word.id)
    if (result.ok) onCard(result.value.word)
    setState(result.ok ? 'idle' : result.problem)
  }
  if (word.cardId)
    return (
      <Link
        to="/account/flashcards"
        search={{ book: bookSlug }}
        data-testid="vocabulary-word-card"
        data-key={word.id}
        className="text-accent underline-offset-2 hover:underline"
      >
        Card made<span className="sr-only"> for {word.term}</span>
      </Link>
    )
  return (
    <>
      <button
        type="button"
        onClick={() => void make()}
        disabled={state === 'making'}
        className={`${small} text-accent hover:bg-accent/12`}
        data-testid="vocabulary-word-make-card"
        data-key={word.id}
      >
        Make card<span className="sr-only"> for {word.term}</span>
      </button>
      {state !== 'idle' && state !== 'making' && (
        <span role="alert" className="basis-full text-ink" data-testid="vocabulary-word-card-error" data-key={word.id}>
          {saveProblemText(state)}
        </span>
      )}
    </>
  )
}

function WordItem({
  word,
  bookSlug,
  bookLanguage,
  onDeleted,
  onCard,
}: {
  word: WordView
  bookSlug: string
  bookLanguage: string
  onDeleted: () => void
  onCard: (word: WordView) => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [state, setState] = useState<'idle' | 'deleting' | 'failed'>('idle')
  const remove = async () => {
    setState('deleting')
    const result = await deleteWord(word.id)
    if (result.ok || result.problem === 'not_found') onDeleted()
    else setState('failed')
  }
  return (
    <li className="py-4 text-[14.5px] first:pt-0 last:pb-0" data-testid="vocabulary-word" data-key={word.id}>
      <h3 className="font-semibold text-ink [overflow-wrap:anywhere]" lang={word.language}>
        {word.term}
        {word.lemma && <span className="font-normal text-muted"> · {word.lemma}</span>}
      </h3>
      <p className="mt-1 leading-relaxed text-muted [overflow-wrap:anywhere]">{word.definition}</p>
      {word.sentence && (
        <blockquote
          lang={bookLanguage}
          className="mt-2 border-l-2 border-line pl-3 font-serif leading-relaxed text-ink [overflow-wrap:anywhere]"
        >
          {word.sentence}
        </blockquote>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
        {word.source && (
          <AppLink
            href={word.source.pageHref}
            preload={false}
            data-testid="vocabulary-word-source"
            data-key={word.id}
            className="text-accent underline-offset-2 hover:underline"
          >
            From {word.source.label}
          </AppLink>
        )}
        <span data-testid="vocabulary-word-lookups" data-key={word.id}>
          {lookedUp(word.lookups)}
        </span>
        <WordCard word={word} bookSlug={bookSlug} onCard={onCard} />
        {confirming ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="text-ink">Delete this word?</span>
            <button
              type="button"
              onClick={() => void remove()}
              disabled={state === 'deleting'}
              className={danger}
              data-testid="vocabulary-word-delete-confirm"
              data-key={word.id}
            >
              Delete
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirming(false)
                setState('idle')
              }}
              className={`${small} text-ink hover:bg-panel/60`}
              data-testid="vocabulary-word-delete-cancel"
              data-key={word.id}
            >
              Cancel
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className={danger}
            data-testid="vocabulary-word-delete"
            data-key={word.id}
          >
            Delete<span className="sr-only"> this word</span>
          </button>
        )}
      </div>
      {state === 'failed' && (
        <p
          role="alert"
          className="mt-1 text-[13px] text-ink"
          data-testid="vocabulary-word-delete-error"
          data-key={word.id}
        >
          Couldn’t delete the word. Try again.
        </p>
      )}
    </li>
  )
}
