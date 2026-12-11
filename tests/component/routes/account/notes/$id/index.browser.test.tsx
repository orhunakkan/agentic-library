import '~/client/styles/app.css'
import { notFound } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/notes/$id/index'
import type { NoteEditorState } from '~/shared/notes/contract'
import { expectNoAxeViolations } from '../../../../../support/client/axe'
import { mountRoute } from '../../../../../support/client/router'

const server = vi.hoisted(() => ({
  getNoteEditor: vi.fn<(options: { data: { id: string } }) => Promise<NoteEditorState>>(),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the note's POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/notes/actions', () => ({ handleNoteChange: vi.fn() }))

const ID = '6f1c0000-0000-4000-8000-0000000000aa'
const PAGE_ID = '6f1c0000-0000-4000-8000-0000000000bb'
const SIGNED_IN = { viewer: { username: 'ada' } }

const open = (context: { viewer: { username: string } | null } = SIGNED_IN) =>
  mountRoute(Route, '/account/notes/$id/', { sourceUrl: null }, { url: `/account/notes/${ID}`, context })

beforeEach(() => {
  server.getNoteEditor.mockResolvedValue({
    kind: 'note',
    pageColor: 'light',
    aiProvider: 'anthropic',
    note: {
      id: ID,
      title: 'Ideas',
      pages: [
        {
          id: PAGE_ID,
          page: { version: 1, strokes: [{ tool: 'pen', color: 'ink', width: 'fine', points: [10, 10, 50] }] },
        },
      ],
      revision: 2,
      createdAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-11-29T10:00:00.000Z',
      link: null,
      texts: [],
    },
  })
})

describe('the note page', () => {
  it('sends a visitor who is signed out to sign in, and back to this note after', async () => {
    const router = await open({ viewer: null })
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: `/account/notes/${ID}` })
  })

  it('opens the stored note with its strokes', async () => {
    await open()
    expect(server.getNoteEditor).toHaveBeenCalledWith({ data: { id: ID } })
    await expect.element(page.getByRole('img', { name: 'Page 1 of 1' })).toHaveAttribute('data-strokes', '1')
    await expect.element(page.getByRole('heading', { level: 1, name: 'Ideas' })).toBeVisible()
  })

  it('has no accessibility problems with a note open', async () => {
    await open()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Ideas' })).toBeVisible()
    await expect.element(page.getByRole('img', { name: 'Page 1 of 1' })).toHaveAttribute('data-strokes', '1')
    await expectNoAxeViolations()
  })

  it('shows a not-found page for a note that isn’t there', async () => {
    server.getNoteEditor.mockImplementation(() => {
      throw notFound()
    })
    await open()
    await expect.element(page.getByText('Not Found')).toBeVisible()
    expect(page.getByRole('img', { name: 'Page 1 of 1' }).query()).toBeNull()
  })

  it('opens a note afresh every time, never on the copy it loaded before, so an editor never starts on an old revision', async () => {
    const router = await open()
    await expect.element(page.getByRole('img', { name: 'Page 1 of 1' })).toHaveAttribute('data-strokes', '1')
    await router.navigate({ to: '/library' })
    /** The note was saved since, with a second stroke, and loading it again takes a moment. */
    server.getNoteEditor.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
      return {
        kind: 'note',
        pageColor: 'light',
        aiProvider: 'anthropic',
        note: {
          id: ID,
          title: 'Ideas',
          pages: [
            {
              id: PAGE_ID,
              page: {
                version: 1,
                strokes: [
                  { tool: 'pen', color: 'ink', width: 'fine', points: [10, 10, 50] },
                  { tool: 'pen', color: 'ink', width: 'fine', points: [90, 90, 50] },
                ],
              },
            },
          ],
          revision: 3,
          createdAt: '2026-11-20T10:00:00.000Z',
          updatedAt: '2026-11-30T10:00:00.000Z',
          link: null,
          texts: [],
        },
      }
    })
    await router.navigate({ to: '/account/notes/$id', params: { id: ID } })
    expect(document.querySelector('[aria-label="Page 1 of 1"]')?.getAttribute('data-strokes')).toBe('2')
  })
})
