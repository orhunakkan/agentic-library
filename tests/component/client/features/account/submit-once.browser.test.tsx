import type { FormEvent } from 'react'
import { describe, expect, it } from 'vitest'
import { useSubmitOnce } from '~/client/features/account/submit-once'
import { mountHook } from '../../../../support/client/mount'

/** A submit at `timeStamp`, and whether the handler stopped it. */
function submitAt(submitOnce: (event: FormEvent) => void, timeStamp: number): 'sent' | 'stopped' {
  let stopped = false
  submitOnce({ timeStamp, preventDefault: () => (stopped = true) } as unknown as FormEvent)
  return stopped ? 'stopped' : 'sent'
}

describe('useSubmitOnce', () => {
  it('stops a second submit while the first is on its way, and lets one through later', () => {
    const { current: submitOnce } = mountHook(useSubmitOnce, undefined)
    expect(submitAt(submitOnce, 1_000)).toBe('sent')
    expect(submitAt(submitOnce, 1_200)).toBe('stopped')
    expect(submitAt(submitOnce, 10_999)).toBe('stopped')
    expect(submitAt(submitOnce, 11_001)).toBe('sent')
  })
})
