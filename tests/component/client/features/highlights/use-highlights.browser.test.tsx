import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { type HighlightLoadAnswer, PROBLEM_MESSAGES } from '~/client/features/highlights/highlight-list'
import { hasList } from '~/client/features/highlights/live-lists'
import { useHighlights } from '~/client/features/highlights/use-highlights'
import { MARKS_CACHE, saveMarks } from '~/client/features/offline/marks-store'
import { announcePendingSent, PENDING_KEY, pendingChanges } from '~/client/features/offline/pending-changes'
import { BOOKS_CACHE } from '~/client/features/offline/store'
import type { HighlightErrorCode } from '~/server/highlights/actions'
import type { BookmarkView } from '~/shared/bookmarks/bookmarks'
import type { HighlightColor } from '~/shared/highlights/colors'
import type { HighlightView } from '~/shared/highlights/group'
import { offlineBookUrl } from '~/shared/offline/book'
import { catalogueCopy } from '../../../../fixtures/offline-books'
import { type ErrorAnswer, requestsSent } from '../../../../support/client/answers'
import { testI18n } from '../../../../support/client/i18n'
import { mountHook } from '../../../../support/client/mount'

const english = testI18n('en')

/** The book's highlights, as the server function loads them; each test says what it answers. */
const server = vi.hoisted(() => ({ getBookHighlights: vi.fn() }))
vi.mock('~/server/account-functions', () => server)

/**
 * A highlight endpoint's answer, as `src/server/highlights/actions.ts` sends it. The refusal codes are the handler's
 * own type; the success body has no shared type, so it is written to match the handler.
 */
const highlightJson = (status: number, body: { highlight: HighlightView } | ErrorAnswer<HighlightErrorCode>) =>
  Response.json(body, { status })

/** The network: each test says what the highlight endpoints answer, and a request it didn't expect gets no answer. */
let fetchSpy: MockInstance<typeof fetch>

const sent = () => requestsSent(fetchSpy)

function highlight(id: string, color: HighlightColor = 'yellow'): HighlightView {
  return {
    id,
    color,
    style: 'fill',
    note: null,
    tags: [],
    text: `Passage ${id}`,
    status: 'ok',
    place: {
      chapterIndex: 0,
      chapterTitle: 'Loomings',
      chapter: 'loomings',
      page: 1,
      pageHref: '/read/moby-dick/loomings',
      href: '/read/moby-dick/loomings',
      label: 'Ch. 1 · p. 1',
      position: 0,
      start: 0,
      end: 10,
    },
    createdAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
  }
}

const ready = (...highlights: HighlightView[]): HighlightLoadAnswer => ({ state: 'ready', highlights })

interface Props {
  book: string
  signedIn: boolean
  embedded: boolean
  offline?: { account: string } | null
}

const signedInTo = (book: string): Props => ({ book, signedIn: true, embedded: false })

const useHighlightsOf = ({ book, ...options }: Props) => useHighlights(book, options)

const withToasts = (children: ReactNode) => <ToastProvider>{children}</ToastProvider>

const mountHighlights = (props: Props) => mountHook(useHighlightsOf, props, withToasts)

const ids = (items: readonly { id: string }[]) => items.map((item) => item.id)

/** A downloaded book with its highlights and bookmarks kept as Ada's, and changes queued offline, all in this browser. */
const OFFLINE_TEXT = 'There is one mind common to all individual men.'
const offlineCopy = catalogueCopy({
  content: {
    kind: 'chapter',
    slug: 'essays',
    chapters: [
      { id: 'ch_1', slug: 'history', title: 'History', pages: ['<p>Intro.</p>', `<p>${OFFLINE_TEXT}</p>`] },
      { id: 'ch_2', slug: 'self-reliance', title: 'Self-Reliance', pages: ['<p>Trust thyself.</p>'] },
    ],
  },
})

async function keepOffline(marks: { highlights?: HighlightView[]; bookmarks?: BookmarkView[] }) {
  await (await caches.open(BOOKS_CACHE)).put(offlineBookUrl('essays'), Response.json(offlineCopy))
  await saveMarks({ account: 'ada', book: 'essays', highlights: [], bookmarks: [], ...marks })
}

async function forgetOffline() {
  await caches.delete(BOOKS_CACHE)
  await caches.delete(MARKS_CACHE)
  pendingChanges.forget()
}

/**
 * Waits until every promise callback already queued has run, so an answer the hook should ignore has had its chance
 * to show. It waits for the next task, not for any length of time.
 */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

/**
 * The time the page reads, moved on only by `returnAfterAMinute`. It is set before each mount, as a list takes
 * `Date.now` as its clock when it starts listening for the page's return.
 */
let time = 0

/** Hides the page and brings it back a minute later, which is when a list reloads. */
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
  server.getBookHighlights.mockResolvedValue(ready())
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer for this request'))
})

