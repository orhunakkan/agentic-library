import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { NotesPanel } from '~/client/features/notes/NotesPanel'
import { splitNoteLinks } from '~/client/features/notes/note-links'
import { forgetThumbnails } from '~/client/features/notes/thumbnails'
import type { NoteLinkView } from '~/shared/notes/contract'
import { mountAt } from '../../../../support/client/router'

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
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          title: null,
          pages: [{ id: idOf(99), page: { version: 1, strokes: [] } }],
          revision: 1,
          updatedAt: '2026-12-01T10:00:00.000Z',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  )
})

const panel = page.getByTestId('notes-panel')
const NEW_NOTE = { book: 'pride-and-prejudice', chapter: 'chapter-6', page: 2 }

function open(
  links: NoteLinkView[] | 'loading' | 'failed',
  { onRetry = () => {}, onClose = () => {} }: { onRetry?: () => void; onClose?: () => void } = {},
) {
  const notes =
    typeof links === 'string'
      ? { state: links, split: splitNoteLinks([], HERE), reload: onRetry }
      : { state: 'ready' as const, split: splitNoteLinks(links, HERE), reload: onRetry }
  return mountAt(
    HERE,
    <NotesPanel notes={notes} newNote={NEW_NOTE} heading={<h2>Handwritten notes</h2>} onClose={onClose} />,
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
    const made = new Date('2026-11-20T10:00:00Z').toLocaleDateString(undefined, {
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

  it('closes', async () => {
    const onClose = vi.fn()
    await open([], { onClose })
    await panel.getByRole('button', { name: 'Close handwritten notes' }).click()
    expect(onClose).toHaveBeenCalled()
  })
})
