import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { BookmarkRibbon } from '~/client/features/bookmarks/BookmarkRibbon'
import type { BookmarksState } from '~/client/features/bookmarks/use-bookmarks'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

/** Every state the ribbon shows, for its name and tooltip in English and in the pseudo-locale. */
const STATES: [string, BookmarksState, boolean][] = [
  ['on a page with no bookmark', 'ready', false],
  ['on a bookmarked page', 'ready', true],
  ['while bookmarks load', 'loading', false],
  ['when bookmarks couldn’t load', 'unavailable', false],
]

describe('the bookmark ribbon’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_name, state, pressed) => {
    mount(<BookmarkRibbon state={state} pressed={pressed} onToggle={() => {}} />)
    await expect.element(page.getByTestId('bookmark-toggle')).toBeInTheDocument()
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_name, state, pressed) => {
    mount(<BookmarkRibbon state={state} pressed={pressed} onToggle={() => {}} />, { locale: 'en-XA' })
    await expect.element(page.getByTestId('bookmark-toggle')).toBeInTheDocument()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