describe('useHighlights', () => {
  it('loads the book’s highlights for a signed-in reader', async () => {
    server.getBookHighlights.mockResolvedValue(ready(highlight('h1'), highlight('h2')))
    const hook = mountHighlights(signedInTo('moby-dick'))
    expect(hook.current.state).toBe('loading')

    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    expect(ids(hook.current.items)).toEqual(['h1', 'h2'])
    expect(hook.current.color).toBe('yellow')
    expect(server.getBookHighlights).toHaveBeenCalledExactlyOnceWith({ data: { book: 'moby-dick' } })
  })

  it('loads nothing for a signed-out reader, or in an embedded reader', async () => {
    const signedOut = mountHighlights({ book: 'moby-dick', signedIn: false, embedded: false })
    const embedded = mountHighlights({ book: 'moby-dick', signedIn: true, embedded: true })
    expect(signedOut.current.state).toBe('signed_out')
    expect(embedded.current.state).toBe('off')

    returnAfterAMinute()
    expect(server.getBookHighlights).not.toHaveBeenCalled()
  })

  it('follows the reader signing out and back in', async () => {
    server.getBookHighlights.mockResolvedValue(ready(highlight('h1')))
    const hook = mountHighlights(signedInTo('moby-dick'))
    await vi.waitFor(() => expect(ids(hook.current.items)).toEqual(['h1']))

    hook.rerender({ book: 'moby-dick', signedIn: false, embedded: false })
    expect(hook.current.state).toBe('signed_out')
    expect(hook.current.items).toEqual([])

    hook.rerender(signedInTo('moby-dick'))
    await vi.waitFor(() => expect(ids(hook.current.items)).toEqual(['h1']))
    expect(server.getBookHighlights).toHaveBeenCalledTimes(2)
  })

  it('shows the new book’s highlights, and ignores the old book’s answer when it comes late', async () => {
    const mobyDick = Promise.withResolvers<HighlightLoadAnswer>()
    const emma = Promise.withResolvers<HighlightLoadAnswer>()
    server.getBookHighlights.mockReturnValueOnce(mobyDick.promise).mockReturnValueOnce(emma.promise)
    const hook = mountHighlights(signedInTo('moby-dick'))

    hook.rerender(signedInTo('emma'))
    expect(hook.current.state).toBe('loading')
    expect(server.getBookHighlights).toHaveBeenLastCalledWith({ data: { book: 'emma' } })
    emma.resolve(ready(highlight('e1')))
    await vi.waitFor(() => expect(ids(hook.current.items)).toEqual(['e1']))

    mobyDick.resolve(ready(highlight('m1')))
    await settled()
    expect(ids(hook.current.items)).toEqual(['e1'])
  })

  it('shows a new color at once, and puts the old one back and says why when the server refuses it', async () => {
    server.getBookHighlights.mockResolvedValue(ready(highlight('h1', 'yellow')))
    const answer = Promise.withResolvers<Response>()
    fetchSpy.mockReturnValue(answer.promise)
    const hook = mountHighlights(signedInTo('moby-dick'))
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))

    hook.current.recolor('h1', 'blue')
    await vi.waitFor(() => expect(hook.current.items[0]?.color).toBe('blue'))
    expect(hook.current.color).toBe('blue')
    expect(sent()).toEqual([
      { path: '/account/highlights/h1', method: 'POST', body: { intent: 'update', color: 'blue' } },
    ])
    answer.resolve(highlightJson(500, { error: 'failed' }))

    await vi.waitFor(() => expect(hook.current.items[0]?.color).toBe('yellow'))
    await expect.element(page.getByRole('status')).toHaveTextContent(english._(PROBLEM_MESSAGES.failed))
  })

  it('shows a new style at once, and puts the old one back when the server refuses it', async () => {
    server.getBookHighlights.mockResolvedValue(ready(highlight('h1')))
    const answer = Promise.withResolvers<Response>()
    fetchSpy.mockReturnValue(answer.promise)
    const hook = mountHighlights(signedInTo('moby-dick'))
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))

    hook.current.restyle('h1', 'underline')
    await vi.waitFor(() => expect(hook.current.items[0]?.style).toBe('underline'))
    expect(hook.current.style).toBe('underline')
    expect(sent()).toEqual([
      { path: '/account/highlights/h1', method: 'POST', body: { intent: 'update', style: 'underline' } },
    ])
    answer.resolve(highlightJson(500, { error: 'failed' }))
    await vi.waitFor(() => expect(hook.current.items[0]?.style).toBe('fill'))
  })

  it('says so when a note is saved', async () => {
    server.getBookHighlights.mockResolvedValue(ready(highlight('h1')))
    fetchSpy.mockResolvedValue(highlightJson(200, { highlight: { ...highlight('h1'), note: 'Call me Ishmael' } }))
    const hook = mountHighlights(signedInTo('moby-dick'))
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))

    expect(await hook.current.saveNote('h1', '  Call me Ishmael ')).toBe(true)
    await vi.waitFor(() => expect(hook.current.items[0]?.note).toBe('Call me Ishmael'))
    await expect.element(page.getByRole('status')).toHaveTextContent('Note saved')
  })

  it('reloads when the page comes back after a minute away, until it unmounts', async () => {
    const hook = mountHighlights(signedInTo('moby-dick'))
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    expect(server.getBookHighlights).toHaveBeenCalledOnce()

    server.getBookHighlights.mockResolvedValue(ready(highlight('h1')))
    returnAfterAMinute()
    await vi.waitFor(() => expect(ids(hook.current.items)).toEqual(['h1']))
    expect(server.getBookHighlights).toHaveBeenCalledTimes(2)

    hook.unmount()
    returnAfterAMinute()
    expect(server.getBookHighlights).toHaveBeenCalledTimes(2)
  })

  it('stops reloading on return once the reader signs out', async () => {
    const hook = mountHighlights(signedInTo('moby-dick'))
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))

    hook.rerender({ book: 'moby-dick', signedIn: false, embedded: false })
    returnAfterAMinute()
    expect(server.getBookHighlights).toHaveBeenCalledOnce()
    expect(hook.current.state).toBe('signed_out')
  })
})

