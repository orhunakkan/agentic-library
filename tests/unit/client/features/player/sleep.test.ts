import type { MessageDescriptor } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  choiceLabel,
  label,
  SLEEP_CHOICES,
  SLEEP_OFF,
  sleepLeft,
  startSleep,
  tick,
} from '~/client/features/player/sleep'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')
const said = (message: MessageDescriptor | null) => message && english._(message)

describe('sleep timer', () => {
  it('offers off, 15 to 60 minutes and the end of the part', () => {
    expect(SLEEP_CHOICES.map((c) => said(choiceLabel(c, 'chapter')))).toEqual([
      'Off',
      '15 min',
      '30 min',
      '45 min',
      '60 min',
      'End of chapter',
    ])
    expect(said(choiceLabel('end-of-part', 'episode'))).toBe('End of episode')
  })

  it('starts from a choice', () => {
    expect(startSleep('off')).toEqual(SLEEP_OFF)
    expect(startSleep(15)).toEqual({ kind: 'minutes', leftMs: 900_000 })
    expect(startSleep('end-of-part')).toEqual({ kind: 'end-of-part' })
  })

  it('counts down only the time it is ticked, and is done when the minutes run out', () => {
    let state = startSleep(15)
    for (let i = 0; i < 14 * 60; i++) state = tick(state, 1000).state
    expect(state).toEqual({ kind: 'minutes', leftMs: 60_000 })
    expect(tick(state, 0)).toEqual({ state, done: false })
    expect(tick(state, 59_999)).toEqual({ state: { kind: 'minutes', leftMs: 1 }, done: false })
    expect(tick(state, 60_000)).toEqual({ state: SLEEP_OFF, done: true })
  })

  it('never counts down when off or set to the end of the part', () => {
    expect(tick(SLEEP_OFF, 5000)).toEqual({ state: SLEEP_OFF, done: false })
    expect(tick({ kind: 'end-of-part' }, 5000)).toEqual({ state: { kind: 'end-of-part' }, done: false })
  })

  it('labels the dock with the minutes left, rounded up', () => {
    expect(said(label(SLEEP_OFF, 'chapter'))).toBeNull()
    expect(said(label(startSleep(15), 'episode'))).toBe('Sleep · 15 min')
    expect(said(label({ kind: 'minutes', leftMs: 11 * 60_000 + 1 }, 'episode'))).toBe('Sleep · 12 min')
    expect(said(label({ kind: 'minutes', leftMs: 1 }, 'episode'))).toBe('Sleep · 1 min')
    expect(said(label({ kind: 'end-of-part' }, 'chapter'))).toBe('Sleep · End of chapter')
    expect(said(label({ kind: 'end-of-part' }, 'episode'))).toBe('Sleep · End of episode')
  })

  it('gives the badge what is left, without "Sleep ·"', () => {
    expect(sleepLeft(SLEEP_OFF, 'chapter')).toBeNull()
    expect(said(sleepLeft({ kind: 'minutes', leftMs: 11 * 60_000 + 1 }, 'episode'))).toBe('12 min')
    expect(said(sleepLeft({ kind: 'end-of-part' }, 'episode'))).toBe('End of episode')
    expect(said(sleepLeft({ kind: 'end-of-part' }, 'chapter'))).toBe('End of chapter')
  })

  it('is translated in the pseudo-locale', () => {
    const states = [startSleep(15), { kind: 'end-of-part' } as const]
    const texts = (['episode', 'chapter'] as const).flatMap((part) => [
      ...SLEEP_CHOICES.map((choice) => choiceLabel(choice, part)),
      ...states.flatMap((state) => [label(state, part), sleepLeft(state, part)]),
    ])
    expect(untranslatedWords(texts.flatMap((message) => (message ? [pseudo._(message)] : [])))).toEqual([])
  })
})
