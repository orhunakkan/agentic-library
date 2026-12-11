import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Route } from '~/routes/account/notes/new'
import type { NewNoteState } from '~/shared/notes/contract'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { pageTitle, type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { mountRoute } from '../../../../support/client/router'

const server = vi.hoisted(() => ({
  getNewNote: vi.fn<(options: { data: { book: string | null } }) => Promise<NewNoteState>>(),
}))
vi.mock('~/server/account-functions', () => server)

beforeEach(() => {
  server.getNewNote.mockResolvedValue({ kind: 'new', pageColor: 'auto', book: null, aiProvider: 'anthropic' })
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

  const PRIDE = { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' }
  const signedIn = { viewer: { username: 'ada' } }
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  /** Draws a short line on the page with a pen, as a reader starts a note. */
  async function draw() {
    const target = page.getByRole('img', { name: 'Page 1 of 1' }).element()
    const rect = target.getBoundingClientRect()
    const at = (type: string, across: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          pointerId: 7,
          pointerType: 'pen',
          isPrimary: true,
          button: type === 'pointermove' ? -1 : 0,
          pressure: 0.6,
          clientX: rect.left + rect.width * across,
          clientY: rect.top + rect.height * 0.2,
        }),
      )
    at('pointerdown', 0.2)
    at('pointermove', 0.3)
    at('pointerup', 0.4)
  }

  /** Answers the create and the ink save, and hands back the spy to read what was sent. */
  function answerSaves(): MockInstance<typeof fetch> {
    return vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async (_path, init) =>
        json(201, { id: JSON.parse(String(init?.body)).id, revision: 1, existed: false }),
      )
      .mockImplementation(async () => json(200, { revision: 2 }))
  }

  const createBody = (spy: MockInstance<typeof fetch>) => JSON.parse(String(spy.mock.calls[0]?.[1]?.body))

  it('attaches the note to the page in its address, naming the book until it is made', async () => {
    server.getNewNote.mockResolvedValue({ kind: 'new', pageColor: 'auto', book: PRIDE, aiProvider: 'anthropic' })
    const url = '/account/notes/new?book=pride-and-prejudice&chapter=chapter-6&page=2'
    await mountRoute(Route, '/account/notes/new', { sourceUrl: null }, { url, context: signedIn })
    expect(server.getNewNote).toHaveBeenCalledWith({ data: { book: 'pride-and-prejudice' } })
    await expect.element(page.getByTestId('note-link')).toHaveTextContent('New note on Pride and Prejudice')
    const spy = answerSaves()
    await draw()
    await expect.poll(() => spy.mock.calls.length, { timeout: 3000 }).toBeGreaterThan(0)
    expect(createBody(spy).link).toEqual({ book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 2 } })
  })

  it('attaches the note to the highlight in its address', async () => {
    server.getNewNote.mockResolvedValue({ kind: 'new', pageColor: 'auto', book: PRIDE, aiProvider: 'anthropic' })
    const highlight = '6f1c0000-0000-4000-8000-000000000001'
    const url = `/account/notes/new?book=pride-and-prejudice&highlight=${highlight}`
    await mountRoute(Route, '/account/notes/new', { sourceUrl: null }, { url, context: signedIn })
    await expect.element(page.getByTestId('note-link')).toBeVisible()
    const spy = answerSaves()
    await draw()
    await expect.poll(() => spy.mock.calls.length, { timeout: 3000 }).toBeGreaterThan(0)
    expect(createBody(spy).link).toEqual({ book: 'pride-and-prejudice', highlight })
  })

  it('drops a link it can’t read, or to a book the reader can’t open, and makes a loose note', async () => {
    const url = '/account/notes/new?book=pride-and-prejudice&chapter=chapter-6&page=0'
    await mountRoute(Route, '/account/notes/new', { sourceUrl: null }, { url, context: signedIn })
    expect(server.getNewNote).toHaveBeenCalledWith({ data: { book: null } })
    await expect.element(page.getByRole('img', { name: 'Page 1 of 1' })).toBeVisible()
    expect(page.getByTestId('note-link').query()).toBeNull()
    const spy = answerSaves()
    await draw()
    await expect.poll(() => spy.mock.calls.length, { timeout: 3000 }).toBeGreaterThan(0)
    expect(createBody(spy)).not.toHaveProperty('link')
  })

  it('makes a loose note when the book in its address can’t be opened', async () => {
    const url = '/account/notes/new?book=no-such-book&chapter=chapter-1&page=1'
    await mountRoute(Route, '/account/notes/new', { sourceUrl: null }, { url, context: signedIn })
    expect(server.getNewNote).toHaveBeenCalledWith({ data: { book: 'no-such-book' } })
    await expect.element(page.getByRole('img', { name: 'Page 1 of 1' })).toBeVisible()
    expect(page.getByTestId('note-link').query()).toBeNull()
  })

  it('has no accessibility problems on a new note for a book', async () => {
    server.getNewNote.mockResolvedValue({ kind: 'new', pageColor: 'auto', book: PRIDE, aiProvider: 'anthropic' })
    const url = '/account/notes/new?book=pride-and-prejudice&chapter=chapter-6&page=2'
    await mountRoute(Route, '/account/notes/new', { sourceUrl: null }, { url, context: signedIn })
    await expect.element(page.getByRole('heading', { level: 1, name: 'New note' })).toBeVisible()
    await expect.element(page.getByTestId('note-link')).toBeVisible()
    await expectNoAxeViolations()
  })
})

/** A new note, loose or for a book, opened in `locale`. The book's title is accented, as data stays as it is. */
async function openText(locale: TestLocale, forBook: boolean) {
  const book = forBook ? { slug: 'war', title: 'Ŵàŕ àńđ Ƥéàçé' } : null
  server.getNewNote.mockResolvedValue({ kind: 'new', pageColor: 'auto', book, aiProvider: 'anthropic' })
  const url = forBook ? '/account/notes/new?book=war&chapter=chapter-6&page=2' : '/account/notes/new'
  const context = { viewer: { username: 'ŵŕîţéŕ' }, locale }
  const router = await mountRoute(Route, '/account/notes/new', { sourceUrl: null }, { url, context })
  await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible()
  if (forBook) await expect.element(page.getByTestId('note-link')).toBeVisible()
  return router
}

const NEW_STATES: [string, boolean][] = [
  ['loose', false],
  ['for a book', true],
]

describe('the new note page’s text', () => {
  it.each(NEW_STATES)('reads in English as it did before translation: %s', async (_state, forBook) => {
    const router = await openText('en', forBook)
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(NEW_STATES)('leaves no English in the pseudo-locale: %s', async (_state, forBook) => {
    const router = await openText('en-XA', forBook)
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ['Folio'])).toEqual([])
  })
})
