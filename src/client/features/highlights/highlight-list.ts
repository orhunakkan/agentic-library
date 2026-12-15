import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import {
  type CollectionSnapshot,
  type Entry,
  itemsUnder,
  type NamedLoadAnswer,
  OptimisticCollection,
} from '~/client/lib/optimistic-collection'
import type { ChangeResult } from '~/client/lib/post'
import type { PagePosition } from '~/shared/content/position'
import { DEFAULT_COLOR, type HighlightColor } from '~/shared/highlights/colors'
import type { HighlightPlace, HighlightView } from '~/shared/highlights/group'
import { MAX_HIGHLIGHTS_PER_BOOK, MAX_HIGHLIGHTS_PER_USER } from '~/shared/highlights/limits'
import { DEFAULT_STYLE, type HighlightStyle } from '~/shared/highlights/styles'
import type { HighlightChange, HighlightProblem, NewHighlightRequest } from './highlights-client'

export type HighlightsState = CollectionSnapshot<HighlightView>['state']

export type HighlightItem = Entry<HighlightView>

/** The limits, by names a translator reads in the messages. */
const bookLimit = MAX_HIGHLIGHTS_PER_BOOK
const accountLimit = MAX_HIGHLIGHTS_PER_USER

/** Why a highlight wasn't kept, as the list's toast says it. */
export const PROBLEM_MESSAGES: Record<HighlightProblem, MessageDescriptor> = {
  'quota-book': msg`${plural(bookLimit, {
    one: 'You’ve reached # highlight in this book.',
    other: 'You’ve reached # highlights in this book.',
  })}`,
  'quota-user': msg`${plural(accountLimit, {
    one: 'You’ve reached # highlight.',
    other: 'You’ve reached # highlights.',
  })}`,
  stale: msg`This page changed since it loaded. Reload it to highlight.`,
  signed_out: msg`You’ve been signed out. Sign in to keep highlights.`,
  not_found: msg`That highlight was already deleted.`,
  invalid: msg`Couldn’t highlight that passage.`,
  failed: msg`Couldn’t save that. Try again.`,
}

export interface NewHighlight {
  position: PagePosition
  start: number
  end: number
  text: string
  place: Omit<HighlightPlace, 'href'>
}

export type HighlightLoadAnswer = NamedLoadAnswer<'highlights', HighlightView>

export interface HighlightDeps {
  load: (book: string) => Promise<HighlightLoadAnswer>
  create: (request: NewHighlightRequest) => Promise<ChangeResult<HighlightView, HighlightProblem>>
  update: (id: string, change: HighlightChange) => Promise<ChangeResult<HighlightView, HighlightProblem>>
  remove: (id: string) => Promise<ChangeResult<true, HighlightProblem>>
  /** Shows a toast, already translated: the list translates with the `translate` it is made with. */
  toast: (text: string) => void
}

/** How a highlight looks: the colour and style the next one is made in. */
interface Look {
  color: HighlightColor
  style: HighlightStyle
}

/** The reader's highlights in one book, and the color and style the next one is made in. */
export class HighlightList extends OptimisticCollection<HighlightView, NewHighlight & Look, HighlightProblem, Look> {
  constructor(
    book: string,
    private readonly deps: HighlightDeps,
    state: HighlightsState,
    /** Turns a message into the page's language, for the toasts the list shows. */
    private readonly translate: (message: MessageDescriptor) => string,
  ) {
    super(
      {
        load: () => itemsUnder('highlights', deps.load(book)),
        /** A fill goes unsaid: it is what no style means, and a server from before styles refuses the word. */
        create: ({ position, start, end, text, color, style }) =>
          deps.create({ book, position, start, end, text, color, ...(style === DEFAULT_STYLE ? {} : { style }) }),
        update: deps.update,
        remove: deps.remove,
        removed: () => deps.toast(translate(msg`Highlight deleted`)),
        draft: (input, key) => {
          const now = new Date().toISOString()
          return {
            id: key,
            color: input.color,
            style: input.style,
            note: null,
            tags: [],
            text: input.text,
            status: 'ok',
            place: { ...input.place, href: input.place.pageHref },
            createdAt: now,
            updatedAt: now,
          }
        },
        refused: (problem) => deps.toast(translate(PROBLEM_MESSAGES[problem])),
        settle: (shown, saved) => ({
          ...saved,
          color: shown.color,
          style: shown.style,
          note: shown.note,
          tags: shown.tags,
        }),
      },
      state,
      { color: DEFAULT_COLOR, style: DEFAULT_STYLE },
    )
  }

  /** Shows the new highlight at once, in the current color and style, and returns the key it is shown by. */
  create(input: NewHighlight): string {
    return this.createSaving(input).key
  }

  /** As `create`, and also when the server saved it: its id, or null when it was refused. */
  createSaving(input: NewHighlight): { key: string; saved: Promise<string | null> } {
    const { color, style } = this.snapshot
    return this.add({ ...input, color, style })
  }

  recolor(key: string, color: HighlightColor): void {
    this.extend({ color })
    void this.update(key, { color })
  }

  restyle(key: string, style: HighlightStyle): void {
    this.extend({ style })
    void this.update(key, { style })
  }

  async saveNote(key: string, note: string): Promise<boolean> {
    const text = note.trim()
    const ok = await this.update(key, { note: text || null })
    if (ok) this.deps.toast(this.translate(msg`Note saved`))
    return ok
  }

  /** Shows `tags` at once and sends the whole list, which replaces the highlight's tags. */
  async saveTags(key: string, tags: string[]): Promise<boolean> {
    const ok = await this.update(key, { tags })
    if (ok) this.deps.toast(this.translate(msg`Tags saved`))
    return ok
  }
}
