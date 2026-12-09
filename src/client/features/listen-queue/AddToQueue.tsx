import { ListCheck, ListEnd } from 'lucide-react'
import { useState } from 'react'
import { cn } from '~/client/lib/cn'
import { useOnline } from '~/client/lib/use-online'
import { useListenQueue } from './use-listen-queue'

/**
 * Puts a book or article on the reader's listening queue, or takes it off: "Add to queue", or "In queue" while it is
 * queued. Shown only to a signed-in reader who is online and whose queue could be read; it goes only on text books and
 * articles, which read aloud can play. `compact` is an icon button, named with `name` for a screen reader.
 */
export function AddToQueue({ book, compact = false, name }: { book: string; compact?: boolean; name?: string }) {
  const queue = useListenQueue()
  const online = useOnline()
  const [busy, setBusy] = useState(false)
  if (!queue.signedIn || !online || queue.state === 'signed_out' || queue.state === 'unavailable') return null

  const queued = queue.items.some((item) => item.book === book)
  const label = queued ? 'In queue' : 'Add to queue'
  const waiting = busy || queue.state === 'loading'
  const Icon = queued ? ListCheck : ListEnd

  async function press() {
    if (waiting) return
    setBusy(true)
    await (queued ? queue.store.remove(book) : queue.store.add(book))
    setBusy(false)
  }

  return (
    <button
      type="button"
      data-testid="add-to-queue"
      data-key={book}
      aria-pressed={queued}
      aria-disabled={waiting || undefined}
      title={compact ? label : undefined}
      onClick={press}
      className={cn(
        'inline-flex items-center justify-center gap-2 border border-line bg-surface font-semibold text-ink transition hover:bg-panel aria-disabled:opacity-60',
        compact
          ? 'size-10 rounded-xl hover:border-accent-line'
          : 'h-12 rounded-xl px-5 text-[15px] hover:-translate-y-0.5 active:scale-[.98]',
        queued && 'border-accent-line',
      )}
    >
      <Icon className="size-[18px]" aria-hidden />
      {compact ? (
        <span className="sr-only">
          {label} {name}
        </span>
      ) : (
        label
      )}
    </button>
  )
}
