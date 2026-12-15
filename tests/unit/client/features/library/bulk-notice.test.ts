import { describe, expect, it } from 'vitest'
import { bulkNotice } from '~/client/features/library/bulk-notice'
import type { LibrarySearch } from '~/client/features/library/library-view'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const POETRY = { id: '6f1c0000-0000-4000-8000-000000000001', name: 'Poetry' }
const RETRY = '2026-12-15T10:05:00.000Z'

const notice = (search: LibrarySearch, locale: 'en' | 'en-XA' = 'en') =>
  bulkNotice(search, { shelves: [POETRY], i18n: testI18n(locale), timeZone: 'UTC' })
const text = (search: LibrarySearch) => notice(search)?.text

describe('bulkNotice', () => {
  it('is nothing when no action was taken', () => {
    expect(notice({})).toBeNull()
    expect(notice({ q: 'sea', select: 1, count: 3 })).toBeNull()
  })

  it('is nothing for a download, whose answer is the file', () => {
    expect(notice({ done: 'download', count: 3 })).toBeNull()
  })

  it('names the shelf the books went on, or calls it theirs when it is gone', () => {
    expect(notice({ done: 'shelve', count: 4, skipped: 0, shelf: POETRY.id })).toEqual({
      kind: 'success',
      text: 'Added 4 books to Poetry.',
      seeRemoved: false,
    })
    expect(text({ done: 'shelve', count: 1, skipped: 0, shelf: POETRY.id })).toBe('Added 1 book to Poetry.')
    expect(text({ done: 'shelve', count: 4, skipped: 0 })).toBe('Added 4 books to your shelf.')
  })

  it('names the status set, and no status', () => {
    expect(text({ done: 'status', count: 3, skipped: 0, set: 'finished' })).toBe('Set 3 books to Finished.')
    expect(text({ done: 'status', count: 1, skipped: 0, set: 'none' })).toBe('Set 1 book to No status.')
  })

  it('says how many were removed, and how to delete the ones kept', () => {
    expect(text({ done: 'remove', count: 5, skipped: 0, kept: 0 })).toBe('Removed 5 books.')
    expect(text({ done: 'remove', count: 5, skipped: 1, kept: 2 })).toBe(
      'Removed 5 books. 2 of your own books were kept; tick “Also delete my own books for good” to delete them. 1 skipped.',
    )
    expect(text({ done: 'remove', count: 1, kept: 1 })).toBe(
      'Removed 1 book. 1 of your own books was kept; tick “Also delete my own books for good” to delete it.',
    )
  })

  it('tells books hidden, which can be restored, from books deleted for good', () => {
    expect(notice({ done: 'remove', count: 5, deleted: 2 })).toEqual({
      kind: 'success',
      text: 'Removed 3 books. Deleted 2 of your own books for good.',
      seeRemoved: true,
    })
    expect(notice({ done: 'remove', count: 1, deleted: 1 })).toEqual({
      kind: 'success',
      text: 'Deleted 1 of your own books for good.',
      seeRemoved: false,
    })
    expect(notice({ done: 'remove', count: 1, deleted: 0 })?.seeRemoved).toBe(true)
    expect(notice({ done: 'remove', count: 0, deleted: 0, skipped: 1 })?.seeRemoved).toBe(false)
  })

  it('adds how many were skipped', () => {
    expect(text({ done: 'shelve', count: 4, skipped: 2, shelf: POETRY.id })).toBe('Added 4 books to Poetry. 2 skipped.')
  })

  it('warns when nothing changed', () => {
    expect(notice({ done: 'shelve', count: 0, skipped: 2, shelf: POETRY.id })).toEqual({
      kind: 'warning',
      text: 'Added 0 books to Poetry. 2 skipped.',
      seeRemoved: false,
    })
    expect(notice({ done: 'remove', count: 0, kept: 2 })?.kind).toBe('warning')
  })

  it('says why each refusal happened', () => {
    const refused = (error: LibrarySearch['error']) => {
      const made = notice({ error })
      expect(made?.kind).toBe('warning')
      return made?.text
    }
    expect(refused('invalid')).toBe('Nothing changed. Tick from 1 to 200 books, then choose what to do with them.')
    expect(refused('limit')).toBe('Nothing was added. Your shelves hold 2000 books at most, and these don’t all fit.')
    expect(refused('missing')).toBe('Nothing was added. That shelf is gone.')
    expect(refused('no-epubs')).toBe(
      'None of those books can be downloaded. Only the books and articles you added yourself can, and not audiobooks.',
    )
    expect(refused('too-many')).toBe('A download holds 30 books at most. Tick fewer and try again.')
    expect(refused('unavailable')).toBe(
      'Something went wrong, and some of the books may not have changed. Check them, then try again.',
    )
  })

  it('says when downloads can start again, naming the zone unless it is the browser’s own', () => {
    expect(text({ error: 'rate', retry: RETRY })).toBe(
      'You can download 30 books an hour, and these don’t all fit. Try again after 10:05 UTC.',
    )
    const own = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(RETRY))
    expect(bulkNotice({ error: 'rate', retry: RETRY }, { shelves: [], i18n: testI18n('en') })?.text).toBe(
      `You can download 30 books an hour, and these don’t all fit. Try again after ${own}.`,
    )
    expect(text({ error: 'rate' })).toBe('You can download 30 books an hour, and these don’t all fit. Try again later.')
  })

  it('leaves no English in the pseudo-locale but the shelf’s name', () => {
    const states: LibrarySearch[] = [
      { done: 'shelve', count: 4, skipped: 2, shelf: POETRY.id },
      { done: 'shelve', count: 4 },
      { done: 'status', count: 3, set: 'finished' },
      { done: 'remove', count: 5, deleted: 1, skipped: 1, kept: 2 },
      ...(['invalid', 'limit', 'missing', 'no-epubs', 'too-many', 'unavailable', 'rate'] as const).map((error) => ({
        error,
      })),
      { error: 'rate', retry: RETRY },
    ]
    for (const state of states) expect(untranslatedWords([notice(state, 'en-XA')?.text ?? ''], ['Poetry'])).toEqual([])
  })
})
