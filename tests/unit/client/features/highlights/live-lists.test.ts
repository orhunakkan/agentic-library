import { describe, expect, it, vi } from 'vitest'
import { type HighlightDeps, HighlightList, PROBLEM_TEXT } from '~/client/features/highlights/highlight-list'
import {
  ALREADY_HIGHLIGHTED,
  hasList,
  highlightedText,
  highlightSentence,
  registerList,
  type Sentence,
  type SentenceDeps,
  subscribeLists,
} from '~/client/features/highlights/live-lists'
import type { HighlightView } from '~/shared/highlights/group'

const ID = '6f1c0000-0000-4000-8000-000000000001'

/** The sentence "Trust thyself." on page 2 of `book`'s chapter "self". The lists live for the session, so each test reads its own book. */
const sentence = (book: string, start = 140, end = 154): Sentence => ({
  book,
  position: { chapter: 'self', page: 2 },
  start,
  end,
  text: 'Trust thyself.',
  place: {
    chapterIndex: 1,
    chapterTitle: 'Self',
    chapter: 'self',
    page: 2,
    pageHref: `/read/${book}/self/2`,
    label: 'Ch. 2 · p. 2',
    position: 1,
    start,
    end,
  },
})

const saved = (book: string, start = 140, end = 154): HighlightView => {
  const { place } = sentence(book, start, end)
  return {
    id: ID,
    color: 'blue',
    note: null,
    tags: [],
    text: 'Trust thyself.',
    status: 'ok',
    place: { ...place, href: place.pageHref },
    createdAt: '2026-12-07T10:00:00.000Z',
    updatedAt: '2026-12-07T10:00:00.000Z',
  }
}

/** The reader's list for `book`, already holding `highlights`, with what it sends recorded. */
async function readerList(book: string, highlights: HighlightView[] = []) {
  const deps: HighlightDeps = {
    load: async () => ({ state: 'ready', highlights }),
    create: vi.fn(async () => ({ ok: true as const, value: saved(book) })),
    update: vi.fn(),
    remove: vi.fn(),
    toast: vi.fn(),
  }
  const list = new HighlightList(book, deps, 'loading')
  await list.load()
  return { list, deps }
}

/** A direct post that answers `answer`, with a fixed id. */
function direct(answer: Awaited<ReturnType<SentenceDeps['create']>> = { ok: true, value: saved('x') }) {
  const toasts: string[] = []
  const deps: SentenceDeps = { create: vi.fn(async () => answer), newId: () => ID }
  return { deps, toasts, toast: (text: string) => void toasts.push(text) }
}

describe('highlightSentence with the reader’s list open', () => {
  it('adds the sentence to the list in its colour, and stops once the list is unregistered', async () => {
    const { list, deps: listDeps } = await readerList('nature')
    list.recolor('none', 'blue')
    const unregister = registerList('nature', list)
    const post = direct()
    expect(highlightSentence(sentence('nature'), post.toast, post.deps)).toBe('shown')
    expect(list.getSnapshot().items).toMatchObject([{ text: 'Trust thyself.', color: 'blue', pending: true }])
    expect(listDeps.create).toHaveBeenCalledWith({
      book: 'nature',
      position: { chapter: 'self', page: 2 },
      start: 140,
      end: 154,
      text: 'Trust thyself.',
      color: 'blue',
    })
    expect(post.deps.create).not.toHaveBeenCalled()

    unregister()
    expect(highlightSentence(sentence('nature', 155, 170), post.toast, post.deps)).toBe('sent')
    expect(list.getSnapshot().items).toHaveLength(1)
  })

  it('is a duplicate when the list has a highlight of the same span on the same page', async () => {
    const { list, deps } = await readerList('essays', [saved('essays')])
    const unregister = registerList('essays', list)
    const post = direct()
    expect(highlightSentence(sentence('essays'), post.toast, post.deps)).toBe('duplicate')
    expect(highlightSentence(sentence('essays', 140, 160), post.toast, post.deps)).toBe('shown')
    expect(deps.create).toHaveBeenCalledTimes(1)
    unregister()
  })

  it('keeps a newer list for the book when an older one unregisters, and tells subscribers of each change', async () => {
    const changes = vi.fn()
    const stop = subscribeLists(changes)
    const first = await readerList('walden')
    const second = await readerList('walden')
    const unregisterFirst = registerList('walden', first.list)
    const unregisterSecond = registerList('walden', second.list)
    unregisterFirst()
    expect(hasList('walden')).toBe(true)
    const post = direct()
    expect(highlightSentence(sentence('walden'), post.toast, post.deps)).toBe('shown')
    expect(second.list.getSnapshot().items).toHaveLength(1)
    unregisterSecond()
    expect(hasList('walden')).toBe(false)
    expect(changes).toHaveBeenCalledTimes(3)
    stop()
    registerList('walden', first.list)()
    expect(changes).toHaveBeenCalledTimes(3)
  })
})

describe('highlightSentence without the reader', () => {
  it('posts the sentence in yellow under a new id', () => {
    const post = direct()
    expect(highlightSentence(sentence('fate'), post.toast, post.deps)).toBe('sent')
    expect(post.deps.create).toHaveBeenCalledWith({
      id: ID,
      book: 'fate',
      position: { chapter: 'self', page: 2 },
      start: 140,
      end: 154,
      text: 'Trust thyself.',
      color: 'yellow',
    })
  })

  it('is a duplicate on a second press of the same sentence, not of another one or another book', () => {
    const post = direct()
    expect(highlightSentence(sentence('compensation'), post.toast, post.deps)).toBe('sent')
    expect(highlightSentence(sentence('compensation'), post.toast, post.deps)).toBe('duplicate')
    expect(highlightSentence(sentence('compensation', 155, 170), post.toast, post.deps)).toBe('sent')
    expect(highlightSentence(sentence('friendship'), post.toast, post.deps)).toBe('sent')
    expect(post.deps.create).toHaveBeenCalledTimes(3)
  })

  it('says why a refused post was refused, and lets the sentence be pressed again', async () => {
    const post = direct({ ok: false, problem: 'quota-book' })
    expect(highlightSentence(sentence('prudence'), post.toast, post.deps)).toBe('sent')
    await vi.waitFor(() => expect(post.toasts).toEqual([PROBLEM_TEXT['quota-book']]))
    expect(highlightSentence(sentence('prudence'), post.toast, post.deps)).toBe('sent')
  })

  it('says nothing more once the post is saved', async () => {
    const post = direct()
    highlightSentence(sentence('heroism'), post.toast, post.deps)
    await vi.waitFor(() => expect(post.deps.create).toHaveBeenCalled())
    await Promise.resolve()
    expect(post.toasts).toEqual([])
  })
})

describe('what the button says', () => {
  it('names the sentence kept, on one line, cut after 50 characters', () => {
    expect(highlightedText('Trust thyself.')).toBe('Highlighted: “Trust thyself.”')
    expect(highlightedText(' Every  heart\nvibrates to that iron string. ')).toBe(
      'Highlighted: “Every heart vibrates to that iron string.”',
    )
    const long = 'Whoso would be a man, must be a nonconformist. He who would gather immortal palms'
    expect(highlightedText(long)).toBe('Highlighted: “Whoso would be a man, must be a nonconformist. He…”')
    expect(highlightedText(`${'😀'.repeat(50)}!`)).toBe(`Highlighted: “${'😀'.repeat(50)}…”`)
  })

  it('says a second press found the sentence already highlighted', () => {
    expect(ALREADY_HIGHLIGHTED).toBe('This sentence is already highlighted.')
  })
})
