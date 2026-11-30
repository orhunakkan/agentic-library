import { describe, expect, it, vi } from 'vitest'
import { useMounted } from '~/client/lib/use-mounted'
import { mountHook } from '../../../support/client/mount'

describe('useMounted', () => {
  it('is false in the first render, as in the server’s, and true once the component has mounted', async () => {
    const seen: boolean[] = []
    const hook = mountHook(() => {
      const mounted = useMounted()
      seen.push(mounted)
      return mounted
    }, undefined)
    await vi.waitFor(() => expect(hook.current).toBe(true))
    expect(seen[0]).toBe(false)
  })

  it('stays true when the component renders again', async () => {
    const hook = mountHook(() => useMounted(), undefined)
    await vi.waitFor(() => expect(hook.current).toBe(true))
    hook.rerender(undefined)
    expect(hook.current).toBe(true)
  })

  it('starts false again in a component mounted later, after the page has hydrated', async () => {
    const first = mountHook(() => useMounted(), undefined)
    await vi.waitFor(() => expect(first.current).toBe(true))
    const seen: boolean[] = []
    mountHook(() => {
      const mounted = useMounted()
      seen.push(mounted)
      return mounted
    }, undefined)
    expect(seen[0]).toBe(false)
  })
})
