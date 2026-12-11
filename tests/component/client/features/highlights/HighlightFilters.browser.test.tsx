import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { HighlightFilters } from '~/client/features/highlights/HighlightFilters'
import type { HighlightFilter } from '~/shared/highlights/filter'
import type { TagCount } from '~/shared/highlights/tags'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

/** Tags as a reader wrote them, accented, as data stays as it is in every language. */
const TAGS: TagCount[] = [
  { tag: 'ţĥéḿé', count: 3 },
  { tag: 'ŕéŕéáð', count: 1 },
]

/** Every state the filters show, for their text in English and in the pseudo-locale. */
const STATES: [string, HighlightFilter, TagCount[]][] = [
  ['with no filter and no tags', {}, []],
  [
    'filtered by colour, note, tag and words, with tags',
    { q: 'ŵóŕðš', color: 'blue', noted: true, tag: 'ţĥéḿé' },
    TAGS,
  ],
]

describe('the highlight filters’ text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_name, filter, tags) => {
    await mountAt('/account/highlights', <HighlightFilters filter={filter} tags={tags} />)
    await expect.element(page.getByTestId('my-highlights-search')).toBeVisible()
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_name, filter, tags) => {
    await mountAt('/account/highlights', <HighlightFilters filter={filter} tags={tags} />, { locale: 'en-XA' })
    await expect.element(page.getByTestId('my-highlights-search')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
