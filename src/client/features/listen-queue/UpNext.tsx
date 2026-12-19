import { Trans, useLingui } from '@lingui/react/macro'
import { ArrowDown, ArrowUp, Play, X } from 'lucide-react'
import { type RefObject, useId, useRef, useState } from 'react'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import { cn } from '~/client/lib/cn'
import { browserStorage } from '~/client/lib/storage-keys'
import type { QueueItem } from '~/shared/listen-queue/contract'
import { autoplayOn, setAutoplay } from './up-next'
import { useListenQueue } from './use-listen-queue'

const MESSAGE = 'mt-3 text-[14.5px] leading-relaxed text-muted'
const iconButton =
  'grid size-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-panel hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent'
const textButton =
  'inline-flex h-11 items-center rounded-full border border-line px-4 text-[14.5px] font-medium text-ink transition hover:bg-panel'

/**
 * Up next, in the read-aloud sheet: the reader's listening queue, to play from, reorder, trim and clear, with the switch
 * that plays the next one when a book ends. Signed in only.
 */
export function UpNext() {
  const queue = useListenQueue()
  const id = useId()
  if (!queue.signedIn) return null
  return (
    <section aria-labelledby={`${id}-title`} className="mt-8 border-t border-line pt-6" data-testid="up-next">
      <UpNextBody queue={queue} titleId={`${id}-title`} />
    </section>
  )
}

function reorderBooks(items: readonly QueueItem[], from: number, to: number): string[] {
  const order = items.map((item) => item.book)
  const [moved] = order.splice(from, 1)
  if (moved !== undefined) order.splice(to, 0, moved)
  return order
}

function focusButtonAfterMove(by: -1 | 1, to: number, length: number): 'up' | 'down' {
  const atEdge = by === -1 ? to === 0 : to === length - 1
  if (by === -1) return atEdge ? 'down' : 'up'
  return atEdge ? 'up' : 'down'
}

function UpNextBody({ queue, titleId }: { queue: ReturnType<typeof useListenQueue>; titleId: string }) {
  const { t } = useLingui()
  const { readAloud } = usePlayer()
  const list = useRef<HTMLOListElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const clearButton = useRef<HTMLButtonElement>(null)
  const [confirming, setConfirming] = useState(false)
  const [moved, setMoved] = useState('')
  const { items, store } = queue
  const count = items.length

  /** Moves a book one place, then keeps focus on its button, or its other one where this one is now off. */
  function move(book: string, by: -1 | 1) {
    const from = items.findIndex((item) => item.book === book)
    const to = from + by
    const moving = items[from]
    if (!moving || to < 0 || to >= items.length) return
    void store.order(reorderBooks(items, from, to))
    const title = moving.title
    const place = to + 1
    setMoved(t`${title} moved to ${place} of ${count}`)
    focusRow(book, focusButtonAfterMove(by, to, items.length))
  }

  /** Focuses a button of `book`'s row once the list has drawn it, or the heading when there is no such book. */
  function focusRow(book: string | undefined, kind: string) {
    requestAnimationFrame(() => {
      const button =
        book === undefined
          ? null
          : list.current?.querySelector<HTMLButtonElement>(
              `[data-key="${CSS.escape(book)}"] [data-testid="up-next-${kind}"]`,
            )
      ;(button ?? heading.current)?.focus()
    })
  }

  /** Removes a book, keeping focus in the list: on the next book's Remove, the one before at the end, or the heading. */
  function remove(item: QueueItem) {
    const at = items.findIndex((i) => i.book === item.book)
    const next = items[at + 1] ?? items[at - 1]
    void store.remove(item.book)
    const title = item.title
    setMoved(t`${title} removed`)
    focusRow(next?.book, 'remove')
  }

  function playNow(item: QueueItem) {
    void store.remove(item.book)
    readAloud.start(item.book, { kind: 'saved' })
  }

  function cancelClear() {
    setConfirming(false)
    requestAnimationFrame(() => clearButton.current?.focus())
  }

  /** Clears the queue, with focus on the heading as the list goes; back on Clear if the server refuses. */
  async function clear() {
    setConfirming(false)
    requestAnimationFrame(() => heading.current?.focus())
    if (!(await store.clear())) requestAnimationFrame(() => clearButton.current?.focus())
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h2
          ref={heading}
          id={titleId}
          tabIndex={-1}
          className="font-display text-[16px] font-semibold text-ink outline-none"
        >
          <Trans>Up next</Trans>
        </h2>
        {items.length > 0 && !confirming && (
          <button
            ref={clearButton}
            type="button"
            onClick={() => setConfirming(true)}
            data-testid="up-next-clear"
            className="h-11 rounded-full px-3 text-[14px] font-semibold text-muted transition hover:bg-panel hover:text-ink"
          >
            <Trans>Clear</Trans>
          </button>
        )}
      </div>
      {confirming && <ClearConfirmation count={count} onConfirm={clear} onCancel={cancelClear} />}
      <AutoplaySwitch />
      <QueueList queue={queue} listRef={list} onMove={move} onPlay={playNow} onRemove={remove} />
      <p role="status" className="sr-only">
        {moved}
      </p>
    </>
  )
}

