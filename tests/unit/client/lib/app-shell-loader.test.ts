import { describe, expect, it } from 'vitest'
import { getLoadedNonHomeShell, loadNonHomeShell } from '~/client/lib/app-shell-loader'

describe('app-shell-loader', () => {
  it('loads and caches AppShell and PlayerHost on demand', async () => {
    const first = await loadNonHomeShell()
    expect(typeof first.AppShell).toBe('function')
    expect(typeof first.PlayerHost).toBe('function')
    expect(getLoadedNonHomeShell()).toBe(first)
    expect(await loadNonHomeShell()).toBe(first)
  })
})
