import { type ComponentProps, useState } from 'react'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { NotesPanel, type PanelView } from '~/client/features/notes/NotesPanel'
import { splitNoteLinks } from '~/client/features/notes/note-links'
import { forgetThumbnails } from '~/client/features/notes/thumbnails'
import type { NewNoteState, NoteEditorState, NoteLinkView, NotesListState } from '~/shared/notes/contract'
import { json } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const server = vi.hoisted(() => ({
  getNoteEditor: vi.fn<(options: { data: { id: string } }) => Promise<Extract<NoteEditorState, { kind: 'note' }>>>(),
  getNewNote: vi.fn<(options: { data: { book: string | null } }) => Promise<Extract<NewNoteState, { kind: 'new' }>>>(),
  getNotesList: vi.fn<(options: { data: { q: string | null } }) => Promise<NotesListState>>(),
}))
vi.mock('~/server/account-functions', () => server)

const HERE = '/read/pride-and-prejudice/chapter-6/2'
const idOf = (n: number) => `6f1c0000-0000-4000-8000-${String(n).padStart(12, '0')}`

const link = (n: number, over: Partial<NoteLinkView> = {}): NoteLinkView => ({
  noteId: idOf(n),
  title: null,
  revision: 1,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
  kind: 'page',
  highlightId: null,
  passage: 'Opening words',
  status: 'ok',
  strip: null,
  place: {
    chapterIndex: 5,
    chapterTitle: 'Chapter 6',
    chapter: 'chapter-6',
    page: 2,
    pageHref: HERE,
    label: 'Ch. 6 · p. 2',
    position: 40,
  },
  ...over,
})

const elsewhere = (n: number, title: string) =>
  link(n, {
    title,
    place: {
      chapterIndex: 0,
      chapterTitle: 'Chapter 1',
      chapter: 'chapter-1',
      page: 1,
      pageHref: '/read/pride-and-prejudice/chapter-1/1',
      label: 'Ch. 1 · p. 1',
      position: 0,
    },
  })

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  forgetThumbnails()
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    json(200, {
      title: null,
      pages: [{ id: idOf(99), page: { version: 1, strokes: [] } }],
      revision: 1,
      updatedAt: '2026-12-01T10:00:00.000Z',
    }),
  )
})

const panel = page.getByTestId('notes-panel')
const NEW_NOTE = { book: 'pride-and-prejudice', chapter: 'chapter-6', page: 2 }

function open(
  links: NoteLinkView[] | 'loading' | 'failed',
  {
    onRetry = () => {},
    onClose = () => {},
    highlightColor,
  }: {
    onRetry?: () => void
    onClose?: () => void
    highlightColor?: ComponentProps<typeof NotesPanel>['highlightColor']
  } = {},
) {
  const notes =
    typeof links === 'string'
      ? { state: links, split: splitNoteLinks([], HERE), reload: onRetry }
      : { state: 'ready' as const, split: splitNoteLinks(links, HERE), reload: onRetry }
  return mountAt(
    HERE,
    <NotesPanel
      notes={notes}
      newNote={NEW_NOTE}
      bookTitle="Pride and Prejudice"
      heading={<h2>Handwritten notes</h2>}
      onClose={onClose}
      highlightColor={highlightColor}
    />,
    { viewer: { username: 'ada' } },
  )
}

