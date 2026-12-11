import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import { Layers } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { FAILED_MESSAGE, INVALID_MESSAGE } from '~/client/features/account/account-messages'
import { AccountPage, Button, Notice, Section } from '~/client/features/account/ui'
import type { BookFlashcards, FlashcardBookSummary, FlashcardView } from '~/shared/flashcards/contract'
import { formatNumber } from '~/shared/i18n/intl-format'
import { CardEditor } from './CardEditor'
import { CardList } from './CardList'
import { bookLine } from './dates'
import { saveCard } from './flashcards-client'
import { ReviewSession } from './ReviewSession'

export type FlashcardsNotice = 'deleted-book' | 'missing' | 'invalid' | 'unavailable'

const NOTICE_MESSAGES: Record<FlashcardsNotice, MessageDescriptor> = {
  'deleted-book': msg`Deleted every card in that book.`,
  missing: msg`Those cards weren’t found. They may have been deleted already.`,
  invalid: INVALID_MESSAGE,
  unavailable: FAILED_MESSAGE,
}

/** The link that downloads cards as an Anki import file. */
function AnkiExport({ href }: { href: string }) {
  return (
    <div className="mt-5 border-t border-line pt-4 text-[14.5px]">
      <a
        href={href}
        download
        data-testid="flashcards-export"
        className="font-medium text-accent underline-offset-2 hover:underline"
      >
        <Trans>Export for Anki</Trans>
      </a>
    </div>
  )
}

