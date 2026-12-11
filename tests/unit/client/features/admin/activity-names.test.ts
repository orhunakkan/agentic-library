import { describe, expect, it } from 'vitest'
import { eventGroupName, eventName } from '~/client/features/admin/activity-names'
import { AUDIT_EVENTS, EVENT_GROUPS } from '~/shared/activity/events'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

describe('eventName', () => {
  it('names every event in English as Folio records it', () => {
    expect(AUDIT_EVENTS.map((event) => english._(eventName(event)))).toEqual([...AUDIT_EVENTS])
  })

  it('translates every event’s name in the pseudo-locale', () => {
    expect(untranslatedWords(AUDIT_EVENTS.map((event) => pseudo._(eventName(event))))).toEqual([])
  })

  it('shows an event Folio no longer records as it was stored', () => {
    expect(pseudo._(eventName('book.retired'))).toBe('book.retired')
  })
})

describe('eventGroupName', () => {
  it('names every group in English as the filter’s value, and translates it in the pseudo-locale', () => {
    expect(EVENT_GROUPS.map((group) => english._(eventGroupName(group)))).toEqual([...EVENT_GROUPS])
    expect(untranslatedWords(EVENT_GROUPS.map((group) => pseudo._(eventGroupName(group))))).toEqual([])
  })

  it('shows a group it has no name for as it is', () => {
    expect(pseudo._(eventGroupName('retired.'))).toBe('retired.')
  })
})