describe('NotesPanel', () => {
  it('lists this page’s notes by title or the day they were made, each opening the note', async () => {
    await open([link(1, { title: 'Darcy' }), link(2)])
    const here = panel.getByRole('list', { name: 'On this page' })
    const items = here.getByRole('link')
    await expect.element(items.nth(0)).toHaveAccessibleName('Darcy')
    await expect.element(items.nth(0)).toHaveAttribute('href', `/account/notes/${idOf(1)}`)
    const made = new Date('2026-11-20T10:00:00Z').toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    await expect.element(items.nth(1)).toHaveAccessibleName(made)
  })

  it('draws a thumbnail of each of this page’s notes from its first page', async () => {
    await open([link(1, { revision: 3 })])
    await expect.poll(() => fetchSpy.mock.calls.map(([path]) => path)).toEqual([`/account/notes/${idOf(1)}/page?first`])
  })

  it('starts a new note on this page', async () => {
    await open([])
    await expect
      .element(panel.getByTestId('reader-new-note'))
      .toHaveAttribute('href', '/account/notes/new?book=pride-and-prejudice&chapter=chapter-6&page=2')
    await expect.element(panel.getByTestId('notes-panel-none-here')).toHaveTextContent('No notes on this page yet.')
  })

  it('lists the book’s other notes with their place, each opening the book there', async () => {
    await open([elsewhere(3, 'Opening'), link(1)])
    const others = panel.getByRole('list', { name: 'Elsewhere in this book' })
    await expect.element(others.getByRole('link')).toHaveAttribute('href', '/read/pride-and-prejudice/chapter-1/1')
    await expect.element(others.getByRole('link')).toHaveTextContent('OpeningCh. 1 · p. 1')
  })

  it('lists notes whose page is gone last, opening the note', async () => {
    await open([link(4, { title: 'Lost', status: 'missing', place: null })])
    const lost = panel.getByRole('list', { name: 'Not found in this book' })
    await expect.element(lost.getByRole('link', { name: 'Lost' })).toHaveAttribute('href', `/account/notes/${idOf(4)}`)
    expect(panel.getByRole('list', { name: 'Elsewhere in this book' }).query()).toBeNull()
  })

  it('says when the notes are loading, and offers to try again when they couldn’t be loaded', async () => {
    const onRetry = vi.fn()
    await open('loading')
    await expect.element(panel.getByTestId('notes-panel-loading')).toBeVisible()
    await open('failed', { onRetry })
    await panel.getByRole('button', { name: 'Try again' }).click()
    expect(onRetry).toHaveBeenCalled()
  })

  it('shows a note on a highlight with its passage in the highlight’s colour, or plain once the highlight is gone', async () => {
    const onHighlight = link(5, { title: 'Marked', kind: 'passage', highlightId: idOf(80), passage: 'It is a truth' })
    const orphan = link(6, { title: 'Was marked', kind: 'passage', highlightId: null, passage: 'universally known' })
    await open([onHighlight, orphan], { highlightColor: (id) => (id === idOf(80) ? 'green' : undefined) })
    const passages = panel.getByTestId('notes-panel-passage')
    await expect.element(passages.nth(0)).toHaveTextContent('It is a truth')
    await expect.element(passages.nth(0)).toHaveAttribute('data-color', 'green')
    await expect.element(passages.nth(1)).toHaveTextContent('universally known')
    expect(passages.nth(1).element().hasAttribute('data-color')).toBe(false)
    await expect.element(panel.getByRole('link', { name: /^Marked/ })).toBeVisible()
  })

  it('has no accessibility problems with notes here, elsewhere in the book and no longer found', async () => {
    const onHighlight = link(5, { title: 'Marked', kind: 'passage', highlightId: idOf(80), passage: 'It is a truth' })
    await open(
      [
        link(1, { title: 'Darcy' }),
        onHighlight,
        elsewhere(3, 'Opening'),
        link(4, { title: 'Lost', status: 'missing', place: null }),
      ],
      { highlightColor: (id) => (id === idOf(80) ? 'green' : undefined) },
    )
    await expect.element(panel.getByRole('list', { name: 'Not found in this book' })).toBeVisible()
    await expect.poll(() => fetchSpy.mock.calls.length).toBeGreaterThan(0)
    await expectNoAxeViolations(document.body)
  })

  it('closes', async () => {
    const onClose = vi.fn()
    await open([], { onClose })
    await panel.getByRole('button', { name: 'Close handwritten notes' }).click()
    expect(onClose).toHaveBeenCalled()
  })
})