describe('useHighlights offline', () => {
  beforeEach(forgetOffline)
  /** The book search reads a downloaded copy before the server, so no copy may outlive its test. */
  afterEach(forgetOffline)

  const offlineAs = (account: string): Props => ({
    book: 'essays',
    signedIn: false,
    embedded: false,
    offline: { account },
  })

  const onPage = (id: string, color: HighlightColor = 'yellow'): HighlightView => ({
    ...highlight(id, color),
    text: 'one mind',
    place: {
      chapterIndex: 0,
      chapterTitle: 'History',
      chapter: 'history',
      page: 2,
      pageHref: '/read/essays/history/2',
      href: `/read/essays/history/2#highlight-${id}`,
      label: 'Ch. 1 · p. 2',
      position: 1,
      start: 9,
      end: 17,
    },
  })

  it('loads the snapshot kept with the download, with the changes queued offline laid over it', async () => {
    await keepOffline({ highlights: [onPage('h1'), onPage('h2')] })
    pendingChanges.add('ada', { kind: 'highlight-update', id: 'h1', book: 'essays', change: { color: 'pink' }, at: 1 })
    pendingChanges.add('ada', { kind: 'highlight-delete', id: 'h2', book: 'essays', at: 2 })
    const hook = mountHighlights(offlineAs('ada'))
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    expect(hook.current.items.map((h) => [h.id, h.color])).toEqual([['h1', 'pink']])
    expect(server.getBookHighlights).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('puts a new highlight in the queue, shown at once under the id it will keep, and sends nothing', async () => {
    await keepOffline({})
    const hook = mountHighlights(offlineAs('ada'))
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    hook.current.create({
      position: { chapter: 'history', page: 2 },
      start: 9,
      end: 17,
      text: 'one mind',
      place: {
        chapterIndex: 0,
        chapterTitle: 'History',
        chapter: 'history',
        page: 2,
        pageHref: '/read/essays/history/2',
        label: 'Ch. 1 · p. 2',
        position: 1,
        start: 9,
        end: 17,
      },
    })
    await vi.waitFor(() => expect(hook.current.items.map((h) => h.pending)).toEqual([false]))
    const [shown] = hook.current.items
    const queued = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null')
    expect(queued.account).toBe('ada')
    expect(queued.changes).toMatchObject([{ kind: 'highlight-create', id: shown?.id, view: { text: 'one mind' } }])
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('useHighlights after changes made offline are sent', () => {
  it('loads the list again, and a list for a reader not signed in stays as it is', async () => {
    const hook = mountHighlights(signedInTo('moby-dick'))
    await vi.waitFor(() => expect(hook.current.state).toBe('ready'))
    const signedOut = mountHighlights({ book: 'moby-dick', signedIn: false, embedded: false })
    announcePendingSent()
    await vi.waitFor(() => expect(server.getBookHighlights).toHaveBeenCalledTimes(2))
    expect(signedOut.current.state).toBe('signed_out')
  })
})

describe('useHighlights and the player', () => {
  it('lends its list to the player while signed in and mounted, and never when embedded or signed out', async () => {
    const embedded = mountHighlights({ book: 'emma', signedIn: true, embedded: true })
    mountHighlights({ book: 'persuasion', signedIn: false, embedded: false })
    expect(hasList('emma')).toBe(false)
    expect(hasList('persuasion')).toBe(false)
    embedded.unmount()

    const hook = mountHighlights(signedInTo('emma'))
    expect(hasList('emma')).toBe(true)
    hook.rerender({ book: 'emma', signedIn: false, embedded: false })
    expect(hasList('emma')).toBe(false)
    hook.rerender(signedInTo('emma'))
    expect(hasList('emma')).toBe(true)
    hook.unmount()
    expect(hasList('emma')).toBe(false)
  })
})
