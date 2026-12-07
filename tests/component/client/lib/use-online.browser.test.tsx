import { describe, expect, it, vi } from 'vitest'
import { useOnline } from '~/client/lib/use-online'
import { mountHook } from '../../../support/client/mount'

/** Says the network is gone or back, as the browser does: `navigator.onLine` changes and the window hears of it. */
function goOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  window.dispatchEvent(new Event(online ? 'online' : 'offline'))
}

describe('useOnline', () => {
  it('follows the connection as it goes and comes back', async () => {
    const hook = mountHook(useOnline, undefined)
    expect(hook.current).toBe(true)
    goOnline(false)
    await vi.waitFor(() => expect(hook.current).toBe(false))
    goOnline(true)
    await vi.waitFor(() => expect(hook.current).toBe(true))
  })

  it('stops listening when it unmounts', () => {
    const removed = vi.spyOn(window, 'removeEventListener')
    mountHook(useOnline, undefined).unmount()
    expect(removed.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(['online', 'offline']))
  })
})
