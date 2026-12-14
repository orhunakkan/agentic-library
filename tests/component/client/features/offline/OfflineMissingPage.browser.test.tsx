import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { OfflineMissingPage } from '~/client/features/offline/OfflineMissingPage'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

/** The page's title, text and link label are its caller's, accented here so only the page's own words can be English. */
const show = (locale: TestLocale) =>
  mount(
    <OfflineMissingPage
      title="Ńőţ őń ţĥĩś đévĩćé"
      text="Ŧĥĩś ƥàĝé ĩśń’ţ đőŵńĺőàđéđ."
      downloadsLabel="Ŝéé ŵĥàţ ĩś"
      testId="missing"
    />,
    { locale },
  )

describe('OfflineMissingPage', () => {
  it('has no accessibility problems', async () => {
    show('en')
    await expect.element(page.getByTestId('missing-retry')).toBeVisible()
    await expectNoAxeViolations(document.body)
  })
})

describe('OfflineMissingPage’s text', () => {
  it('reads in English as it did before translation', async () => {
    show('en')
    await expect.element(page.getByTestId('missing-retry')).toBeVisible()
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it('leaves no English in the pseudo-locale', async () => {
    show('en-XA')
    await expect.element(page.getByTestId('missing-retry')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