/** Lets a test close the panel, as the reader's Notes button or close button does. */
interface Controls {
  close?: () => void
  /** What the panel shows, as its parent keeps it. */
  view?: PanelView
}

/**
 * The panel as the reader docks it: it keeps which view is open, and can be closed. With `notesOpenHere` false it is
 * the phone's sheet, where a note opens on its own page.
 */
function Docked({
  links,
  controls,
  reload = () => {},
  notesOpenHere,
}: {
  links: NoteLinkView[]
  controls: Controls
  reload?: () => void
  notesOpenHere?: boolean
}) {
  const [view, setView] = useState<PanelView>({ kind: 'list' })
  const [shown, setShown] = useState(true)
  controls.close = () => setShown(false)
  controls.view = view
  if (!shown) return <p>Closed</p>
  return (
    <NotesPanel
      notes={{ state: 'ready', split: splitNoteLinks(links, HERE), reload }}
      newNote={NEW_NOTE}
      notesOpenHere={notesOpenHere}
      bookTitle="Pride and Prejudice"
      heading={<h2>Handwritten notes</h2>}
      onClose={() => setShown(false)}
      view={view}
      onView={setView}
    />
  )
}

describe('NotesPanel beside the reader', () => {
  const NOTE_ID = idOf(1)
  const PAGE_ID = idOf(50)
  const notePage = page.getByRole('img', { name: 'Page 1 of 1' })
  const saveStatus = page.getByRole('status', { name: 'Save status' })

  async function dock(links: NoteLinkView[] = [link(1, { title: 'Darcy' })]) {
    const controls: Controls = {}
    const router = await mountAt(HERE, <Docked links={links} controls={controls} />, { viewer: { username: 'ada' } })
    return { controls, router }
  }

  /** Draws a short line across the page with a pen. */
  function draw() {
    const target = notePage.element()
    const rect = target.getBoundingClientRect()
    const at = (type: string, across: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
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

  const sent = () =>
    fetchSpy.mock.calls
      .filter(([path]) => !String(path).endsWith('?first'))
      .map(([path, init]) => ({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined }))

  beforeEach(() => {
    server.getNoteEditor.mockResolvedValue({
      kind: 'note',
      pageColor: 'light',
      aiProvider: 'anthropic',
      note: {
        id: NOTE_ID,
        title: 'Darcy',
        pages: [{ id: PAGE_ID, page: { version: 1, strokes: [] } }],
        revision: 4,
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
        link: null,
        texts: [],
      },
    })
    server.getNewNote.mockResolvedValue({
      kind: 'new',
      pageColor: 'dark',
      book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
      aiProvider: 'anthropic',
    })
  })

  it('opens a note in the panel, draws on it and saves it, and goes back to the list', async () => {
    await dock()
    await panel.getByRole('link', { name: 'Darcy' }).click()
    await expect.element(notePage).toBeVisible()
    expect(server.getNoteEditor).toHaveBeenCalledWith({ data: { id: NOTE_ID } })
    await expect.element(panel.getByRole('heading', { name: 'Darcy' })).toBeVisible()
    await expect
      .element(panel.getByRole('link', { name: 'Open full page' }))
      .toHaveAttribute('href', `/account/notes/${NOTE_ID}`)
    expect(page.getByRole('main').query()).toBeNull()
    expect(page.getByTestId('note-back').query()).toBeNull()
    expect(page.getByRole('group', { name: 'Page colour' }).query()).toBeNull()
    fetchSpy.mockImplementation(async () => json(200, { revision: 5 }))
    draw()
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    expect(sent()).toEqual([
      { path: `/account/notes/${NOTE_ID}`, body: { pageId: PAGE_ID, page: expect.any(Object), revision: 4 } },
    ])
    await panel.getByRole('button', { name: 'Back to notes' }).click()
    await expect.element(panel.getByRole('list', { name: 'On this page' })).toBeVisible()
  })

  it('starts a new note on this page in the panel, stored with its first stroke already attached', async () => {
    await dock([])
    await panel.getByTestId('reader-new-note').click()
    await expect.element(notePage).toBeVisible()
    expect(server.getNewNote).toHaveBeenCalledWith({ data: { book: 'pride-and-prejudice' } })
    await expect.element(panel.getByTestId('note-link')).toHaveTextContent('New note on Pride and Prejudice')
    expect(panel.getByRole('link', { name: 'Open full page' }).query()).toBeNull()
    fetchSpy
      .mockImplementationOnce(async (_path, init) =>
        json(201, { id: JSON.parse(String(init?.body)).id, revision: 1, existed: false }),
      )
      .mockImplementation(async () => json(200, { revision: 2 }))
    draw()
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    const [created] = sent()
    expect(created).toMatchObject({
      path: '/account/notes',
      body: { link: { book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 2 } } },
    })
    await expect
      .element(panel.getByRole('link', { name: 'Open full page' }))
      .toHaveAttribute('href', `/account/notes/${created?.body.id}`)
  })

  it('makes a note made in the panel the stored note its parent keeps, so it opens again as itself', async () => {
    const { controls } = await dock([])
    await panel.getByTestId('reader-new-note').click()
    await expect.element(notePage).toBeVisible()
    const session = controls.view?.kind === 'new' ? controls.view.session : -1
    fetchSpy
      .mockImplementationOnce(async (_path, init) =>
        json(201, { id: JSON.parse(String(init?.body)).id, revision: 1, existed: false }),
      )
      .mockImplementation(async () => json(200, { revision: 2 }))
    draw()
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    expect(controls.view).toEqual({ kind: 'note', id: sent()[0]?.body.id, session })
    await expect.element(panel.getByTestId('note-link')).toHaveTextContent('On Pride and Prejudice')
    expect(server.getNoteEditor).not.toHaveBeenCalled()
  })

  it('keeps the note open, and asks nothing, when the reader turns the page with a change unsaved', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { router } = await dock()
    await panel.getByRole('link', { name: 'Darcy' }).click()
    await expect.element(notePage).toBeVisible()
    fetchSpy.mockImplementation(() => new Promise(() => {}))
    draw()
    await expect.element(saveStatus).toHaveTextContent('Saving…')
    await router.navigate({ href: '/read/pride-and-prejudice/chapter-6/3' })
    expect(router.state.location.pathname).toBe('/read/pride-and-prejudice/chapter-6/3')
    expect(confirm).not.toHaveBeenCalled()
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
  })

  it('saves at once when the panel is closed with a change not yet saved', async () => {
    const { controls } = await dock()
    await panel.getByRole('link', { name: 'Darcy' }).click()
    await expect.element(notePage).toBeVisible()
    fetchSpy.mockImplementation(async () => json(200, { revision: 5 }))
    draw()
    await expect.element(saveStatus).toHaveTextContent('Saving…')
    controls.close?.()
    await expect.element(page.getByText('Closed')).toBeVisible()
    expect(sent()).toEqual([
      { path: `/account/notes/${NOTE_ID}`, body: { pageId: PAGE_ID, page: expect.any(Object), revision: 4 } },
    ])
  })

  it('still sends what was drawn during a save when the panel is closed before that save is through', async () => {
    const { controls } = await dock()
    await panel.getByRole('link', { name: 'Darcy' }).click()
    await expect.element(notePage).toBeVisible()
    const firstAnswer = Promise.withResolvers<Response>()
    fetchSpy
      .mockImplementationOnce(() => firstAnswer.promise)
      .mockImplementation(async () => json(200, { revision: 6 }))
    draw()
    await expect.poll(() => sent().length, { timeout: 3000 }).toBe(1)
    draw()
    controls.close?.()
    await expect.element(page.getByText('Closed')).toBeVisible()
    firstAnswer.resolve(json(200, { revision: 5 }))
    await expect.poll(() => sent().length).toBe(2)
    expect(sent()[1]).toMatchObject({ path: `/account/notes/${NOTE_ID}`, body: { pageId: PAGE_ID, revision: 5 } })
    expect(sent()[1]?.body.page.strokes).toHaveLength(2)
  })

  it('saves before it opens the note’s full page, so that shows what was just drawn', async () => {
    const { router } = await dock()
    await panel.getByRole('link', { name: 'Darcy' }).click()
    await expect.element(notePage).toBeVisible()
    const answer = Promise.withResolvers<Response>()
    fetchSpy.mockImplementation(() => answer.promise)
    draw()
    await panel.getByRole('link', { name: 'Open full page' }).click()
    await expect.poll(() => sent().length).toBe(1)
    expect(router.state.location.pathname).toBe(HERE)
    answer.resolve(json(200, { revision: 5 }))
    await expect.poll(() => router.state.location.pathname).toBe(`/account/notes/${NOTE_ID}`)
  })

  it('says so when a note can’t be opened in the panel, with a way to its own page', async () => {
    server.getNoteEditor.mockRejectedValue(new Error('offline'))
    await dock()
    await panel.getByRole('link', { name: 'Darcy' }).click()
    await expect.element(panel.getByTestId('notes-panel-note-failed')).toBeVisible()
    await expect
      .element(panel.getByRole('link', { name: 'Open full page' }))
      .toHaveAttribute('href', `/account/notes/${NOTE_ID}`)
  })
})