function ClearConfirmation({
  count,
  onConfirm,
  onCancel,
}: {
  count: number
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <fieldset
      onKeyDown={(event) => {
        /** Escape cancels the question, not the whole sheet around it. */
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }}
      className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface p-3"
    >
      <legend className="float-left mr-1 text-[14.5px] text-body">
        <Trans>Clear all {count} from your queue?</Trans>
      </legend>
      <button
        type="button"
        onClick={onConfirm}
        data-testid="up-next-clear-confirm"
        className={cn(textButton, 'border-red-300 text-red-700 dark:border-red-800 dark:text-red-300')}
      >
        <Trans>Clear queue</Trans>
      </button>
      {/** biome-ignore lint/a11y/noAutofocus: the confirmation replaces the Clear button that had focus */}
      <button type="button" autoFocus onClick={onCancel} className={textButton}>
        <Trans>Cancel</Trans>
      </button>
    </fieldset>
  )
}

function AutoplaySwitch() {
  const id = useId()
  const [on, setOn] = useState(() => autoplayOn(browserStorage()))
  const toggle = () => {
    setAutoplay(browserStorage(), !on)
    setOn(!on)
  }
  return (
    <div className="mt-3 flex items-center justify-between gap-3">
      <span id={`${id}-label`} className="text-[14.5px] text-body">
        <Trans>Play the next one when a book ends</Trans>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby={`${id}-label`}
        onClick={toggle}
        data-testid="up-next-autoplay"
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
    </div>
  )
}

function QueueRow({
  item,
  first,
  last,
  onMove,
  onPlay,
  onRemove,
}: {
  item: QueueItem
  first: boolean
  last: boolean
  onMove: (book: string, by: -1 | 1) => void
  onPlay: (item: QueueItem) => void
  onRemove: (item: QueueItem) => void
}) {
  const { t } = useLingui()
  const { title } = item
  return (
    <li
      className="flex items-center gap-1 rounded-2xl border border-line bg-surface py-1.5 pr-1 pl-1.5"
      data-testid="up-next-item"
      data-key={item.book}
    >
      <button
        type="button"
        onClick={() => onPlay(item)}
        aria-label={t`Play ${title} now`}
        title={t`Play now`}
        data-testid="up-next-play"
        className={iconButton}
      >
        <Play className="size-4" aria-hidden />
      </button>
      <div className="min-w-0 flex-1 px-1 py-1">
        <span className="block truncate text-[14.5px] font-semibold text-ink">{item.title}</span>
        {item.author && <span className="block truncate text-[13px] text-muted">{item.author}</span>}
      </div>
      <button
        type="button"
        onClick={() => onMove(item.book, -1)}
        disabled={first}
        aria-label={t`Move up ${title}`}
        title={t`Move up`}
        data-testid="up-next-up"
        className={iconButton}
      >
        <ArrowUp className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => onMove(item.book, 1)}
        disabled={last}
        aria-label={t`Move down ${title}`}
        title={t`Move down`}
        data-testid="up-next-down"
        className={iconButton}
      >
        <ArrowDown className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => onRemove(item)}
        aria-label={t`Remove ${title}`}
        title={t`Remove`}
        data-testid="up-next-remove"
        className={iconButton}
      >
        <X className="size-4" aria-hidden />
      </button>
    </li>
  )
}

function QueueList({
  queue,
  listRef,
  onMove,
  onPlay,
  onRemove,
}: {
  queue: ReturnType<typeof useListenQueue>
  listRef: RefObject<HTMLOListElement | null>
  onMove: (book: string, by: -1 | 1) => void
  onPlay: (item: QueueItem) => void
  onRemove: (item: QueueItem) => void
}) {
  const { state, items, store } = queue
  if (state === 'loading' && items.length === 0)
    return (
      <p className={MESSAGE}>
        <Trans>Loading your queue…</Trans>
      </p>
    )
  if (state === 'unavailable')
    return (
      <div className="mt-3 flex flex-wrap items-center gap-3 text-[14.5px]">
        <p className="text-body">
          <Trans>Your queue couldn’t be loaded.</Trans>
        </p>
        <button type="button" onClick={() => void store.load()} className={textButton}>
          <Trans>Retry</Trans>
        </button>
      </div>
    )
  if (items.length === 0)
    return (
      <p className={MESSAGE} data-testid="up-next-empty">
        <Trans>Nothing queued. Add books and articles with Add to queue.</Trans>
      </p>
    )
  return (
    <ol ref={listRef} className="mt-3 space-y-2">
      {items.map((item, i) => (
        <QueueRow
          key={item.book}
          item={item}
          first={i === 0}
          last={i === items.length - 1}
          onMove={onMove}
          onPlay={onPlay}
          onRemove={onRemove}
        />
      ))}
    </ol>
  )
}
