import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

/** How long a narration lasts, to the minute and at least one, as `formatDuration` writes it: 5 min, 1 hr 5 min. */
export function narrationLengthMessage(ms: number): MessageDescriptor {
  const totalMinutes = Math.max(1, Math.floor(ms / 60_000))
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return msg`${minutes} min`
  return minutes === 0 ? msg`${hours} hr` : msg`${hours} hr ${minutes} min`
}
