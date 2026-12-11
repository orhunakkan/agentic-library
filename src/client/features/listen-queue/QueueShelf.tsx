import { Trans } from '@lingui/react/macro'
import { ListEnd } from 'lucide-react'
import { useQueueButton } from './AddToQueue'

/**
 * "Queue this shelf": puts a manual shelf's text books at the end of the listening queue, in the shelf's order, and
 * says how many it added. Shown, like Add to queue, to a signed-in reader who is online and whose queue could be read.
 */
export function QueueShelf({ shelf, className }: { shelf: string; className: string }) {
  const button = useQueueButton()
  if (!button) return null
  const { queue, waiting, press } = button

  return (
    <button
      type="button"
      data-testid="queue-shelf"
      aria-disabled={waiting || undefined}
      onClick={() => press(() => queue.store.addShelf(shelf))}
      className={className}
    >
      <ListEnd className="size-3.5" aria-hidden />
      <Trans>Queue this shelf</Trans>
    </button>
  )
}
