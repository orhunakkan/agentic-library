import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ErrorPage } from '~/client/components/ErrorPage'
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
})
