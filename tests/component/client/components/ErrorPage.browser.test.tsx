import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ErrorPage } from '~/client/components/ErrorPage'
import { expectNoAxeViolations } from '../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../support/client/i18n'
import { mountAt } from '../../../support/client/router'

describe('ErrorPage', () => {
  it('says something went wrong, and gives the request id as a reference to quote', async () => {
    await mountAt('/library', <ErrorPage requestId="3f2a9c1e-7b4d-4e8a-9c1f-2d3e4f5a6b7c" onRetry={() => {}} />)
    await expect.element(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible()
    await expect.element(page.getByText('Reference: 3f2a9c1e-7b4d-4e8a-9c1f-2d3e4f5a6b7c')).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Back to the library' })).toHaveAttribute('href', '/library')
  })

  it('shows no reference when there is no request id, as on a page the service worker served', async () => {
    await mountAt('/library', <ErrorPage requestId={undefined} onRetry={() => {}} />)
    await expect.element(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible()
    expect(page.getByText(/Reference:/).elements()).toHaveLength(0)
  })

  it('tries again when asked', async () => {
    const onRetry = vi.fn()
    await mountAt('/library', <ErrorPage requestId="abc" onRetry={onRetry} />)
    await page.getByRole('button', { name: 'Try again' }).click()
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('has no accessibility problems with a reference shown', async () => {
    await mountAt('/library', <ErrorPage requestId="3f2a9c1e-7b4d-4e8a-9c1f-2d3e4f5a6b7c" onRetry={() => {}} />)
    await expect.element(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible()
    await expectNoAxeViolations(document.body)
  })
})

const ERROR_STATES: [string, string | undefined][] = [
  ['with a request id', '3f2a9c1e-7b4d-4e8a-9c1f-2d3e4f5a6b7c'],
  ['with no request id', undefined],
]

async function openError(locale: TestLocale, requestId: string | undefined) {
  await mountAt('/library', <ErrorPage requestId={requestId} onRetry={() => {}} />, { locale })
  await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
}

describe('ErrorPage’s text', () => {
  it.each(ERROR_STATES)('reads in English as it did before translation: %s', async (_state, requestId) => {
    await openError('en', requestId)
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(ERROR_STATES)('leaves no English in the pseudo-locale: %s', async (_state, requestId) => {
    await openError('en-XA', requestId)
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
