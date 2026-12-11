import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { SignInAgain } from '~/client/components/SignInAgain'
import { type TestLocale, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountAt } from '../../../support/client/router'

async function openSignInAgain(locale: TestLocale) {
  await mountAt('/account/books?sort=title', <SignInAgain testId="sign-in-again" />, { locale })
  await expect.element(page.getByTestId('sign-in-again')).toBeVisible()
}

describe('SignInAgain', () => {
  it('signs in and comes back to this page', async () => {
    await openSignInAgain('en')
    await expect
      .element(page.getByTestId('sign-in-again'))
      .toHaveAttribute('href', `/login?next=${encodeURIComponent('/account/books?sort=title')}`)
  })
})

describe('SignInAgain’s text', () => {
  it('reads in English as it did before translation', async () => {
    await openSignInAgain('en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it('leaves no English in the pseudo-locale', async () => {
    await openSignInAgain('en-XA')
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
