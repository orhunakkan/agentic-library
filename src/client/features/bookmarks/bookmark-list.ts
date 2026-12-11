import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import {
  type CollectionSnapshot,
  type Entry,
  itemsUnder,
  type NamedLoadAnswer,
  OptimisticCollection,
} from '~/client/lib/optimistic-collection'
import {
  type BookmarkPlace,
  type BookmarkView,
  MAX_BOOKMARKS_PER_BOOK,
  MAX_BOOKMARKS_PER_USER,
  onPage,
} from '~/shared/bookmarks/bookmarks'
import type { PagePosition } from '~/shared/content/position'
import type { BookmarkProblem, BookmarkResult } from './bookmarks-client'

export type BookmarksState = CollectionSnapshot<BookmarkView>['state']

export type BookmarkItem = Entry<BookmarkView>

export interface NewBookmark {
  position: PagePosition
  place: BookmarkPlace
}

/** The limits, by names a translator reads in the messages. */
const bookLimit = MAX_BOOKMARKS_PER_BOOK
const accountLimit = MAX_BOOKMARKS_PER_USER

/** Why a bookmark wasn't kept, as the list's toast says it. */
export const PROBLEM_MESSAGES: Record<BookmarkProblem, MessageDescriptor> = {
  'quota-book': msg`${plural(bookLimit, {
    one: 'You’ve reached # bookmark in this book.',
    other: 'You’ve reached # bookmarks in this book.',
  })}`,
  'quota-user': msg`${plural(accountLimit, {
    one: 'You’ve reached # bookmark.',
    other: 'You’ve reached # bookmarks.',
  })}`,
  signed_out: msg`You’ve been signed out. Sign in to keep bookmarks.`,
  not_found: msg`That bookmark was already removed.`,
  invalid: msg`Couldn’t bookmark that page.`,
  failed: msg`Couldn’t save that. Try again.`,
}

export type LoadAnswer = NamedLoadAnswer<'bookmarks', BookmarkView>

export interface Deps {
  load: (book: string) => Promise<LoadAnswer>
  create: (request: {
    book: string
    position: PagePosition
  }) => Promise<BookmarkResult<{ bookmark: BookmarkView; created: boolean }>>
  remove: (id: string) => Promise<BookmarkResult<true>>
  /** Shows a toast, already translated: the list translates with the `translate` it is made with. */
  toast: (text: string) => void
}

/** The reader's page bookmarks in one book; the ribbon toggles the one on the page. */
export class BookmarkList extends OptimisticCollection<BookmarkView, NewBookmark, BookmarkProblem> {
  constructor(
    book: string,
    private readonly deps: Deps,
    state: BookmarksState,
    /** Turns a message into the page's language, for the toasts the list shows. */
    private readonly translate: (message: MessageDescriptor) => string,
  ) {
    super(
      {
        load: () => itemsUnder('bookmarks', deps.load(book)),
        create: async (input) => {
          const result = await deps.create({ book, position: input.position })
          return result.ok ? { ok: true, value: result.value.bookmark } : result
        },
        remove: deps.remove,
        removed: () => deps.toast(translate(msg`Bookmark removed`)),
        draft: (input, key) => ({
          id: key,
          status: 'ok',
          opening: '',
          place: input.place,
          createdAt: new Date().toISOString(),
        }),
        refused: (problem) => deps.toast(translate(PROBLEM_MESSAGES[problem])),
      },
      state,
    )
  }

  toggle(input: NewBookmark): Promise<void> {
    if (this.state !== 'ready') return Promise.resolve()
    const here = onPage(this.snapshot.items, input.place.pageHref)
    return here.length ? this.remove(here.map((b) => b.key)) : this.create(input)
  }

  private async create(input: NewBookmark): Promise<void> {
    const { saved } = this.add(input)
    this.deps.toast(this.translate(msg`Page bookmarked`))
    await saved
  }
}