describe('attaching a note there is, from the NotesPanel', () => {
  const ON_PAGE = { book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 2 } }
  const attach = panel.getByRole('button', { name: 'Attach a note you have' })

  const changes = () =>
    fetchSpy.mock.calls
      .filter(([path]) => !String(path).endsWith('?first'))
      .map(([path, init]) => ({ path, body: JSON.parse(String(init?.body)) }))

  /** The answers to the next changes asked for; each after them is taken. */
  let refusals: Response[]

  /** The docked panel, or the phone's sheet, with a count of the times it asked for the notes again. */
  async function dock(links: NoteLinkView[], notesOpenHere?: boolean) {
    const reload = vi.fn()
    const controls: Controls = {}
    const router = await mountAt(
      HERE,
      <Docked links={links} controls={controls} reload={reload} notesOpenHere={notesOpenHere} />,
      { viewer: { username: 'ada' } },
    )
    fetchSpy.mockImplementation(async (path) =>
      String(path).endsWith('?first')
        ? json(404, { error: 'not_found' })
        : (refusals.shift() ?? json(200, { revision: 1 })),
    )
    return { reload, controls, router }
  }

  beforeEach(() => {
    refusals = []
    server.getNotesList.mockResolvedValue({
      kind: 'list',
      pageColor: 'light',
      q: null,
      total: 1,
      notes: [
        {
          id: idOf(30),
          title: 'Earlier',
          revision: 1,
          pageCount: 1,
          createdAt: '2026-11-20T10:00:00.000Z',
          updatedAt: '2026-12-01T10:00:00.000Z',
          book: null,
        },
      ],
    })
    server.getNewNote.mockResolvedValue({
      kind: 'new',
      pageColor: 'light',
      book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
      aiProvider: 'anthropic',
    })
  })

  it('attaches one to this page, loads the notes again, and goes back to the list where it was', async () => {
    const { reload } = await dock([])
    await attach.click()
    await panel.getByTestId('attach-note').click()
    await expect.element(attach).toHaveFocus()
    expect(changes()).toEqual([{ path: `/account/notes/${idOf(30)}`, body: { link: ON_PAGE } }])
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('opens the picker from the phone’s sheet, where notes still open on their own page', async () => {
    const { controls, router } = await dock([link(1, { title: 'Darcy' })], false)
    await attach.click()
    await panel.getByRole('button', { name: 'Back to notes' }).click()
    await panel.getByRole('link', { name: 'Darcy' }).click()
    expect(controls.view).toEqual({ kind: 'list' })
    await expect.poll(() => router.state.location.pathname).toBe(`/account/notes/${idOf(1)}`)
  })

  it('offers one in place of a new note until that is stored, for the place it was opened for', async () => {
    const { controls } = await dock([])
    await panel.getByTestId('reader-new-note').click()
    await expect.element(panel.getByTestId('note-page')).toBeVisible()
    await attach.click()
    expect(controls.view).toEqual({ kind: 'attach', link: ON_PAGE })
    await panel.getByTestId('attach-note').click()
    await expect.poll(() => controls.view).toEqual({ kind: 'list' })
  })

  it('stays on the notes to attach when the new note given up for one is stored late', async () => {
    const { controls, reload } = await dock([])
    await panel.getByTestId('reader-new-note').click()
    const paper = panel.getByTestId('note-page')
    await expect.element(paper).toBeVisible()
    const create = Promise.withResolvers<Response>()
    fetchSpy.mockImplementation((path) =>
      String(path) === '/account/notes' ? create.promise : Promise.resolve(json(200, { revision: 2 })),
    )
    for (const type of ['pointerdown', 'pointerup'])
      paper
        .element()
        .dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'pen', isPrimary: true }))
    await attach.click()
    await expect.poll(() => changes().length).toBe(1)
    create.resolve(json(201, { id: idOf(60), revision: 1, existed: false }))
    await expect.poll(() => reload.mock.calls.length).toBeGreaterThan(0)
    expect(controls.view).toEqual({ kind: 'attach', link: ON_PAGE })
  })

  it('opens the note a highlight has already in the panel', async () => {
    server.getNoteEditor.mockImplementation(() => new Promise(() => {}))
    const { controls } = await dock([])
    await attach.click()
    refusals = [json(409, { error: 'linked', noteId: idOf(7) })]
    await panel.getByTestId('attach-note').click()
    await panel.getByRole('link', { name: 'Open that note' }).click()
    expect(controls.view).toMatchObject({ kind: 'note', id: idOf(7) })
  })

  it('attaches a note whose page is gone to this page, or says why not', async () => {
    const { reload } = await dock([link(4, { title: 'Lost', status: 'missing', place: null })])
    const again = panel.getByRole('button', { name: 'Attach to this page: Lost' })
    refusals = [json(500, { error: 'failed' })]
    again.element().focus()
    await userEvent.keyboard('{Enter}')
    await expect
      .element(panel.getByRole('alert'))
      .toHaveTextContent(
        'The note couldn’t be attached. Check your connection, or open the book again if it has changed.',
      )
    expect(reload).not.toHaveBeenCalled()
    await again.click()
    await expect.poll(() => reload.mock.calls.length).toBe(1)
    expect(changes().at(-1)).toEqual({ path: `/account/notes/${idOf(4)}`, body: { link: ON_PAGE } })
    expect(panel.getByRole('alert').query()).toBeNull()
  })
})

