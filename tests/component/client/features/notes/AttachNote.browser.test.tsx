import '~/client/styles/app.css'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { AttachNote } from '~/client/features/notes/AttachNote'
import { forgetThumbnails } from '~/client/features/notes/thumbnails'
import type { NoteLinkRequest, NoteListRow, NotesListState } from '~/shared/notes/contract'
import { json } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const server = vi.hoisted(() => ({
  getNotesList: vi.fn<(options: { data: { q: string | null } }) => Promise<NotesListState>>(),
}))
vi.mock('~/server/account-functions', () => server)

const idOf = (n: number) => `6f1c0000-0000-4000-8000-${String(n).padStart(12, '0')}`

const row = (n: number, over: Partial<NoteListRow> = {}): NoteListRow => ({
  id: idOf(n),
  title: null,
  revision: 1,
  pageCount: 1,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  book: null,
  ...over,
})

const list = (notes: NoteListRow[], q: string | null = null, total = notes.length): NotesListState => ({
  kind: 'list',
  notes,
  pageColor: 'light',
  q,
  total,
})

const ON_PAGE: NoteLinkRequest = { book: 'essays', position: { chapter: 'history', page: 1 } }
const ON_HIGHLIGHT: NoteLinkRequest = { book: 'essays', highlight: idOf(80) }

const panel = page.getByTestId('notes-panel')
const search = panel.getByRole('searchbox', { name: 'Search your notes' })
const rows = panel.getByTestId('attach-note')

let fetchSpy: MockInstance<typeof fetch>
/** The answers to the next changes asked for; each after them is taken. */
let refusals: Response[]
/** The changes asked for, without the thumbnails read. */
const changes = () =>
  fetchSpy.mock.calls
    .filter(([path]) => !String(path).endsWith('?first'))
    .map(([path, init]) => ({ path, body: JSON.parse(String(init?.body)) }))

beforeEach(() => {
  forgetThumbnails()
  refusals = []
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (path) =>
      String(path).endsWith('?first')
        ? json(200, { title: null, pages: [], revision: 1, updatedAt: '2026-12-01T10:00:00.000Z' })
        : (refusals.shift() ?? json(200, { revision: 1 })),
    )
  server.getNotesList.mockResolvedValue(list([row(1, { title: 'Darcy' }), row(2, { title: 'Budget' })]))
})

async function open(link: NoteLinkRequest = ON_PAGE, locale: TestLocale = 'en') {
  const on = { attached: vi.fn(), back: vi.fn(), close: vi.fn(), openNote: vi.fn() }
  await mountAt(
    '/read/essays/history',
    <div style={{ width: 380, height: 600 }} className="bg-r-page">
      <AttachNote link={link} onAttached={on.attached} onBack={on.back} onClose={on.close} onOpenNote={on.openNote} />
    </div>,
    { viewer: { username: 'ada' }, locale },
  )
  return on
}