export function FlashcardBooksPage({ books, notice }: { books: FlashcardBookSummary[]; notice?: FlashcardsNotice }) {
  const { t, i18n } = useLingui()
  const now = new Date()
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Flashcards`}
      titleTestId="flashcards-title"
      lead={t`Cards you saved from Ask, made from your highlights and words, or wrote yourself, by book. Review the ones that are due.`}
      nav
    >
      {notice && (
        <Notice
          kind={notice === 'deleted-book' ? 'success' : 'error'}
          data-testid={notice === 'deleted-book' ? 'flashcards-deleted' : 'flashcards-error'}
        >
          {t(NOTICE_MESSAGES[notice])}
        </Notice>
      )}
      <Section id="books" title={t`Your books`}>
        {books.length === 0 ? (
          <p className="text-[14.5px] text-muted" data-testid="flashcards-empty">
            <Trans>
              No flashcards yet. In a book, open Ask and press Make flashcards, or save a quiz question as a card. In
              the reader’s Highlights tab, make a card from a highlight or write one of your own. You can also make
              cards from the words you look up, on the Words page.
            </Trans>
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {books.map((book) => {
              const { title } = book
              const due = formatNumber(i18n.locale, book.due)
              return (
                <li
                  key={book.slug}
                  className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                  data-testid="flashcards-book"
                  data-key={book.slug}
                >
                  <Layers className="mt-0.5 size-5 shrink-0 text-subtle" aria-hidden />
                  <div className="min-w-0 flex-1 text-[14.5px]">
                    {book.removed ? (
                      <p className="font-medium text-ink">{book.title}</p>
                    ) : (
                      <Link
                        to="/account/flashcards"
                        search={{ book: book.slug }}
                        className="font-medium text-ink transition hover:text-accent"
                        data-testid="flashcards-book-link"
                        data-key={book.slug}
                      >
                        {book.title}
                      </Link>
                    )}
                    <p
                      className="text-muted"
                      suppressHydrationWarning
                      data-testid="flashcards-book-count"
                      data-key={book.slug}
                    >
                      {t(bookLine(book, now, i18n.locale))}
                    </p>
                  </div>
                  {book.due > 0 && !book.removed && (
                    <Link
                      to="/account/flashcards"
                      search={{ book: book.slug }}
                      data-testid="flashcards-book-review"
                      data-key={book.slug}
                      className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-accent/12 px-3 text-[13px] font-medium text-accent transition hover:bg-accent/20"
                    >
                      <Trans>
                        Review {due}
                        <span className="sr-only"> cards in {title}</span>
                      </Trans>
                    </Link>
                  )}
                  <form method="post" action="/account/flashcards" className="shrink-0">
                    <input type="hidden" name="intent" value="delete-book" />
                    <input type="hidden" name="book" value={book.slug} />
                    <Button variant="danger" data-testid="flashcards-delete-book" data-key={book.slug}>
                      <Trans>
                        Delete all<span className="sr-only"> cards for {title}</span>
                      </Trans>
                    </Button>
                  </form>
                </li>
              )
            })}
          </ul>
        )}
        {books.length > 0 && <AnkiExport href="/account/flashcards/export" />}
      </Section>
    </AccountPage>
  )
}

/** New card, which opens the editor for a card written by hand: one with no page, due now. */
function NewCard({ book, onSaved }: { book: string; onSaved: (card: FlashcardView) => void }) {
  const { t } = useLingui()
  const [writing, setWriting] = useState(false)
  const holder = useRef<HTMLDivElement>(null)
  /** Set when the editor closes, so focus goes back to New card. */
  const refocus = useRef(false)

  useEffect(() => {
    if (writing || !refocus.current) return
    refocus.current = false
    holder.current?.querySelector('button')?.focus()
  }, [writing])

  const close = () => {
    refocus.current = true
    setWriting(false)
  }

  if (writing)
    return (
      <div className="mb-5 rounded-xl border border-line p-4">
        <CardEditor
          initial={{ front: '', back: '' }}
          look="page"
          saveLabel={t`Save card`}
          onCancel={close}
          onSave={async (text) => {
            const result = await saveCard({ book, ...text, origin: 'manual' })
            if (!result.ok) return result.problem
            if (result.value.existed) return 'exists'
            onSaved(result.value.card)
            close()
            return null
          }}
        />
      </div>
    )
  return (
    <div ref={holder} className="mb-5">
      <Button type="button" variant="secondary" data-testid="flashcards-new" onClick={() => setWriting(true)}>
        <Trans>New card</Trans>
      </Button>
    </div>
  )
}

export function BookFlashcardsPage({ data }: { data: BookFlashcards }) {
  const { t, i18n } = useLingui()
  const [cards, setCards] = useState<FlashcardView[]>(data.cards)
  const [due, setDue] = useState<FlashcardView[]>(data.due)
  const [deleted, setDeleted] = useState<string[]>([])
  const add = (card: FlashcardView) => {
    setCards((all) => [...all, card])
    setDue((all) => [...all, card])
  }
  const replace = (card: FlashcardView) => setCards((all) => all.map((c) => (c.id === card.id ? card : c)))
  const remove = (id: string) => {
    setCards((all) => all.filter((c) => c.id !== id))
    setDeleted((ids) => [...ids, id])
  }
  const count = formatNumber(i18n.locale, cards.length)
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Flashcards`}
      titleTestId="flashcards-title"
      lead={
        <AppLink
          href={data.book.href}
          data-testid="flashcards-open-book"
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          {data.book.title}
        </AppLink>
      }
    >
      <div className="mt-5 text-[14.5px]">
        <Link
          to="/account/flashcards"
          data-testid="flashcards-all-books"
          className="font-medium text-accent underline-offset-2 hover:underline"
        >
          <Trans>← All books</Trans>
        </Link>
      </div>
      {cards.length > 0 && (
        <ReviewSession
          due={due.map((d) => cards.find((c) => c.id === d.id) ?? d)}
          cards={cards}
          deleted={deleted}
          onGraded={replace}
        />
      )}
      <Section id="cards" title={t`All cards (${count})`} titleTestId="flashcards-card-count">
        <NewCard book={data.book.slug} onSaved={add} />
        {cards.length > 0 ? (
          <CardList cards={cards} onDeleted={remove} onEdited={replace} />
        ) : (
          <p className="text-[14.5px] text-muted" data-testid="flashcards-book-empty">
            <Trans>No cards in this book yet.</Trans>
          </p>
        )}
        {cards.length > 0 && <AnkiExport href={`/account/flashcards/export/${data.book.slug}`} />}
      </Section>
    </AccountPage>
  )
}
