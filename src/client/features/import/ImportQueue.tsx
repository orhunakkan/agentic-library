import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { CircleAlert, CircleCheck, Clock, LibraryBig, LoaderCircle } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useId, useRef } from 'react'
import { Button } from '~/client/features/account/ui'
import { privateBookHref } from '~/shared/content/book-slug'
import { formatCount } from '~/shared/i18n/intl-format'
import type { QueueItem, QueueState } from './import-queue'
import type { SaveProgress } from './private-book-save'

/** What a book being saved is doing, in the review and in the queue. */
export function savingText({ stage, done, total }: SaveProgress): MessageDescriptor {
  if (stage === 'cover') return msg`Saving the cover…`
  if (stage === 'details') return msg`Looking up the cover and details…`
  if (stage === 'pictures') return msg`Uploading pictures… ${done} of ${total}`
  const chapter = Math.min(done + 1, total)
  return msg`Saving chapter ${chapter} of ${total}…`
}

const ICON = 'size-4 shrink-0'

/** A file's state as an icon, which only repeats the words, and the words. */
function statusOf(state: QueueState): { icon: ReactNode; text: MessageDescriptor } {
  switch (state.kind) {
    case 'waiting':
      return { icon: <Clock className={`${ICON} text-subtle`} aria-hidden />, text: msg`Waiting` }
    case 'reading':
      return { icon: <LoaderCircle className={`${ICON} animate-spin`} aria-hidden />, text: msg`Reading…` }
    case 'saving':
      return { icon: <LoaderCircle className={`${ICON} animate-spin`} aria-hidden />, text: savingText(state.progress) }
    case 'imported':
      return {
        icon: <CircleCheck className={`${ICON} text-accent`} aria-hidden />,
        text: state.offered ? msg`Imported. Details to check` : msg`Imported`,
      }
    case 'duplicate':
      return { icon: <LibraryBig className={`${ICON} text-subtle`} aria-hidden />, text: msg`Already in your library` }
    case 'held':
      return { icon: <Clock className={ICON} aria-hidden />, text: state.message }
    case 'refused':
      return { icon: <CircleAlert className={ICON} aria-hidden />, text: state.message }
  }
}

/**
 * The files a reader chose together, imported one after another: each with what is happening to it, a link to it once
 * imported, a link to the one they have when it is already in their library, or why it wasn't imported. The summary is
 * a polite live region, so a screen reader hears each book as it lands.
 */
export function ImportQueue({
  items,
  running,
  stopping,
  onStop,
  onRetry,
  onDone,
}: {
  items: readonly QueueItem[]
  running: boolean
  stopping: boolean
  onStop: () => void
  onRetry: () => void
  onDone: () => void
}) {
  const { i18n } = useLingui()
  const headingId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const actions = useRef<HTMLDivElement>(null)
  const total = items.length
  const books = formatCount(i18n.locale, total)
  const imported = items.filter((item) => item.state.kind === 'imported').length
  const duplicates = items.filter((item) => item.state.kind === 'duplicate').length
  const held = items.some((item) => item.state.kind === 'held')

  /** The picker that started the queue is gone, so focus moves to what replaced it. */
  useEffect(() => heading.current?.focus(), [])
  /** The Stop button goes when the queue does: focus moves to the next thing to do, unless the reader is elsewhere. */
  useEffect(() => {
    if (!running && document.activeElement === document.body) actions.current?.querySelector('button')?.focus()
  }, [running])

  return (
    <section aria-labelledby={headingId} className="mt-4 space-y-4">
      <div>
        <h3
          id={headingId}
          ref={heading}
          tabIndex={-1}
          className="font-display text-[20px] font-bold tracking-[-0.02em] text-ink outline-none"
        >
          <Plural value={total} one={`Importing ${books} book`} other={`Importing ${books} books`} />
        </h3>
        <p role="status" className="mt-1 text-[14px] text-muted" data-testid="import-queue-summary">
          {duplicates ? (
            <Trans>
              {imported} of {total} imported, {duplicates} already in your library
            </Trans>
          ) : (
            <Trans>
              {imported} of {total} imported
            </Trans>
          )}
        </p>
      </div>
      <ol
        aria-labelledby={headingId}
        className="divide-y divide-line rounded-xl border border-line"
        data-testid="import-queue"
      >
        {items.map((item) => (
          <QueueRow key={item.key} item={item} />
        ))}
      </ol>
      <QueueActions
        actionsRef={actions}
        running={running}
        stopping={stopping}
        held={held}
        onStop={onStop}
        onRetry={onRetry}
        onDone={onDone}
      />
    </section>
  )
}

function QueueRow({ item: { key, fileName, state } }: { item: QueueItem }) {
  const { t } = useLingui()
  const status = statusOf(state)
  return (
    <li
      className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-3 sm:px-4"
      data-testid="import-queue-row"
      data-key={key}
    >
      <span className="min-w-0 flex-[1_1_200px] text-[14.5px] font-medium break-words text-ink">{fileName}</span>
      <span
        className={
          state.kind === 'refused'
            ? 'flex items-center gap-1.5 text-[13.5px] text-red-700 dark:text-red-300'
            : 'flex items-center gap-1.5 text-[13.5px] text-muted'
        }
        data-testid="import-queue-status"
      >
        {status.icon}
        {t(status.text)}
      </span>
      {state.kind === 'imported' && <OpenLink id={state.id} title={state.title} />}
      {state.kind === 'duplicate' && <OpenLink id={state.id} title={state.title} had />}
    </li>
  )
}

function QueueActions({
  actionsRef,
  running,
  stopping,
  held,
  onStop,
  onRetry,
  onDone,
}: {
  actionsRef: RefObject<HTMLDivElement | null>
  running: boolean
  stopping: boolean
  held: boolean
  onStop: () => void
  onRetry: () => void
  onDone: () => void
}) {
  const { t } = useLingui()
  return (
    <div ref={actionsRef} className="flex flex-wrap items-center gap-3">
      {running ? (
        <Button
          type="button"
          variant="secondary"
          aria-disabled={stopping || undefined}
          onClick={() => {
            if (!stopping) onStop()
          }}
          data-testid="import-queue-stop"
        >
          {stopping ? t`Stopping after this book…` : t`Stop after this book`}
        </Button>
      ) : (
        <>
          {held && (
            <Button type="button" onClick={onRetry} data-testid="import-queue-retry">
              <Trans>Try the rest again</Trans>
            </Button>
          )}
          <Button
            type="button"
            variant={held ? 'secondary' : 'primary'}
            onClick={onDone}
            data-testid="import-queue-done"
          >
            <Trans>Import more books</Trans>
          </Button>
        </>
      )}
    </div>
  )
}

/** The link to a book the queue imported, or to the one the reader `had`, named for assistive tech by its title. */
function OpenLink({ id, title, had = false }: { id: string; title: string; had?: boolean }) {
  return (
    <a
      href={privateBookHref(id)}
      className="inline-flex h-11 items-center rounded-full border border-line px-4 text-[13.5px] font-medium text-ink transition hover:border-accent hover:text-accent"
      data-testid="import-queue-open"
    >
      {had ? (
        <Trans>
          Open it<span className="sr-only">: {title}</span>
        </Trans>
      ) : (
        <Trans>
          Open<span className="sr-only"> {title}</span>
        </Trans>
      )}
    </a>
  )
}
