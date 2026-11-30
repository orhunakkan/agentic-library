import { afterEach, describe, expect, it } from 'vitest'
import { useSiteDark } from '~/client/features/notes/use-site-dark'
import { mountHook } from '../../../../support/client/mount'

afterEach(() => {
  document.documentElement.classList.remove('dark')
})

describe('useSiteDark', () => {
  it('follows the dark class on the page as the theme changes', async () => {
    document.documentElement.classList.add('dark')
    const hook = mountHook(() => useSiteDark(), undefined)
    await expect.poll(() => hook.current).toBe(true)
    document.documentElement.classList.remove('dark')
    await expect.poll(() => hook.current).toBe(false)
    document.documentElement.classList.add('dark')
    await expect.poll(() => hook.current).toBe(true)
  })
})