describe('NotesPanel’s text', () => {
  /** The notes' titles, passages and places are data, accented as such: the places are the server's labels. */
  const BOOK = { slug: 'war', title: 'Ŵàŕ àńđ Ƥéàçé' }
  const placed = (label: string, pageHref: string) => ({
    chapterIndex: 0,
    chapterTitle: 'Çĥàƥţéŕ 1',
    chapter: 'chapter-1',
    page: 1,
    pageHref,
    label,
    position: 0,
  })
  const LINKS: NoteLinkView[] = [
    link(1, { title: 'Ðàŕçý', book: BOOK, place: placed('Çĥ. 6 · ƥ. 2', HERE) }),
    link(2, {
      title: 'Ƥàššàĝé',
      book: BOOK,
      kind: 'passage',
      highlightId: idOf(9),
      passage: 'Ŵéłł, ƥŕîńçé',
      place: placed('Çĥ. 6 · ƥ. 2', HERE),
    }),
    link(3, { title: 'Éłšéŵĥéŕé', book: BOOK, place: placed('Çĥ. 1 · ƥ. 1', '/read/war/chapter-1/1') }),
    link(4, { title: 'Ĝóńé', book: BOOK, status: 'missing', place: null }),
  ]
  const STORED_NOTE = {
    id: idOf(1),
    title: 'Ðàŕçý',
    pages: [{ id: idOf(50), page: { version: 1 as const, strokes: [] } }],
    revision: 4,
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    link: null,
    texts: [],
  }

  /** The panel in `locale`, listing `links` or loading them, with the view it starts on. */
  function openText(
    locale: TestLocale,
    links: NoteLinkView[] | 'loading' | 'failed',
    view: PanelView = { kind: 'list' },
  ) {
    const notes =
      typeof links === 'string'
        ? { state: links, split: splitNoteLinks([], HERE), reload: () => {} }
        : { state: 'ready' as const, split: splitNoteLinks(links, HERE), reload: () => {} }
    return mountAt(
      HERE,
      <NotesPanel
        notes={notes}
        newNote={NEW_NOTE}
        bookTitle={BOOK.title}
        heading={<h2>Ĥàńđŵŕîţţéń ńóţéš</h2>}
        onClose={() => {}}
        view={view}
        onView={() => {}}
      />,
      { viewer: { username: 'ŵŕîţéŕ' }, locale },
    )
  }

  const PANEL_STATES: [string, (locale: TestLocale) => Promise<void>][] = [
    [
      'listing notes here, elsewhere and gone',
      async (locale) => {
        await openText(locale, LINKS)
        await expect.element(panel.getByTestId('notes-panel-missing')).toBeVisible()
      },
    ],
    [
      'with no notes on this page',
      async (locale) => {
        await openText(locale, [])
        await expect.element(panel.getByTestId('notes-panel-none-here')).toBeVisible()
      },
    ],
    [
      'loading',
      async (locale) => {
        await openText(locale, 'loading')
        await expect.element(panel.getByTestId('notes-panel-loading')).toBeVisible()
      },
    ],
    [
      'after the notes couldn’t be loaded',
      async (locale) => {
        await openText(locale, 'failed')
        await expect.element(panel.getByTestId('notes-panel-failed')).toBeVisible()
      },
    ],
    [
      'opening a note',
      async (locale) => {
        server.getNoteEditor.mockImplementation(() => new Promise(() => {}))
        await openText(locale, LINKS, { kind: 'note', id: idOf(1), session: 1 })
        await expect.element(panel.getByTestId('notes-panel-note-loading')).toBeVisible()
      },
    ],
    [
      'after a note couldn’t be opened',
      async (locale) => {
        server.getNoteEditor.mockRejectedValue(new Error('offline'))
        await openText(locale, LINKS, { kind: 'note', id: idOf(1), session: 1 })
        await expect.element(panel.getByTestId('notes-panel-note-failed')).toBeVisible()
      },
    ],
    [
      'with a note open',
      async (locale) => {
        server.getNoteEditor.mockResolvedValue({
          kind: 'note',
          pageColor: 'light',
          aiProvider: 'anthropic',
          note: STORED_NOTE,
        })
        await openText(locale, LINKS, { kind: 'note', id: idOf(1), session: 1 })
        await expect.element(panel.getByTestId('note-page')).toBeVisible()
      },
    ],
    [
      'with a new note open',
      async (locale) => {
        server.getNewNote.mockResolvedValue({ kind: 'new', pageColor: 'light', book: BOOK, aiProvider: 'anthropic' })
        const newLink = { book: 'war', position: { chapter: 'chapter-6', page: 2 } }
        await openText(locale, LINKS, { kind: 'new', link: newLink, session: 1 })
        await expect.element(panel.getByTestId('note-page')).toBeVisible()
      },
    ],
  ]

  it.each(PANEL_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    await show('en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(PANEL_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    await show('en-XA')
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
