import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/notes/new'
import { mountRoute } from '../../../../support/client/router'

describe('the new note page', () => {
  it('sends a visitor who is signed out to sign in, and back here after', async () => {
    const router = await mountRoute(Route, '/account/notes/new', { sourceUrl: null }, { context: { viewer: null } })
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: '/account/notes/new' })
  })

  it('opens a blank page for a signed-in reader', async () => {
    await mountRoute(Route, '/account/notes/new', { sourceUrl: null }, { context: { viewer: { username: 'ada' } } })
    await expect.element(page.getByRole('img', { name: 'Note page' })).toHaveAttribute('data-strokes', '0')
  })
})
