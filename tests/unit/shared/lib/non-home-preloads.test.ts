import { describe, expect, it } from 'vitest'
import { LOCALE_CATALOG_PRELOADS, NON_HOME_SHELL_PRELOADS } from '~/shared/lib/non-home-preloads'

describe('non-home-preloads', () => {
  it('defaults to empty preload tables outside a production SSR build', () => {
    expect(NON_HOME_SHELL_PRELOADS).toEqual([])
    expect(LOCALE_CATALOG_PRELOADS).toEqual({})
  })
})
