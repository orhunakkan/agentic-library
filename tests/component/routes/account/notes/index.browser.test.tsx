import '~/client/styles/app.css'
import type { AnyRouter } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { Route } from '~/routes/account/notes/index'
import type { NotesListState } from '~/shared/notes/contract'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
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
/** The cards' links in any locale. */
const cardLinks = () => page.getByTestId('note-card-link')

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

/** The list's notes for its text: titled with the reader's own words, accented, as data stays as it is. */
const TEXT_NOTES = [
  {
    ...row('6f1c0000-0000-4000-8000-0000000000cc', 'Ŧĥé Ŵàŕ'),
    pageCount: 3,
    book: { slug: 'war', title: 'Ŵàŕ àńđ Ƥéàçé' },
  },
  { ...row('6f1c0000-0000-4000-8000-0000000000dd', 'Ŝķéţçĥéš'), updatedAt: '2026-12-01T09:59:40.000Z' },
  { ...row('6f1c0000-0000-4000-8000-0000000000ee', 'Ƣłđ ńóţéš'), updatedAt: '2026-08-01T10:00:00.000Z' },
]

/** Every state the list shows, opened in `locale`; each waits for its own text. */
const LIST_STATES: [string, (locale: TestLocale) => Promise<AnyRouter>][] = [
  [
    'with notes',
    async (locale) => {
      const router = await openText(locale, TEXT_NOTES)
      await expect.poll(() => cardLinks().all().length).toBe(3)
      return router
    },
  ],
  [
    'with no notes',
    async (locale) => {
      const router = await openText(locale, [])
      await expect.element(page.getByTestId('notes-empty')).toBeVisible()
      return router
    },
  ],
  [
    'searching',
    async (locale) => {
      const router = await openText(locale, TEXT_NOTES.slice(0, 1), '?q=war')
      await expect.element(count).toBeVisible()
      return router
    },
  ],
  [
    'searching with no match',
    async (locale) => {
      const router = await openText(locale, [], '?q=zebra')
      await expect.element(page.getByTestId('notes-search-none')).toBeVisible()
      return router
    },
  ],
  [
    'asking before a delete',
    async (locale) => {
      const router = await openText(locale, TEXT_NOTES.slice(0, 1))
      await page.getByTestId('note-delete').click()
      await expect.element(page.getByRole('dialog')).toBeVisible()
      return router
    },
  ],
  [
    'after a delete that failed',
    async (locale) => {
      const router = await openText(locale, TEXT_NOTES.slice(0, 1))
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ error: 'failed' }), { status: 500 }),
      )
      await page.getByTestId('note-delete').click()
      await page.getByTestId('note-delete-confirm').click()
      await expect.element(page.getByTestId('note-delete-error')).toBeVisible()
      return router
    },
  ],
]

/** Opens the list in `locale` with `notes` out of 3, at a fixed time, so each card's "Edited" line stays the same. */
async function openText(locale: TestLocale, notes: NotesListState['notes'], query = '') {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T10:00:00.000Z') })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const q = new URLSearchParams(query).get('q')
  server.getNotesList.mockResolvedValue({ kind: 'list', pageColor: 'auto', q, total: notes.length && 3, notes })
  return mountRoute(
    Route,
    '/account/notes/',
    { sourceUrl: null },
    {
      url: `/account/notes${query}`,
      context: { viewer: { username: 'ŵŕîţéŕ' }, locale },
    },
  )
}

/**
 * The page's text with each time written as its ISO timestamp: Intl writes a date with words of its own, such as a
 * month's name, which the pseudo-locale's catalogue doesn't accent.
 */
function textWithoutTimes(): string[] {
  for (const time of document.querySelectorAll<HTMLTimeElement>('time')) time.textContent = time.dateTime
  return visibleText(document.body)
}

describe('the notes page’s text', () => {
  it.each(LIST_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    const router = await show('en')
    expect({ title: pageTitle(router), text: visibleText(document.body) }).toMatchSnapshot()
  })

  it.each(LIST_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    const router = await show('en-XA')
    expect(untranslatedWords([pageTitle(router), ...textWithoutTimes()], ['Folio', 'AI'])).toEqual([])
  })

  it('writes when each note was edited, and an untitled note’s day, in the page’s locale', async () => {
    const untitled = { ...row('6f1c0000-0000-4000-8000-0000000000ff', 'x'), title: null }
    await openText('en-XA', [TEXT_NOTES[0] as NotesListState['notes'][number], untitled])
    await expect.poll(() => cardLinks().all().length).toBe(2)
    const ago = new Intl.RelativeTimeFormat('en-XA', { numeric: 'auto' }).format(-2, 'day')
    expect(page.getByRole('time').first().element().textContent).toBe(ago)
    const day = new Date(untitled.createdAt).toLocaleDateString('en-XA', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    expect(cardLinks().nth(1).element().textContent?.startsWith(day)).toBe(true)
  })
})
