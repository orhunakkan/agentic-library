import { describe, expect, it } from 'vitest'
import {
  dismissOffer,
  HISTORY_OFFER_KEY,
  offerDismissed,
  offersHistory,
  threadMeta,
} from '~/client/features/ask/history'
import type { Thread } from '~/shared/ask/thread'
import { memoryStorage } from '../../../../fixtures/cache-storage'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const blocked = new Proxy({} as Storage, {
  get() {
    throw new DOMException('blocked', 'SecurityError')
  },
})

const asked: Thread = { v: 1, wholeBook: false, turns: [{ role: 'user', text: 'Who?', citations: [], at: 1 }] }
const answered: Thread = {
  ...asked,
  turns: [...asked.turns, { role: 'assistant', text: 'Him.', citations: [], at: 2 }],
}

describe('the offer to keep conversations', () => {
  it('shows to a signed-in reader with keeping off once the conversation has an answer', () => {
    expect(offersHistory({ signedIn: true, keep: false, thread: answered, dismissed: false })).toBe(true)
  })

  it('doesn’t show before an answer, once dismissed, with keeping on or not yet known, or signed out', () => {
    expect(offersHistory({ signedIn: true, keep: false, thread: asked, dismissed: false })).toBe(false)
    expect(offersHistory({ signedIn: true, keep: false, thread: answered, dismissed: true })).toBe(false)
    expect(offersHistory({ signedIn: true, keep: true, thread: answered, dismissed: false })).toBe(false)
    expect(offersHistory({ signedIn: true, keep: null, thread: answered, dismissed: false })).toBe(false)
    expect(offersHistory({ signedIn: false, keep: false, thread: answered, dismissed: false })).toBe(false)
  })

  it('remembers in this browser that it was dismissed', () => {
    const storage = memoryStorage()
    expect(offerDismissed(storage)).toBe(false)
    dismissOffer(storage)
    expect(storage.getItem(HISTORY_OFFER_KEY)).toBe('dismissed')
    expect(offerDismissed(storage)).toBe(true)
  })

  it('treats storage it can’t use as never dismissed, without throwing', () => {
    expect(offerDismissed(blocked)).toBe(false)
    expect(offerDismissed(null)).toBe(false)
    expect(() => dismissOffer(blocked)).not.toThrow()
  })
})

describe('threadMeta', () => {
  it('says when a conversation was last changed and how many messages it has', () => {
    const english = testI18n('en')
    expect(english._(threadMeta({ turns: 6, updatedAt: '2026-11-12T12:00:00.000Z' }, 'en'))).toBe('12 Nov · 6 messages')
    expect(english._(threadMeta({ turns: 1, updatedAt: '2026-03-02T12:00:00.000Z' }, 'en'))).toBe('2 Mar · 1 message')
  })

  it('writes the day in the page’s locale', () => {
    const german = threadMeta({ turns: 2, updatedAt: '2026-03-02T12:00:00.000Z' }, 'de')
    expect(testI18n('en')._(german)).toBe(
      `${new Date('2026-03-02T12:00:00.000Z').toLocaleDateString('de', { day: 'numeric', month: 'short' })} · 2 messages`,
    )
    expect(untranslatedWords([testI18n('en-XA')._(german)])).toEqual([])
  })
})
