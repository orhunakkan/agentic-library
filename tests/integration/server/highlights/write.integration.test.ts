import { afterAll, beforeEach, describe, expect, vi } from 'vitest'
import { it, raw } from '../../../support/server/db-test'
import { newReader } from '../../../support/server/users'

/** What runs after a write is the schedules' own tests'; here, only that each change asks for it, and nothing else does. */
vi.mock('~/server/readwise/schedule', () => ({ scheduleReadwisePush: vi.fn() }))
vi.mock('~/server/webhooks/schedule', () => ({ nudgeWebhooks: vi.fn() }))

import { closeDb, getDb } from '~/server/db'
import { changeHighlight, type PassageInput, removeHighlight, saveHighlight } from '~/server/highlights/write'
import { scheduleReadwisePush } from '~/server/readwise/schedule'
import { nudgeWebhooks } from '~/server/webhooks/schedule'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyEbook } from '../../../support/server/audiobooks'

afterAll(async () => {
  await closeDb()
})

beforeEach(() => {
  vi.mocked(scheduleReadwisePush).mockClear()
  vi.mocked(nudgeWebhooks).mockClear()
})

const asked = () => [vi.mocked(scheduleReadwisePush).mock.calls.length, vi.mocked(nudgeWebhooks).mock.calls.length]

async function readerWithBook() {
  const reader = await newReader(getDb())
  const book = privateBookSlug(await readyEbook(raw, reader.id, { pages: [['<p>Once. Twice. Twice.</p>']] }))
  const passage = (text: string, more: Partial<PassageInput> = {}): PassageInput => ({
    book,
    text,
    color: 'yellow',
    style: 'fill',
    note: null,
    tags: [],
    ...more,
  })
  return { reader, passage }
}

describe('saveHighlight', () => {
  it('answers data, whether it makes a highlight, finds it already there or refuses it', async () => {
    const { reader, passage } = await readerWithBook()
    const made = await saveHighlight(getDb(), reader.id, passage('Once.'))
    expect(made).toEqual({ id: expect.any(String), created: true })
    expect(await saveHighlight(getDb(), reader.id, passage('Once.'))).toEqual({ ...made, created: false })
    expect(await saveHighlight(getDb(), reader.id, passage('Never.'))).toEqual({ error: 'passage_not_found' })
    const refused = await saveHighlight(getDb(), reader.id, passage('Twice.'))
    expect(refused).toMatchObject({ error: 'passage_ambiguous', matches: [{ after: ' Twice.' }, { after: '' }] })
    expect(asked()).toEqual([1, 1])
  })
})

describe('changeHighlight and removeHighlight', () => {
  it('tell Readwise and the webhooks of a change, and the webhooks alone of a deletion', async () => {
    const { reader, passage } = await readerWithBook()
    const made = await saveHighlight(getDb(), reader.id, passage('Once.'))
    const id = 'id' in made ? made.id : ''
    expect(await changeHighlight(getDb(), reader.id, id, { color: 'blue' })).toMatchObject({ id, color: 'blue' })
    expect(asked()).toEqual([2, 2])
    expect(await removeHighlight(getDb(), reader.id, id)).toBe(true)
    expect(asked()).toEqual([2, 3])
  })

  it('tell no one when the highlight isn’t the reader’s', async () => {
    const { reader, passage } = await readerWithBook()
    const made = await saveHighlight(getDb(), reader.id, passage('Once.'))
    const id = 'id' in made ? made.id : ''
    const other = await newReader(getDb())
    expect(await changeHighlight(getDb(), other.id, id, { color: 'blue' })).toBeNull()
    expect(await removeHighlight(getDb(), other.id, id)).toBe(false)
    expect(asked()).toEqual([1, 1])
  })
})
