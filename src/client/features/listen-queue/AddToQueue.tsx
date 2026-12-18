import { useLingui } from '@lingui/react/macro'
import { ListCheck, ListEnd } from 'lucide-react'
import { useState } from 'react'
import { cn } from '~/client/lib/cn'
import { useOnline } from '~/client/lib/use-online'
import { useListenQueue } from './use-listen-queue'

/**
 * What a button that changes the listening queue needs, or null where it isn't shown: it is only for a signed-in
 * reader who is online and whose queue could be read. It waits while the queue loads and while a change it sent is on
 * its way; `press` sends one, unless it is waiting.
 */
export function useQueueButton() {
  const queue = useListenQueue()
  const online = useOnline()
  const [busy, setBusy] = useState(false)
  if (!queue.signedIn || !online || queue.state === 'signed_out' || queue.state === 'unavailable') return null
  const waiting = busy || queue.state === 'loading'

  async function press(change: () => Promise<boolean>) {
    if (waiting) return
    setBusy(true)
    await change()
    setBusy(false)
  }

  return { queue, waiting, press }
}

/**
 * Puts a book or article on the reader's listening queue, or takes it off: "Add to queue", or "In queue" while it is
 * queued. Shown only to a signed-in reader who is online and whose queue could be read; it goes only on text books and
 * articles, which read aloud can play. `compact` is an icon button, named with `name` for a screen reader.
 */
export function AddToQueue({ book, compact = false, name }: { book: string; compact?: boolean; name?: string }) {
  const { t } = useLingui()
  const button = useQueueButton()
  if (!button) return null
  const { queue, waiting, press } = button

  const queued = queue.items.some((item) => item.book === book)
  const label = queued ? t`In queue` : t`Add to queue`
  const Icon = queued ? ListCheck : ListEnd

  function compactLabel() {
    if (!name) return label
    return queued ? t`In queue ${name}` : t`Add to queue ${name}`
  }

  return (
    <button
      type="button"
      data-testid="add-to-queue"
      data-key={book}
      aria-pressed={queued}
      aria-disabled={waiting || undefined}
      title={compact ? label : undefined}
      onClick={() => press(() => (queued ? queue.store.remove(book) : queue.store.add(book)))}
      className={cn(
        'inline-flex items-center justify-center gap-2 border border-line bg-surface font-semibold text-ink transition hover:bg-panel aria-disabled:opacity-60',
        compact
          ? 'size-10 rounded-xl hover:border-accent-line'
          : 'h-12 rounded-xl px-5 text-[15px] hover:-translate-y-0.5 active:scale-[.98]',
        queued && 'border-accent-line',
      )}
    >
      <Icon className="size-[18px]" aria-hidden />
      {compact ? <span className="sr-only">{compactLabel()}</span> : label}
    </button>
  )
}