describe('AttachNote', () => {
  it('lists the reader’s notes, newest first, and says where one is attached already', async () => {
    server.getNotesList.mockResolvedValue(
      list([row(1, { title: 'Darcy', book: { slug: 'pride', title: 'Pride and Prejudice' } }), row(2)]),
    )
    await open()
    await expect.element(rows.nth(0)).toHaveAccessibleName(/^Darcy\s*On Pride and Prejudice; attaching moves it here$/)
    await expect.element(rows.nth(1)).toHaveAccessibleName('20 November 2026')
    expect(server.getNotesList).toHaveBeenCalledWith({ data: { q: null } })
  })

  it('searches once typing stops, and drops an answer to older words', async () => {
    await open()
    await expect.element(rows.nth(1)).toBeVisible()
    const slow = Promise.withResolvers<NotesListState>()
    server.getNotesList.mockImplementation(async ({ data }) =>
      data.q === 'dar' ? slow.promise : list([row(2, { title: 'Budget' })], data.q, 2),
    )
    await userEvent.type(search, 'dar')
    await expect.poll(() => server.getNotesList.mock.calls.map(([{ data }]) => data.q)).toEqual([null, 'dar'])
    await userEvent.clear(search)
    await userEvent.type(search, 'budget ')
    await expect.poll(() => rows.elements().length).toBe(1)
    expect(server.getNotesList).toHaveBeenLastCalledWith({ data: { q: 'budget' } })
    slow.resolve(list([row(1, { title: 'Darcy' })], 'dar', 2))
    await slow.promise
    await expect.element(rows).toHaveAccessibleName('Budget')
  })

  it('says when no note matches, when there are none, and when they couldn’t be loaded', async () => {
    server.getNotesList.mockResolvedValue(list([]))
    await open()
    await expect.element(panel.getByRole('status')).toHaveTextContent('You have no notes yet.')
    server.getNotesList.mockResolvedValue(list([], 'zebra', 3))
    await userEvent.type(search, 'zebra')
    await expect.element(panel.getByRole('status')).toHaveTextContent('No notes match.')

    server.getNotesList.mockRejectedValueOnce(new Error('offline'))
    await userEvent.type(search, 's')
    await expect.element(panel.getByText('Your notes couldn’t be loaded.')).toBeVisible()
    server.getNotesList.mockResolvedValue(list([row(1, { title: 'Zebras' })], 'zebras', 3))
    await panel.getByRole('button', { name: 'Try again' }).click()
    await expect.element(rows).toHaveAccessibleName('Zebras')
    expect(server.getNotesList).toHaveBeenLastCalledWith({ data: { q: 'zebras' } })
  })

  it('attaches a note in one press, by keyboard alone, however often it is pressed', async () => {
    const answer = Promise.withResolvers<Response>()
    fetchSpy.mockImplementation((path) =>
      String(path).endsWith('?first') ? Promise.resolve(json(404, { error: 'not_found' })) : answer.promise,
    )
    const on = await open()
    await expect.element(rows.nth(0)).toBeVisible()
    await expect.element(panel.getByRole('heading', { name: 'Attach a note' })).toHaveFocus()
    await userEvent.keyboard('{Tab}{Tab}{Tab}')
    await expect.element(rows.nth(0)).toHaveFocus()
    await userEvent.keyboard('{Enter}{Enter}')
    expect(changes()).toEqual([{ path: `/account/notes/${idOf(1)}`, body: { link: ON_PAGE } }])
    expect(on.attached).not.toHaveBeenCalled()
    answer.resolve(json(200, { revision: 1 }))
    await expect.poll(() => on.attached.mock.calls.length).toBe(1)
  })

  it('offers the note a highlight has already when it refuses another', async () => {
    const on = await open(ON_HIGHLIGHT)
    refusals = [json(409, { error: 'linked', noteId: idOf(7) })]
    await rows.nth(0).click()
    const alert = panel.getByRole('alert')
    await expect.element(alert).toHaveTextContent('This highlight has a note already. Open that note')
    const openIt = alert.getByRole('link', { name: 'Open that note' })
    await expect.element(openIt).toHaveAttribute('href', `/account/notes/${idOf(7)}`)
    await openIt.click()
    expect(on.openNote).toHaveBeenCalledWith(idOf(7), expect.anything())
    expect(on.attached).not.toHaveBeenCalled()
  })

  it('says when a note couldn’t be attached, and lets it be tried again', async () => {
    const on = await open()
    refusals = [json(404, { error: 'not_found' })]
    await rows.nth(1).click()
    await expect
      .element(panel.getByRole('alert'))
      .toHaveTextContent(
        'The note couldn’t be attached. Check your connection, or open the book again if it has changed.',
      )
    await rows.nth(1).click()
    await expect.poll(() => on.attached.mock.calls.length).toBe(1)
    expect(panel.getByRole('alert').query()).toBeNull()
  })

  it('goes back and closes', async () => {
    const on = await open()
    await panel.getByRole('button', { name: 'Back to notes' }).click()
    await panel.getByRole('button', { name: 'Close handwritten notes' }).click()
    expect([on.back.mock.calls.length, on.close.mock.calls.length]).toEqual([1, 1])
  })

  it('has no accessibility problems listing notes, with a refusal shown', async () => {
    server.getNotesList.mockResolvedValue(list([row(1, { title: 'Darcy', book: { slug: 'a', title: 'Essays' } })]))
    await open(ON_HIGHLIGHT)
    refusals = [json(409, { error: 'linked', noteId: idOf(7) })]
    await rows.nth(0).click()
    await expect.element(panel.getByRole('alert')).toBeVisible()
    await expectNoAxeViolations(document.body)
  })

  it('leaves no English in the pseudo-locale', async () => {
    server.getNotesList.mockResolvedValue(list([row(1, { title: 'Ðàŕçý', book: { slug: 'a', title: 'Éššàýš' } })]))
    await open(ON_HIGHLIGHT, 'en-XA')
    refusals = [json(409, { error: 'linked', noteId: idOf(7) })]
    await rows.nth(0).click()
    await expect.element(panel.getByRole('alert')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
    server.getNotesList.mockRejectedValue(new Error('offline'))
    await userEvent.type(panel.getByRole('searchbox'), 'ŵ')
    await expect.element(panel.getByTestId('attach-note-failed')).toBeVisible()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
