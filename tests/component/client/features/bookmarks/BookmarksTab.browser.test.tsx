import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { BookmarksTab } from '~/client/features/bookmarks/BookmarksTab'
import type { AudioBookmarkItem, AudioBookmarksApi } from '~/client/features/bookmarks/use-audio-bookmarks'
import type { BookmarkItem, BookmarksApi } from '~/client/features/bookmarks/use-bookmarks'
import { buildReaderView } from '~/shared/content/reader-view'
import { chapterFixture, metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { withPlayer } from '../../../../support/client/player'
import { mountAt } from '../../../../support/client/router'

/** The player under the tab reads aloud through the browser's voices, which no test here uses. */
vi.mock('~/client/features/read-aloud/browser-read-aloud', () => ({ browserReadAloud: () => () => null }))
/** The player's listening bookmarks load from a server function, which imports TanStack Start; none is called here. */
vi.mock('~/server/account-functions', () => ({ getAudioBookmarks: vi.fn() }))

const builtView = buildReaderView({ meta: metaFor('essays'), catalog: fixtureCatalog }, chapterFixture, 'history', '2')
if (!builtView) throw new Error('The essays fixture has no page 2 of History')
const VIEW = builtView

/** A place in the book, with its chapter and label accented, as data stays as it is in every language. */
const place = (pageHref: string) => ({
  chapterIndex: 0,
  chapterTitle: 'Ĥíšţóŕý',
  chapter: 'history',
  page: 2,
  pageHref,
  label: 'Ćĥ. 1 · ṕ. 2',
  position: 1,
})

const PAGE: BookmarkItem = {
  key: 'b-here',
  pending: false,
  id: 'b-here',
  status: 'ok',
  opening: 'Ţĥéŕé íš óńé ḿíńð',
  place: place(VIEW.canonicalPath),
  createdAt: '2026-11-01T10:00:00.000Z',
}
const ELSEWHERE: BookmarkItem = { ...PAGE, key: 'b-there', id: 'b-there', place: place('/read/essays/history/3') }
const GONE: BookmarkItem = { ...PAGE, key: 'b-gone', id: 'b-gone', status: 'missing', place: null }
const VOICE: AudioBookmarkItem = {
  key: 'v-1',
  pending: false,
  kind: 'voice',
  id: 'v-1',
  status: 'ok',
  opening: 'Óƒ ţĥé ţéхţ',
  place: { ...place('/read/essays/history/3'), start: 12 },
  note: null,
  createdAt: '2026-11-01T10:00:00.000Z',
}
const VOICE_GONE: AudioBookmarkItem = { ...VOICE, key: 'v-2', id: 'v-2', status: 'missing', place: null }
const VOICE_NOTED: AudioBookmarkItem = { ...VOICE, key: 'v-3', id: 'v-3', note: 'Ŵĥŷ şĥé ĺéƒţ' }

const pages = (items: BookmarkItem[], state: BookmarksApi['state'] = 'ready'): BookmarksApi => ({
  state,
  items,
  onPage: () => [],
  toggle: vi.fn(),
  remove: vi.fn(),
  retry: vi.fn(),
})
const voices = (items: AudioBookmarkItem[]): AudioBookmarksApi => ({
  book: VIEW.book.slug,
  state: 'ready',
  items,
  add: vi.fn(),
  remove: vi.fn(),
  setNote: vi.fn(),
  retry: vi.fn(),
})

type TabState = [
  string,
  {
    items?: BookmarkItem[]
    audio?: AudioBookmarkItem[]
    state?: BookmarksApi['state']
    offline?: boolean
    savedLater?: boolean
  },
]

/** Every state the tab shows, for its text in English and in the pseudo-locale. */
const STATES: TabState[] = [
  ['with no bookmarks', {}],
  [
    'with page and listening bookmarks, some no longer found',
    { items: [PAGE, ELSEWHERE, GONE], audio: [VOICE, VOICE_GONE] },
  ],
  ['with a note on a listening bookmark', { audio: [VOICE_NOTED] }],
  ['offline, with changes saved later', { items: [PAGE], savedLater: true }],
  ['offline with no bookmarks, with changes saved later', { savedLater: true }],
  ['signed out', { state: 'signed_out' }],
  ['loading', { state: 'loading' }],
  ['unavailable', { state: 'unavailable' }],
  ['offline, with nothing kept', { offline: true }],
]

async function mountTab(
  { items = [], audio = [], state = 'ready', offline = false, savedLater = false }: TabState[1],
  locale: 'en' | 'en-XA',
) {
  await mountAt(
    VIEW.canonicalPath,
    withPlayer(
      <BookmarksTab
        api={pages(items, state)}
        audio={voices(audio)}
        canPlay
        view={VIEW}
        offline={offline}
        savedLater={savedLater}
      />,
      false,
    ),
    { locale },
  )
}

describe('BookmarksTab', () => {
  it('has no accessibility problems with page and listening bookmarks, some no longer found', async () => {
    await mountTab({ items: [PAGE, ELSEWHERE, GONE], audio: [VOICE, VOICE_GONE] }, 'en')
    await expect.poll(() => page.getByTestId('bookmark-item').elements().length).toBe(3)
    await expect.poll(() => page.getByTestId('bookmark-listening-item').elements().length).toBe(2)
    await expectNoAxeViolations(document.body)
  })
})

describe('a read-aloud bookmark’s note', () => {
  it('shows under the bookmark, with nothing to edit it, and not where there is none', async () => {
    await mountTab({ audio: [{ ...VOICE, note: 'Ask Sam.\nThen Ada.' }, VOICE_GONE] }, 'en')
    const item = page.getByTestId('bookmark-listening-item').first()
    await expect.element(item.getByTestId('bookmark-listening-note')).toMatchTextContent('Ask Sam.')
    expect(page.getByTestId('bookmark-listening-note').elements()).toHaveLength(1)
    expect(page.getByRole('button', { name: /note/i }).query()).toBeNull()
  })
})

describe('the Bookmarks tab’s text', () => {
  it.each(STATES)('reads in English as it did before translation: %s', async (_name, state) => {
    await mountTab(state, 'en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(STATES)('leaves no English in the pseudo-locale: %s', async (_name, state) => {
    await mountTab(state, 'en-XA')
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
