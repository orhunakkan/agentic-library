/**
 * Keeps the screen on, as a phone that locks itself hides the page and ends a conversation. Answers how to let it go.
 * A browser without wake locks, or one that refuses, such as on a low battery, changes nothing.
 */
export function keepAwake(wakeLock: WakeLock | undefined = navigator.wakeLock): () => void {
  let lock: WakeLockSentinel | null = null
  let over = false
  const letGo = () => {
    void lock?.release().catch(() => {})
    lock = null
  }
  void wakeLock?.request('screen').then(
    (granted) => {
      lock = granted
      if (over) letGo()
    },
    () => {},
  )
  return () => {
    over = true
    letGo()
  }
}
