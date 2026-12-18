import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { BookA } from 'lucide-react'
import { useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { FAILED_MESSAGE, INVALID_MESSAGE } from '~/client/features/account/account-messages'
import { AccountPage, Button, Notice, Section } from '~/client/features/account/ui'
import { saveProblemMessage } from '~/client/features/flashcards/flashcard-problems'
import { placeLabel } from '~/client/features/highlights/highlight-text'
import { cn } from '~/client/lib/cn'
import { formatNumber } from '~/shared/i18n/intl-format'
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

const NOTICE_MESSAGES: Record<VocabularyNotice, MessageDescriptor> = {
  'deleted-book': msg`Deleted every word in that book.`,
  'saving-on': msg`Words you look up are saved here again.`,
  'saving-off': msg`Words you look up are no longer saved.`,
  missing: msg`Those words weren’t found. They may have been deleted already.`,
  invalid: INVALID_MESSAGE,
  unavailable: FAILED_MESSAGE,
}

const SUCCESS: readonly VocabularyNotice[] = ['deleted-book', 'saving-on', 'saving-off']

const PAGE = '/account/vocabulary'

/** The "Save words I look up" switch: a form that posts the opposite of the reader's setting, so it works without JS. */
function SavingSwitch({ on }: { on: boolean }) {
  return (
    <form method="post" action={PAGE} className="flex items-start justify-between gap-4">
      <input type="hidden" name="intent" value="save-words" />
      <input type="hidden" name="save" value={on ? 'off' : 'on'} />
      <div className="min-w-0 text-[14.5px]">
        <p id="save-words-label" className="font-medium text-ink">
          <Trans>Save words I look up</Trans>
        </p>
        <p id="save-words-hint" className="mt-1 text-muted">
          <Trans>
            Words you look up in the dictionary are kept here with their sentence and page. Turning this off keeps the
            words already saved.
          </Trans>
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
  const { t } = useLingui()
  const success = notice !== undefined && SUCCESS.includes(notice)
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Words`}
      titleTestId="vocabulary-title"
      lead={t`Words you looked up in the dictionary, by book, with the sentence you met them in.`}
      nav
    >
      {notice && (
        <Notice kind={success ? 'success' : 'error'} data-testid={success ? 'vocabulary-notice' : 'vocabulary-error'}>
          {t(NOTICE_MESSAGES[notice])}
        </Notice>
      )}
      <Section id="saving" title={t`Saving`}>
        <SavingSwitch on={saveWords} />
      </Section>
      <Section id="books" title={t`Your books`}>
        {books.length === 0 ? (
          <p className="text-[14.5px] text-muted" data-testid="vocabulary-empty">
            <Trans>No words yet. Select a word in a book and look it up in the dictionary.</Trans>
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {books.map((book) => {
              const { title } = book
              return (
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
                      <Plural value={book.words} one="# word" other="# words" />
                    </p>
                  </div>
                  <form method="post" action={PAGE} className="shrink-0">
                    <input type="hidden" name="intent" value="delete-book" />
                    <input type="hidden" name="book" value={book.slug} />
                    <Button variant="danger" data-testid="vocabulary-delete-book" data-key={book.slug}>
                      <Trans>
                        Delete all<span className="sr-only"> words for {title}</span>
                      </Trans>
                    </Button>
                  </form>
                </li>
              )
            })}
          </ul>
        )}
      </Section>
    </AccountPage>
  )
}

/** The notice after "Make cards for all": how many cards it made, or the flashcard cap it stopped at. */
function CardsMade({ notice, made, scope }: { notice: CardsNotice; made: number; scope?: 'book' | 'user' }) {
  const { t, i18n } = useLingui()
  if (notice === 'quota')
    return (
      <Notice kind="error" data-testid="vocabulary-cards-error">
        {made > 0 &&
          `${t(msg`${plural(made, { one: 'Made # flashcard first.', other: 'Made # flashcards first.' })}`)} `}
        {t(saveProblemMessage(scope === 'user' ? 'quota-user' : 'quota-book', i18n.locale))}
      </Notice>
    )
  return (
    <Notice kind="success" data-testid="vocabulary-cards-made">
      {made === 0 ? (
        t`Every word already has a card.`
      ) : (
        <Plural
          value={made}
          one="Made # flashcard. Review it on the Flashcards page."
          other="Made # flashcards. Review them on the Flashcards page."
        />
      )}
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
  const { t, i18n } = useLingui()
  const [words, setWords] = useState<WordView[]>(data.words)
  const remove = (id: string) => setWords((all) => all.filter((w) => w.id !== id))
  const replace = (word: WordView) => setWords((all) => all.map((w) => (w.id === word.id ? word : w)))
  const without = words.filter((w) => w.cardId === null).length
  const withoutCount = formatNumber(i18n.locale, without)
  const wordCount = formatNumber(i18n.locale, words.length)
  const slug = data.book.slug
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Words`}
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
          <Trans>← All books</Trans>
        </Link>
        {without > 0 && (
          <form method="post" action={PAGE}>
            <input type="hidden" name="intent" value="cards-book" />
            <input type="hidden" name="book" value={slug} />
            <Button variant="secondary" data-testid="vocabulary-cards-book">
              {t`Make cards for all (${withoutCount})`}
            </Button>
          </form>
        )}
      </div>
      <Section id="words" title={t`Words (${wordCount})`} titleTestId="vocabulary-word-count">
        {words.length === 0 ? (
          <p className="text-[14.5px] text-muted" data-testid="vocabulary-words-empty">
            <Trans>No words left in this book.</Trans>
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

/** "Make card" for a word without one, or "Card made" linking to the book's flashcards. */
function WordCard({ word, bookSlug, onCard }: { word: WordView; bookSlug: string; onCard: (word: WordView) => void }) {
  const { t, i18n } = useLingui()
  const { term } = word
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
        <Trans>
          Card made<span className="sr-only"> for {term}</span>
        </Trans>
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
        <Trans>
          Make card<span className="sr-only"> for {term}</span>
        </Trans>
      </button>
      {state !== 'idle' && state !== 'making' && (
        <span role="alert" className="basis-full text-ink" data-testid="vocabulary-word-card-error" data-key={word.id}>
          {t(saveProblemMessage(state, i18n.locale))}
        </span>
      )}
    </>
  )
}

function useWordDelete(id: string, onDeleted: () => void) {
  const [confirming, setConfirming] = useState(false)
  const [state, setState] = useState<'idle' | 'deleting' | 'failed'>('idle')

  const remove = async () => {
    setState('deleting')
    const result = await deleteWord(id)
    if (result.ok || result.problem === 'not_found') onDeleted()
    else setState('failed')
  }

  const cancel = () => {
    setConfirming(false)
    setState('idle')
  }

  return { confirming, state, ask: () => setConfirming(true), cancel, remove }
}

function DeleteWordButtons({
  wordId,
  confirming,
  deleting,
  onAsk,
  onConfirm,
  onCancel,
}: {
  wordId: string
  confirming: boolean
  deleting: boolean
  onAsk: () => void
  onConfirm: () => void
  onCancel: () => void
}) {
  if (!confirming) {
    return (
      <button type="button" onClick={onAsk} className={danger} data-testid="vocabulary-word-delete" data-key={wordId}>
        <Trans>
          Delete<span className="sr-only"> this word</span>
        </Trans>
      </button>
    )
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="text-ink">
        <Trans>Delete this word?</Trans>
      </span>
      <button
        type="button"
        onClick={onConfirm}
        disabled={deleting}
        className={danger}
        data-testid="vocabulary-word-delete-confirm"
        data-key={wordId}
      >
        <Trans>Delete</Trans>
      </button>
      <button
        type="button"
        onClick={onCancel}
        className={`${small} text-ink hover:bg-panel/60`}
        data-testid="vocabulary-word-delete-cancel"
        data-key={wordId}
      >
        <Trans>Cancel</Trans>
      </button>
    </span>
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
  const { t, i18n } = useLingui()
  const deletion = useWordDelete(word.id, onDeleted)
  const place = word.source ? placeLabel(i18n, word.source.label) : ''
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
            {t`From ${place}`}
          </AppLink>
        )}
        <span data-testid="vocabulary-word-lookups" data-key={word.id}>
          <Plural value={word.lookups} one="Looked up once" other="Looked up # times" />
        </span>
        <WordCard word={word} bookSlug={bookSlug} onCard={onCard} />
        <DeleteWordButtons
          wordId={word.id}
          confirming={deletion.confirming}
          deleting={deletion.state === 'deleting'}
          onAsk={deletion.ask}
          onConfirm={() => void deletion.remove()}
          onCancel={deletion.cancel}
        />
      </div>
      {deletion.state === 'failed' && (
        <p
          role="alert"
          className="mt-1 text-[13px] text-ink"
          data-testid="vocabulary-word-delete-error"
          data-key={word.id}
        >
          <Trans>Couldn’t delete the word. Try again.</Trans>
        </p>
      )}
    </li>
  )
}
