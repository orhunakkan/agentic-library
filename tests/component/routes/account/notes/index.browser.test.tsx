import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Route } from '~/routes/account/notes/index'
import type { NotesListState } from '~/shared/notes/contract'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mountRoute } from '../../../../support/client/router'

const server = vi.hoisted(() => ({
  getNotesList: vi.fn<(options: { data: { q: string | null } }) => Promise<NotesListState>>(),
}))
vi.mock('~/server/account-functions', () => server)
/** The route file also serves the create POST; that handler is server code, which never runs in the browser. */
vi.mock('~/server/notes/actions', () => ({ handleNoteCreate: vi.fn() }))

const row = (id: string, title: string) => ({
  id,
  title,
  revision: 1,
  pageCount: 1,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-29T10:00:00.000Z',
  book: null,
})
const IDEAS = row('6f1c0000-0000-4000-8000-0000000000aa', 'Ideas')
const ECONOMICS = row('6f1c0000-0000-4000-8000-0000000000bb', 'Economics')

beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'))
  /** The server's search, faked: a note matches when its title holds the words. */
  server.getNotesList.mockImplementation(async ({ data }) => ({
    kind: 'list',
    pageColor: 'auto',
    q: data.q,
    total: 2,
    notes: [IDEAS, ECONOMICS].filter((note) => data.q === null || note.title.toLowerCase().includes(data.q)),
  }))
})

const open = (viewer: { username: string } | null, url = '/account/notes') =>
  mountRoute(Route, '/account/notes/', { sourceUrl: null }, { url, context: { viewer } })

const box = page.getByTestId('notes-search')
const count = page.getByTestId('notes-search-count')
const cards = () => page.getByRole('list', { name: 'Your notes' }).getByRole('link')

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

  it('says a note’s handwriting can be read by your AI model, so you can search it', async () => {
    await open({ username: 'ada' })
    await expect.poll(() => page.getByTestId('notes-intro').query()?.textContent).toMatch(/read by your own AI model/)
  })

  it('offers a search box that, without JavaScript, submits a plain GET form to this page', async () => {
    await open({ username: 'ada' })
    await expect.element(box).toHaveAttribute('name', 'q')
    await expect.element(box).toHaveAttribute('placeholder', 'Search titles and handwriting read by AI')
    const form = box.element().closest('form')
    expect([form?.getAttribute('method'), form?.getAttribute('action')]).toEqual(['get', '/account/notes'])
    expect(count.query()).toBeNull()
  })

  it('puts the words typed in the URL a moment after the last key, and says how many notes match', async () => {
    const router = await open({ username: 'ada' })
    await userEvent.type(box, 'econ')
    await expect.poll(() => router.state.location.search).toEqual({ q: 'econ' })
    expect(server.getNotesList).toHaveBeenLastCalledWith({ data: { q: 'econ' } })
    await expect.element(count).toHaveTextContent('Showing 1 of 2')
    await expect.element(cards().first()).toHaveAccessibleName(/^Economics/)
    expect(server.getNotesList.mock.calls.map(([options]) => options.data.q)).not.toContain('e')
  })

  it('opens filtered from the URL, says when no note matches, and Clear shows every note again', async () => {
    const router = await open({ username: 'ada' }, '/account/notes?q=zebra')
    await expect.element(box).toHaveValue('zebra')
    await expect.element(page.getByTestId('notes-search-none')).toHaveTextContent('No notes match. Clear')
    await page.getByTestId('notes-search-clear').click()
    await expect.poll(() => router.state.location.search).toEqual({})
    await expect.element(box).toHaveValue('')
    await expect.poll(() => cards().all().length).toBe(2)
    expect(count.query()).toBeNull()
  })

  it('has no accessibility problems with notes listed', async () => {
    await open({ username: 'ada' })
    await expect.poll(() => cards().all().length).toBe(2)
    await expectNoAxeViolations()
  })
})
