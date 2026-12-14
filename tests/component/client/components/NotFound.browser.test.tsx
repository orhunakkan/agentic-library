import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { NotFound } from '~/client/components/NotFound'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountAt } from '../../../support/client/router'

async function openNotFound(locale: TestLocale) {
  await mountAt('/no-such-page', <NotFound />, { locale })
  await expect.element(page.getByTestId('not-found-title')).toBeVisible()
}

describe('NotFound', () => {
  it('links back to the library', async () => {
    await openNotFound('en')
    await expect.element(page.getByTestId('not-found-library')).toHaveAttribute('href', '/library')
  })

  it('has no accessibility problems', async () => {
    await openNotFound('en')
    await expectNoAxeViolations(document.body)
  })
})

describe('NotFound’s text', () => {
  it('reads in English as it did before translation', async () => {
    await openNotFound('en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it('leaves no English in the pseudo-locale', async () => {
    await openNotFound('en-XA')
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
