import { Trans, useLingui } from '@lingui/react/macro'
import { Check, Headphones } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { seriesNumberIn } from '~/client/features/book-details/book-facts'
import { cn } from '~/client/lib/cn'
import type { ShelfBook } from '~/shared/content/library'
import { AppLink } from './AppLink'
import { BookCover } from './BookCover'

/** How a card is ticked instead of opened: the id of the form its checkbox belongs to, and whether it is ticked. */
export interface SelectableCard {
  form: string
  checked: boolean
  onChange: (checked: boolean) => void
}

/** Stops Enter on a checkbox from submitting its form, which browsers do as if the form's first button was pressed. */
export function keepFromSubmitting(event: KeyboardEvent) {
  if (event.key === 'Enter') event.preventDefault()
}

/** A book on a shelf: a link to it, or with `selectable`, a checkbox to pick it with. */
export function BookCard({
  book,
  large,
  selectable,
}: {
  book: ShelfBook
  large?: boolean
  selectable?: SelectableCard
}) {
  if (selectable) {
    return (
      <label
        className="group relative block cursor-pointer rounded-xl outline-offset-4 outline-accent has-[:focus-visible]:outline-2"
        data-testid="book-card"
        data-key={book.slug}
      >
        <CardFace book={book} large={large} />
        <input
          type="checkbox"
          name="book"
          value={book.slug}
          form={selectable.form}
          checked={selectable.checked}
          onChange={(e) => selectable.onChange(e.target.checked)}
          onKeyDown={keepFromSubmitting}
          data-testid="book-card-select"
          className="peer absolute top-1 left-1 size-11 cursor-pointer scroll-mt-40 scroll-mb-80 appearance-none outline-none"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute top-3 left-3 flex size-7 items-center justify-center rounded-lg border-2 border-body bg-surface text-transparent shadow peer-checked:border-accent-fill peer-checked:bg-accent-fill peer-checked:text-on-accent"
        >
          <Check className="hidden size-4 group-has-[:checked]:block" strokeWidth={3} />
        </span>
      </label>
    )
  }
  return (
    <AppLink
      href={book.href}
      viewTransition
      className="group block outline-none"
      data-testid="book-card"
      data-key={book.slug}
    >
      <CardFace book={book} large={large} />
    </AppLink>
  )
}

function CardFace({ book, large }: { book: ShelfBook; large?: boolean }) {
  const { i18n } = useLingui()
  return (
    <>
      <div className="transition duration-200 ease-out group-hover:-translate-y-1 group-focus-visible:-translate-y-1">
        <BookCover
          title={book.title}
          author={book.author}
          cover={book.cover}
          image={book.image}
          transitionName={`cover-${book.slug}`}
          className="shadow-[0_12px_28px_-14px_rgb(0_0_0/0.6)] ring-accent ring-offset-2 ring-offset-page group-focus-visible:ring-2"
        />
      </div>
      <p
        className={cn(
          'mt-3 line-clamp-2 leading-[1.3] font-semibold text-ink transition group-hover:text-accent',
          large ? 'text-[16px]' : 'text-[15px]',
        )}
      >
        {book.title}
      </p>
      <p className="mt-0.5 truncate text-[13px] text-subtle">{book.author}</p>
      {book.series && (
        <p className="mt-0.5 truncate text-[13px] text-subtle" data-testid="book-card-series">
          {book.series.number === null
            ? book.series.name
            : `${book.series.name} · ${seriesNumberIn(i18n.locale, book.series.number)}`}
        </p>
      )}
      {book.hasAudio && (
        <p className="mt-1.5 inline-flex items-center gap-1.5 text-[12px] font-semibold text-hue-cyan-ink">
          <Headphones className="size-[13px]" aria-hidden />
          <Trans>Audiobook</Trans>
        </p>
      )}
    </>
  )
}
