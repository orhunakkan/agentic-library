import { describe, expect, it, vi } from 'vitest'
import { keepAwake } from '~/client/features/ask-voice/wake-lock'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function fakeWakeLock(request?: () => Promise<{ release: () => Promise<void> }>) {
  const release = vi.fn(async () => {})
  const wakeLock = { request: vi.fn(request ?? (async () => ({ release }))) }
  return { wakeLock: wakeLock as unknown as WakeLock, request: wakeLock.request, release }
}

describe('keepAwake', () => {
  it('keeps the screen on until it is let go, once', async () => {
    const { wakeLock, request, release } = fakeWakeLock()
    const letGo = keepAwake(wakeLock)
    expect(request).toHaveBeenCalledExactlyOnceWith('screen')
    await flush()
    expect(release).not.toHaveBeenCalled()
    letGo()
    letGo()
    expect(release).toHaveBeenCalledOnce()
  })

  it('lets go of a lock that arrives after it was let go', async () => {
    const { wakeLock, release } = fakeWakeLock()
    keepAwake(wakeLock)()
    expect(release).not.toHaveBeenCalled()
    await flush()
    expect(release).toHaveBeenCalledOnce()
  })

  it('goes on when the browser has already let the lock go', async () => {
    const release = vi.fn(() => Promise.reject(new DOMException('released', 'InvalidStateError')))
    const letGo = keepAwake(fakeWakeLock(async () => ({ release })).wakeLock)
    await flush()
    letGo()
    await flush()
    expect(release).toHaveBeenCalledOnce()
  })

  it('goes on when the browser refuses, or has no wake lock', async () => {
    const refused = keepAwake(fakeWakeLock(() => Promise.reject(new DOMException('no', 'NotAllowedError'))).wakeLock)
    const none = keepAwake(undefined)
    await flush()
    expect(refused).not.toThrow()
    expect(none).not.toThrow()
  })
})
