import type { ReactNode } from 'react'
import { vi } from 'vitest'
import { ToastProvider } from '~/client/components/Toast'
import { PlayerProvider } from '~/client/features/player/PlayerProvider'

/** The providers the app's root puts around every page that a book page reads: toasts and the player. */
export const withPlayer = (children: ReactNode, signedIn = true) => (
  <ToastProvider>
    <PlayerProvider signedIn={signedIn}>{children}</PlayerProvider>
  </ToastProvider>
)

/**
 * Chromium can't play a test's made-up audio addresses, so every audio element plays as soon as it's asked, firing
 * the events a real file would. Returns the paths played, in order. Call it in the test or a `beforeEach`.
 */
export function playAtOnce(): string[] {
  const played: string[] = []
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    played.push(new URL(this.src).pathname)
    this.dispatchEvent(new Event('play'))
    this.dispatchEvent(new Event('playing'))
    return Promise.resolve()
  })
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    this.dispatchEvent(new Event('pause'))
  })
  return played
}
