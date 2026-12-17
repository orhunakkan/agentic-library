import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { closeDb, getDb } from '~/server/db'
import {
  allTags,
  highlightsToTag,
  tagHighlights,
  tagsForSuggesting,
  untaggedHighlights,
} from '~/server/highlights/tagging'
import { scheduleReadwisePush } from '~/server/readwise/schedule'
import { nudgeWebhooks } from '~/server/webhooks/schedule'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'
import { queuedEvents, webhookFor } from '../../../support/server/webhooks'

vi.mock('~/server/readwise/schedule', () => ({ scheduleReadwisePush: vi.fn() }))
vi.mock('~/server/webhooks/schedule', () => ({ nudgeWebhooks: vi.fn() }))

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})
beforeEach(() => {
  vi.mocked(scheduleReadwisePush).mockClear()
  vi.mocked(nudgeWebhooks).mockClear()
})

async function highlight(
  userId: number,
  {
    tags = [],
    slug = 'pride-and-prejudice',
    book = null,
    note = null,
  }: { tags?: string[]; slug?: string; book?: string | null; note?: string | null } = {},
): Promise<string> {
  const [row] = await raw<{ id: string }[]>`
    insert into highlights (user_id, book_slug, user_book_id, chapter, page, start_offset, end_offset, exact, prefix,
      suffix, color, note, tags, updated_at)
    values (${userId}, ${book ? null : slug}, ${book}, 'chapter-1', 1, 0, 9, 'It is a truth', '', '', 'yellow', ${note},
      ${tags}, '2026-01-01T00:00:00Z')
    returning id`
  return row?.id ?? ''
}

const stored = async (id: string) => {
  const [row] = await raw<{ tags: string[]; updated_at: Date }[]>`
    select tags, updated_at from highlights where id = ${id}`
  return { tags: row?.tags, moved: (row?.updated_at.getTime() ?? 0) > Date.parse('2026-01-01T00:00:00Z') }
}

const NOWHERE = '6f1c0000-0000-4000-8000-000000000000'
const TEN = Array.from({ length: 10 }, (_, i) => `tag${i}`)

describe('tagHighlights', () => {
  it('adds the tag beside the others, and tells webhooks once per highlight, across books, and Readwise', async () => {
    const { id: userId } = await newReader(db())
    const first = await highlight(userId, { tags: ['pride'] })
    const second = await highlight(userId, { slug: 'fixture-code-book' })
    await webhookFor(userId)
    expect(await tagHighlights(db(), userId, [first, second], 'marriage')).toEqual({ tagged: 2, full: 0 })
    expect(await stored(first)).toEqual({ tags: ['pride', 'marriage'], moved: true })
    expect(await stored(second)).toEqual({ tags: ['marriage'], moved: true })
    const events = await queuedEvents(userId)
    expect(events.map((event) => event.event)).toEqual(['highlight.updated', 'highlight.updated'])
    expect(events.map((event) => event.subject).sort()).toEqual([first, second].sort())
    expect(scheduleReadwisePush).toHaveBeenCalledExactlyOnceWith(userId)
    expect(nudgeWebhooks).toHaveBeenCalledOnce()
  })

  it('never doubles a tag or goes past ten, and then changes nothing and tells nobody', async () => {
    const { id: userId } = await newReader(db())
    const tagged = await highlight(userId, { tags: ['marriage'] })
    const full = await highlight(userId, { tags: TEN })
    const fullWithIt = await highlight(userId, { tags: [...TEN.slice(1), 'marriage'] })
    await webhookFor(userId)
    expect(await tagHighlights(db(), userId, [tagged, full, fullWithIt, NOWHERE], 'marriage')).toEqual({
      tagged: 0,
      full: 1,
    })
    expect(await stored(tagged)).toEqual({ tags: ['marriage'], moved: false })
    expect(await stored(full)).toEqual({ tags: TEN, moved: false })
    expect(await queuedEvents(userId)).toEqual([])
    expect(scheduleReadwisePush).not.toHaveBeenCalled()
    expect(nudgeWebhooks).not.toHaveBeenCalled()
  })

  it('adds one tag and one event when asked twice at once', async () => {
    const { id: userId } = await newReader(db())
    const id = await highlight(userId)
    await webhookFor(userId)
    const results = await Promise.all([1, 2].map(() => tagHighlights(db(), userId, [id], 'marriage')))
    expect(results.map((result) => result.tagged).sort()).toEqual([0, 1])
    expect((await stored(id)).tags).toEqual(['marriage'])
    expect(await queuedEvents(userId)).toHaveLength(1)
  })

  it('leaves another reader’s highlight alone', async () => {
    const { id: userId } = await newReader(db())
    const { id: other } = await newReader(db())
    const theirs = await highlight(other)
    expect(await tagHighlights(db(), userId, [theirs], 'marriage')).toEqual({ tagged: 0, full: 0 })
    expect(await stored(theirs)).toEqual({ tags: [], moved: false })
  })
})

describe('highlightsToTag', () => {
  it('answers the reader’s highlights in the order asked, with their books’ names where they still have one', async () => {
    const { id: userId } = await newReader(db())
    const { id: other } = await newReader(db())
    const gone = await highlight(userId, { slug: 'withdrawn-book' })
    const noted = await highlight(userId, { note: 'Irony', tags: ['wit'] })
    const theirs = await highlight(other)
    expect(await highlightsToTag(db(), userId, [noted, gone, theirs, NOWHERE])).toEqual([
      {
        id: noted,
        quote: 'It is a truth',
        note: 'Irony',
        tags: ['wit'],
        bookTitle: 'Pride and Prejudice',
        bookAuthor: 'Jane Austen',
      },
      { id: gone, quote: 'It is a truth', note: null, tags: [], bookTitle: null, bookAuthor: null },
    ])
  })
})

describe('allTags', () => {
  it('names each tag of the reader’s once, and not another’s', async () => {
    const { id: userId } = await newReader(db())
    await highlight(userId, { tags: ['wit', 'pride'] })
    await highlight(userId, { tags: ['wit'] })
    await highlight((await newReader(db())).id, { tags: ['irony'] })
    expect((await allTags(db(), userId)).sort()).toEqual(['pride', 'wit'])
  })
})

describe('untaggedHighlights', () => {
  it('names the reader’s highlights with no tag that weren’t asked about, newest first', async () => {
    const { id: userId } = await newReader(db())
    await highlight((await newReader(db())).id)
    await highlight(userId, { tags: ['wit'] })
    const older = await highlight(userId)
    await raw`update highlights set created_at = now() - interval '1 day' where id = ${older}`
    const newer = await highlight(userId)
    const asked = await highlight(userId)
    await raw`insert into organise_items (user_id, highlight_id, state) values (${userId}, ${asked}, 'settled')`
    expect(await untaggedHighlights(db(), userId)).toEqual([newer, older])
  })
})

describe('tagsForSuggesting', () => {
  it('names the reader’s tags, most used first', async () => {
    const { id: userId } = await newReader(db())
    await highlight(userId, { tags: ['pride'] })
    await highlight(userId, { tags: ['wit', 'pride'] })
    expect(await tagsForSuggesting(db(), userId)).toEqual(['pride', 'wit'])
  })
})
