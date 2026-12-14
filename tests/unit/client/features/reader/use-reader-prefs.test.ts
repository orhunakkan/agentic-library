import { afterEach, describe, expect, it, vi } from 'vitest'
import { MORE_CONTRAST_QUERY } from '~/client/features/reader/prefs'
import { siteLook } from '~/client/features/reader/use-reader-prefs'

/** Puts a page in place whose root has the given classes, on a system that answers the given media queries. */
function showPage(classes: string[], matching: string[]) {
  vi.stubGlobal('document', { documentElement: { classList: { contains: (name: string) => classes.includes(name) } } })
  vi.stubGlobal('window', { matchMedia: (query: string) => ({ matches: matching.includes(query) }) })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('siteLook', () => {
  it('reads the site’s dark class and the system’s request for more contrast', () => {
    showPage([], [])
    expect(siteLook()).toEqual({ dark: false, moreContrast: false })
    showPage(['dark'], [MORE_CONTRAST_QUERY])
    expect(siteLook()).toEqual({ dark: true, moreContrast: true })
  })

  it('answers only the contrast query, not another one that matches', () => {
    showPage([], ['(prefers-contrast: less)', '(prefers-color-scheme: dark)'])
    expect(siteLook()).toEqual({ dark: false, moreContrast: false })
  })
})
