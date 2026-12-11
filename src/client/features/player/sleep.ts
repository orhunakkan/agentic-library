import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'

export type Sleep = { kind: 'off' } | { kind: 'minutes'; leftMs: number } | { kind: 'end-of-part' }

export type SleepChoice = 'off' | 15 | 30 | 45 | 60 | 'end-of-part'

export const SLEEP_CHOICES: readonly SleepChoice[] = ['off', 15, 30, 45, 60, 'end-of-part']

export type Part = 'episode' | 'chapter'

export const SLEEP_OFF: Sleep = { kind: 'off' }

export function startSleep(choice: SleepChoice): Sleep {
  if (choice === 'off') return SLEEP_OFF
  if (choice === 'end-of-part') return { kind: 'end-of-part' }
  return { kind: 'minutes', leftMs: choice * 60_000 }
}

export function tick(state: Sleep, elapsedMs: number): { state: Sleep; done: boolean } {
  if (state.kind !== 'minutes' || elapsedMs <= 0) return { state, done: false }
  const leftMs = state.leftMs - elapsedMs
  return leftMs <= 0 ? { state: SLEEP_OFF, done: true } : { state: { kind: 'minutes', leftMs }, done: false }
}

/** The whole minutes left on a timer, at least 1. */
const minutesLeft = (leftMs: number) => Math.max(1, Math.ceil(leftMs / 60_000))

const END_OF: Record<Part, MessageDescriptor> = { episode: msg`End of episode`, chapter: msg`End of chapter` }

/** The sleep timer as its menu's button names it, or null with the timer off. */
export function label(state: Sleep, part: Part): MessageDescriptor | null {
  if (state.kind === 'off') return null
  if (state.kind === 'end-of-part')
    return part === 'episode' ? msg`Sleep · End of episode` : msg`Sleep · End of chapter`
  const minutes = minutesLeft(state.leftMs)
  return msg`Sleep · ${minutes} min`
}

/** What is left of the sleep timer, as the dock's badge gives it after "Sleep ·", or null with the timer off. */
export function sleepLeft(state: Sleep, part: Part): MessageDescriptor | null {
  if (state.kind === 'off') return null
  if (state.kind === 'end-of-part') return END_OF[part]
  const minutes = minutesLeft(state.leftMs)
  return msg`${minutes} min`
}

/** One choice of the sleep timer's menu. */
export function choiceLabel(choice: SleepChoice, part: Part): MessageDescriptor {
  if (choice === 'off') return msg`Off`
  if (choice === 'end-of-part') return END_OF[part]
  return msg`${choice} min`
}
