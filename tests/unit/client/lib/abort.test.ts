import { describe, expect, it } from 'vitest'
import { isAbort } from '~/client/lib/abort'

describe('isAbort', () => {
  it('is true for the DOMException an aborted fetch or a cancelled picker throws', () => {
    expect(isAbort(new DOMException('The user aborted a request.', 'AbortError'))).toBe(true)
  })

  it('is false for any other DOMException', () => {
    expect(isAbort(new DOMException('Not allowed', 'NotAllowedError'))).toBe(false)
  })

  it('is false for an ordinary error, even one named AbortError', () => {
    const error = new Error('aborted')
    error.name = 'AbortError'
    expect(isAbort(error)).toBe(false)
    expect(isAbort('AbortError')).toBe(false)
    expect(isAbort(null)).toBe(false)
  })
})
