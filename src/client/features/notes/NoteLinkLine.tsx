import { Trans, useLingui } from '@lingui/react/macro'
import { BookOpen, Unlink } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { Button, Notice } from '~/client/features/account/ui'
import { DialogTitle, Modal } from '~/client/features/admin/ConfirmDialog'
import { pageLabelText } from '~/client/lib/page-label'
import type { NoteLinkView } from '~/shared/notes/contract'
import { unlinkNote } from './notes-client'

/** How much of a highlight's passage the line quotes. */
const PASSAGE_CHARS = 80

/** The first `max` characters of `text`, with an ellipsis when it goes on. */
export const excerpt = (text: string, max = PASSAGE_CHARS) =>
  text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`

const ACTION = 'inline-flex items-center gap-1 font-medium text-accent underline-offset-2 hover:underline'

/** The book's title, as the line names it. */
const BookTitle = ({ title }: { title: string }) => <cite className="font-medium text-ink not-italic">{title}</cite>

/**
 * What a new note will be attached to, under its title: the book's title until the note is made (`made`), and after.
 * The note's own page shows its place once it is opened again.
 */
export function NewNoteLinkLine({ bookTitle, made }: { bookTitle: string; made: boolean }) {
  const book = <BookTitle title={bookTitle} />
  return (
    <p className="-mt-2 mb-4 text-[14px] text-muted" data-testid="note-link">
      {made ? <Trans>On {book}</Trans> : <Trans>New note on {book}</Trans>}
    </p>
  )
}

/** The sentence naming where a stored note sits: book, page, highlight, or a page the book no longer has. */
function LinkSummary({ link, book, pageLabel }: { link: NoteLinkView; book: ReactNode; pageLabel: string | null }) {
  if (!link.place) {
    if (link.kind === 'passage') {
      return <Trans>On a highlight in {book}. Its page can’t be found in the book any more.</Trans>
    }
    return <Trans>On {book}. Its page can’t be found in the book any more.</Trans>
  }
  if (link.kind === 'passage') {
    return <Trans>On a highlight in {book}</Trans>
  }
  if (link.strip) {
    return (
      <Trans>
        Written in the text of {book}, {pageLabel}
      </Trans>
    )
  }
  return (
    <Trans>
      On {book}, {pageLabel}
    </Trans>
  )
}

/**
 * Where a stored note is attached, under its title: the book and the page, or the highlight's passage. It opens the
 * book at that page, unless the page can't be found any more, and detaches the note after asking.
 */
export function NoteLinkLine({ link, onDetached }: { link: NoteLinkView; onDetached: () => void }) {
  const { t, i18n } = useLingui()
  const titleId = useId()
  const [asking, setAsking] = useState(false)
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  const { place } = link
  const book = <BookTitle title={link.book.title} />
  const pageLabel = place ? pageLabelText(i18n, place.label) : null

  const close = () => {
    setAsking(false)
    setFailed(false)
  }

  const detach = async () => {
    setSending(true)
    const result = await unlinkNote(link.noteId)
    setSending(false)
    if (!result.ok) {
      setFailed(true)
      return
    }
    setAsking(false)
    onDetached()
  }

  return (
    <div className="-mt-2 mb-4 text-[14px] leading-relaxed text-muted" data-testid="note-link">
      <p data-testid="note-link-text">
        <LinkSummary link={link} book={book} pageLabel={pageLabel} />
      </p>
      {link.kind === 'passage' && (
        <p className="mt-1 border-l-2 border-line pl-2.5 italic" data-testid="note-link-passage">
          “{excerpt(link.passage)}”
        </p>
      )}
      <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
        {place && (
          <AppLink href={place.pageHref} preload={false} className={ACTION} data-testid="note-link-open">
            <BookOpen className="size-4" aria-hidden />
            {t`Open in the book`}
          </AppLink>
        )}
        <button type="button" className={ACTION} onClick={() => setAsking(true)} data-testid="note-link-detach">
          <Unlink className="size-4" aria-hidden />
          {t`Detach`}
        </button>
      </p>
      <Modal open={asking} labelledBy={titleId} onClose={close}>
        <DialogTitle id={titleId}>{t`Detach this note?`}</DialogTitle>
        <p className="mt-3 text-[15px] leading-relaxed text-muted">
          <Trans>
            The note stays in your notes, with everything on its pages, but it won’t be listed in {book} any more.
          </Trans>
        </p>
        {failed && (
          <Notice kind="error" data-testid="note-detach-error">
            <Trans>The note couldn’t be detached. Check your connection and try again.</Trans>
          </Notice>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            type="button"
            onClick={detach}
            disabled={sending}
            aria-busy={sending || undefined}
            data-testid="note-detach-confirm"
          >
            {t`Detach`}
          </Button>
          <Button type="button" variant="secondary" onClick={close} data-testid="note-detach-cancel">
            {t`Cancel`}
          </Button>
        </div>
      </Modal>
    </div>
  )
}
