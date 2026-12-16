import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useHandwrittenNotes } from '~/client/features/notes/use-note-links'
import type { BookNoteLinksState } from '~/server/notes/read-links'
import type { NoteLinkView } from '~/shared/notes/contract'
import { mountHook } from '../../../../support/client/mount'

const server = vi.hoisted(() => ({
  getBookNoteLinks: vi.fn<(options: { data: { book: string } }) => Promise<BookNoteLinksState>>(),
}))
vi.mock('~/server/account-functions', () => server)

const HERE = '/read/pride-and-prejudice/chapter-6/2'

const link = (noteId: string, pageHref: string): NoteLinkView => ({
  noteId,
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
    pageHref,
    label: 'p',
    position: 1,
  },
})

const ready = (...links: NoteLinkView[]): BookNoteLinksState => ({ state: 'ready', links, pageColor: 'auto' })

/** The time the page reads, moved on only by `returnAfterAMinute`, as a reload on return reads `Date.now`. */
let time = 0

/** Hides the page and brings it back a minute later, which is when the notes load again. */
function returnAfterAMinute() {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  document.dispatchEvent(new Event('visibilitychange'))
  time += 60_000
  visibility.mockReturnValue('visible')
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  time = 1_000_000
  vi.spyOn(Date, 'now').mockImplementation(() => time)
  server.getBookNoteLinks.mockResolvedValue(ready())
})

type Props = { book: string; pageHref: string; enabled: boolean }
const mountNotes = (props: Props) =>
  mountHook(({ book, pageHref, enabled }: Props) => useHandwrittenNotes(book, pageHref, enabled), props)

describe('useHandwrittenNotes', () => {
  it('loads the book’s notes and splits them by this page', async () => {
    server.getBookNoteLinks.mockResolvedValue(
      ready(link('a', HERE), link('b', '/read/pride-and-prejudice/chapter-1/1')),
    )
    const hook = mountNotes({ book: 'pride-and-prejudice', pageHref: HERE, enabled: true })
    expect(hook.current.state).toBe('loading')
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    expect(server.getBookNoteLinks).toHaveBeenCalledWith({ data: { book: 'pride-and-prejudice' } })
    expect(hook.current.split.here.map((l) => l.noteId)).toEqual(['a'])
    expect(hook.current.split.elsewhere.map((l) => l.noteId)).toEqual(['b'])
    hook.rerender({ book: 'pride-and-prejudice', pageHref: '/read/pride-and-prejudice/chapter-1/1', enabled: true })
    expect(hook.current.split.here.map((l) => l.noteId)).toEqual(['b'])
  })

  it('loads nothing while not enabled', async () => {
    const hook = mountNotes({ book: 'pride-and-prejudice', pageHref: HERE, enabled: false })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(server.getBookNoteLinks).not.toHaveBeenCalled()
    expect(hook.current.state).toBe('loading')
  })

  it('says failed when the notes can’t be loaded, and loads them again on reload', async () => {
    server.getBookNoteLinks.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ state: 'unavailable' })
    const hook = mountNotes({ book: 'pride-and-prejudice', pageHref: HERE, enabled: true })
    await vi.waitFor(() => expect(hook.current.state).toBe('failed'))
    hook.current.reload()
    await vi.waitFor(() => expect(server.getBookNoteLinks).toHaveBeenCalledTimes(2))
    expect(hook.current.state).toBe('failed')
    server.getBookNoteLinks.mockResolvedValue(ready(link('a', HERE)))
    hook.current.reload()
    await vi.waitFor(() => expect(hook.current.split.here).toHaveLength(1))
  })

  it('keeps the notes it has through a reload, one that fails, and a lost connection', async () => {
    server.getBookNoteLinks.mockResolvedValueOnce(ready(link('a', HERE)))
    const props = { book: 'pride-and-prejudice', pageHref: HERE, enabled: true }
    const hook = mountNotes(props)
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    const kept = () => [hook.current.state, hook.current.links.map((one) => one.noteId)]

    const slow = Promise.withResolvers<BookNoteLinksState>()
    server.getBookNoteLinks.mockImplementationOnce(() => slow.promise)
    const reloaded = hook.current.reload()
    expect(kept()).toEqual(['ready', ['a']])
    slow.reject(new Error('offline'))
    await reloaded
    expect(kept()).toEqual(['ready', ['a']])
    server.getBookNoteLinks.mockResolvedValueOnce({ state: 'unavailable' })
    await hook.current.reload()
    expect(kept()).toEqual(['ready', ['a']])

    hook.rerender({ ...props, enabled: false })
    expect(kept()).toEqual(['ready', ['a']])
    server.getBookNoteLinks.mockImplementationOnce(() => new Promise(() => {}))
    hook.rerender(props)
    expect(kept()).toEqual(['ready', ['a']])
  })

  it('forgets one book’s notes for another’s, and answers the page colour they are drawn on', async () => {
    server.getBookNoteLinks.mockResolvedValueOnce({
      ...ready(link('a', HERE)),
      pageColor: 'dark',
    } as BookNoteLinksState)
    const hook = mountNotes({ book: 'pride-and-prejudice', pageHref: HERE, enabled: true })
    expect(hook.current.pageColor).toBe('auto')
    await vi.waitFor(() => expect(hook.current.pageColor).toBe('dark'))
    server.getBookNoteLinks.mockImplementationOnce(() => new Promise(() => {}))
    hook.rerender({ book: 'emma', pageHref: HERE, enabled: true })
    expect([hook.current.state, hook.current.links]).toEqual(['loading', []])
  })

  it('loads again when the reader comes back to the tab', async () => {
    mountNotes({ book: 'pride-and-prejudice', pageHref: HERE, enabled: true })
    await vi.waitFor(() => expect(server.getBookNoteLinks).toHaveBeenCalledTimes(1))
    returnAfterAMinute()
    await vi.waitFor(() => expect(server.getBookNoteLinks).toHaveBeenCalledTimes(2))
  })

  it('drops an answer for the book before when a newer load has started', async () => {
    const firstAnswer = Promise.withResolvers<BookNoteLinksState>()
    server.getBookNoteLinks
      .mockImplementationOnce(() => firstAnswer.promise)
      .mockResolvedValueOnce(ready(link('new', HERE)))
    const hook = mountNotes({ book: 'pride-and-prejudice', pageHref: HERE, enabled: true })
    hook.rerender({ book: 'emma', pageHref: HERE, enabled: true })
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    firstAnswer.resolve(ready(link('old', HERE)))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(hook.current.split.here.map((l) => l.noteId)).toEqual(['new'])
  })
})
