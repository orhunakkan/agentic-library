import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/notes/new'
import type { NewNoteState } from '~/shared/notes/contract'
import { mountRoute } from '../../../../support/client/router'

const server = vi.hoisted(() => ({ getNewNote: vi.fn<() => Promise<NewNoteState>>() }))
vi.mock('~/server/account-functions', () => server)

beforeEach(() => {
  server.getNewNote.mockResolvedValue({ kind: 'new', pageColor: 'auto' })
})

describe('the new note page', () => {
  it('sends a visitor who is signed out to sign in, and back here after', async () => {
    const router = await mountRoute(Route, '/account/notes/new', { sourceUrl: null }, { context: { viewer: null } })
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: '/account/notes/new' })
    expect(server.getNewNote).not.toHaveBeenCalled()
  })

  it('opens a blank page for a signed-in reader', async () => {
    await mountRoute(Route, '/account/notes/new', { sourceUrl: null }, { context: { viewer: { username: 'ada' } } })
    await expect.element(page.getByRole('img', { name: 'Page 1 of 1' })).toHaveAttribute('data-strokes', '0')
    await expect.element(page.getByRole('heading', { level: 1, name: 'New note' })).toBeVisible()
  })
})
