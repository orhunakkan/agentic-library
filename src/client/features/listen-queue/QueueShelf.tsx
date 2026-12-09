import { ListEnd } from 'lucide-react'
import { useState } from 'react'
import { useOnline } from '~/client/lib/use-online'
import { useListenQueue } from './use-listen-queue'

/**
 * "Queue this shelf": puts a manual shelf's text books at the end of the listening queue, in the shelf's order, and
 * says how many it added. Shown, like Add to queue, to a signed-in reader who is online and whose queue could be read.
 */
export function QueueShelf({ shelf, className }: { shelf: string; className: string }) {
  const queue = useListenQueue()
  const online = useOnline()
  const [busy, setBusy] = useState(false)
  if (!queue.signedIn || !online || queue.state === 'signed_out' || queue.state === 'unavailable') return null
  const waiting = busy || queue.state === 'loading'

  async function press() {
    if (waiting) return
    setBusy(true)
    await queue.store.addShelf(shelf)
    setBusy(false)
  }

  return (
    <button
      type="button"
      data-testid="queue-shelf"
      aria-disabled={waiting || undefined}
      onClick={press}
      className={className}
    >
      <ListEnd className="size-3.5" aria-hidden />
      Queue this shelf
    </button>
  )
}
