import { type FormEvent, useRef } from 'react'

/** How long a form's first submit has before another counts as a new one, as after a page that never came. */
const ON_ITS_WAY_MS = 10_000

/**
 * A form's `onSubmit` that lets a double click or a second Enter send it once. The browser shows the answer to the last
 * post, and for a two-step code that would say the code was used, hiding what the first one answered. The button isn't
 * disabled instead, as some forms send the button's own value.
 */
export function useSubmitOnce(): (event: FormEvent) => void {
  const sentAt = useRef<number | null>(null)
  return (event) => {
    if (sentAt.current !== null && event.timeStamp - sentAt.current < ON_ITS_WAY_MS) event.preventDefault()
    else sentAt.current = event.timeStamp
  }
}
