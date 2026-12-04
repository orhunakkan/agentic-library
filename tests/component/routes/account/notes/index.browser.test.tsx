import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/notes/index'
import type { NotesListState } from '~/shared/notes/contract'
import { mountRoute } from '../../../../support/client/router'

const server = vi.hoisted(() => ({ getNotesList: vi.fn<() => Promise<NotesListState>>() }))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the create POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/notes/actions', () => ({ handleNoteCreate: vi.fn() }))

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'))
  server.getNotesList.mockResolvedValue({
    kind: 'list',
    pageColor: 'auto',
    notes: [
      {
        id: '6f1c0000-0000-4000-8000-0000000000aa',
        title: 'Ideas',
        revision: 1,
        pageCount: 1,
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-29T10:00:00.000Z',
        book: null,
      },
    ],
  })
})

const open = (viewer: { username: string } | null) =>
  mountRoute(Route, '/account/notes/', { sourceUrl: null }, { url: '/account/notes', context: { viewer } })

describe('the notes page', () => {
  it('sends a visitor who is signed out to sign in, and back here after', async () => {
    const router = await open(null)
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: '/account/notes' })
    expect(server.getNotesList).not.toHaveBeenCalled()
  })

  it("lists the reader's notes", async () => {
    await open({ username: 'ada' })
    await expect
      .element(page.getByRole('list', { name: 'Your notes' }).getByRole('link', { name: /^Ideas/ }))
      .toBeVisible()
  })
})
