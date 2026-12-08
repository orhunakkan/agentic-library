import { afterAll, describe, expect, vi } from 'vitest'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { privateBookSlug } from '~/shared/content/book-slug'
import { readyEbook } from '../../../support/server/audiobooks'
import { it, raw } from '../../../support/server/db-test'
import { privateRef } from '../../../support/server/refs'
import { testUser } from '../../../support/server/users'

vi.mock('~/server/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/server/db')>()
  return { ...actual, getDb: vi.fn(actual.getDb) }
})

import { handleJournalForm } from '~/server/book-journal/actions'
import { journalPageState, journalSummaryState } from '~/server/book-journal/page'
import { addEntry, saveBookNote } from '~/server/book-journal/store'
import { refFor } from '~/server/books/ref'
import { hashToken, newSessionToken } from '~/server/security'
import { createSession } from '~/server/sessions'
import { BOOK_NOTE_MAX, ENTRY_MAX, MAX_ENTRIES_PER_BOOK } from '~/shared/book-journal/limits'
import { dayIn } from '~/shared/reading-stats/days'
import { brokenPool } from '../../../support/server/broken-db'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})

const origin = getConfig().appOrigin
const cookieName = getConfig().cookieSecure ? '__Host-session' : 'session'
const PROPHET = refFor('the-prophet')

let users = 0
async function signedIn() {
  const user = await testUser(db(), `journal-${++users}`, null)
  const token = newSessionToken()
  await createSession(db(), { tokenHash: hashToken(token), userId: user.id, ip: null, userAgent: 'test' })
  return { user, cookie: `${cookieName}=${token}` }
}

const page = (cookie: string | null, book?: string) =>
  journalPageState(new Request(`${origin}/account/journal`, { headers: cookie ? { cookie } : {} }), book)

const form = (cookie: string | null, fields: Record<string, string>) =>
  handleJournalForm(
    new Request(`${origin}/account/journal`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
      body: new URLSearchParams(fields).toString(),
    }),
  )

const sentTo = async (response: Promise<Response>) => {
  const answered = await response
  return [answered.status, answered.headers.get('location')]
}

async function entry(userId: number, book = PROPHET, day = '2026-12-01', body = 'An entry') {
  const added = await addEntry(db(), userId, book, { day, body, source: 'mine', question: null })
  if (typeof added === 'string') throw new Error(added)
  return added.row
}

describe('the Journal page', () => {
  it('is signed_out without a session', async () => {
    expect(await page(null)).toEqual({ kind: 'signed_out' })
  })

  it('lists every book with a journal, labelled, newest change first, and none for a new reader', async () => {
    const { user, cookie } = await signedIn()
    expect(await page(cookie)).toEqual({ kind: 'all', books: [], zone: 'UTC' })
    const mine = privateRef(await readyEbook(raw, user.id, { title: 'My diary', author: 'Me' }))
    await entry(user.id)
    await entry(user.id)
    await saveBookNote(db(), user.id, mine, 'A note')
    await raw`update book_notes set updated_at = '2026-12-05T00:00:00Z'`
    await raw`update journal_entries set updated_at = '2026-12-04T00:00:00Z'`
    expect(await page(cookie)).toEqual({
      kind: 'all',
      books: [
        {
          slug: privateBookSlug(mine.userBookId),
          title: 'My diary',
          author: 'Me',
          removed: false,
          entries: 0,
          hasNote: true,
          updatedAt: '2026-12-05T00:00:00.000Z',
        },
        {
          slug: 'the-prophet',
          title: 'The Prophet',
          author: 'Kahlil Gibran',
          removed: false,
          entries: 2,
          hasNote: false,
          updatedAt: '2026-12-04T00:00:00.000Z',
        },
      ],
      zone: 'UTC',
    })
  })

  it('shows one book’s note and entries, newest first, with today in the reader’s zone', async () => {
    const { user, cookie } = await signedIn()
    await raw`update users set time_zone = 'Asia/Tokyo' where id = ${user.id}`
    await saveBookNote(db(), user.id, PROPHET, 'On the whole')
    const older = await entry(user.id, PROPHET, '2026-11-01', 'Older')
    const newer = await entry(user.id, PROPHET, '2026-11-02', 'Newer')
    const state = await page(cookie, 'the-prophet')
    expect(state).toEqual({
      kind: 'book',
      book: {
        slug: 'the-prophet',
        title: 'The Prophet',
        author: 'Kahlil Gibran',
        removed: false,
        href: '/library/poetry-of-the-spirit/the-prophet',
      },
      note: { text: 'On the whole', updatedAt: expect.any(String) },
      entries: [expect.objectContaining({ id: newer.id }), expect.objectContaining({ id: older.id, text: 'Older' })],
      today: dayIn(new Date(), 'Asia/Tokyo'),
      latest: expect.any(String),
    })
  })

  it('stops the date fields at the reader’s tomorrow, or at the server’s when that comes first', async () => {
    const { user, cookie } = await signedIn()
    const at = (zone: string) => {
      const request = new Request(`${origin}/account/journal`, { headers: { cookie } })
      return raw`update users set time_zone = ${zone} where id = ${user.id}`.then(() =>
        journalPageState(request, 'the-prophet', new Date('2026-12-07T12:00:00Z')),
      )
    }
    expect(await at('America/Los_Angeles')).toMatchObject({ today: '2026-12-07', latest: '2026-12-08' })
    expect(await at('Pacific/Kiritimati')).toMatchObject({ today: '2026-12-08', latest: '2026-12-08' })
  })

  it('shows an empty journal for a book the reader can open, and not_found for one they can’t with nothing on it', async () => {
    const { cookie } = await signedIn()
    const other = await signedIn()
    const theirs = privateBookSlug(await readyEbook(raw, other.user.id))
    expect(await page(cookie, 'the-prophet')).toMatchObject({ kind: 'book', note: null, entries: [] })
    expect(await page(cookie, theirs)).toEqual({ kind: 'not_found' })
    expect(await page(cookie, 'no-such-book')).toEqual({ kind: 'not_found' })
  })

  it('keeps the journal of a catalogue book removed from the library', async () => {
    const { user, cookie } = await signedIn()
    await entry(user.id, refFor('gone-from-the-library'), '2026-11-01', 'Still here')
    expect(await page(cookie, 'gone-from-the-library')).toMatchObject({
      kind: 'book',
      book: { slug: 'gone-from-the-library', removed: true, href: null },
      entries: [expect.objectContaining({ text: 'Still here' })],
    })
    expect(await page(cookie)).toMatchObject({
      kind: 'all',
      books: [expect.objectContaining({ slug: 'gone-from-the-library', removed: true, entries: 1 })],
    })
  })
})

describe('the Journal page’s forms', () => {
  const back = (status: string, book = 'the-prophet') => [303, `/account/journal?book=${book}&${status}`]

  it('saves a book note, keeps its line breaks, and clears it when sent empty', async () => {
    const { cookie } = await signedIn()
    expect(
      await sentTo(form(cookie, { intent: 'save-note', book: 'the-prophet', text: 'Line one\r\nline two' })),
    ).toEqual(back('status=note-saved'))
    expect(await page(cookie, 'the-prophet')).toMatchObject({ note: { text: 'Line one\nline two' } })
    expect(await sentTo(form(cookie, { intent: 'save-note', book: 'the-prophet', text: '  ' }))).toEqual(
      back('status=note-saved'),
    )
    expect(await page(cookie, 'the-prophet')).toMatchObject({ note: null })
  })

  it('takes a note and an entry at their longest in a script that URL-encodes to 9 bytes a character', async () => {
    const { cookie } = await signedIn()
    const note = '日'.repeat(BOOK_NOTE_MAX)
    const text = '日'.repeat(ENTRY_MAX)
    expect(await sentTo(form(cookie, { intent: 'save-note', book: 'the-prophet', text: note }))).toEqual(
      back('status=note-saved'),
    )
    expect(await sentTo(form(cookie, { intent: 'add-entry', book: 'the-prophet', text }))).toEqual(back('status=added'))
    expect(await raw`select char_length(body) as n from book_notes`).toEqual([{ n: BOOK_NOTE_MAX }])
    expect(await raw`select char_length(body) as n from journal_entries`).toEqual([{ n: ENTRY_MAX }])
  })

  it('refuses a note that is too long, or on a book the reader can’t open', async () => {
    const { cookie } = await signedIn()
    const long = 'a'.repeat(BOOK_NOTE_MAX + 1)
    expect(await sentTo(form(cookie, { intent: 'save-note', book: 'the-prophet', text: long }))).toEqual(
      back('error=invalid'),
    )
    expect(await sentTo(form(cookie, { intent: 'save-note', book: 'no-such-book', text: 'Hi' }))).toEqual(
      back('error=missing', 'no-such-book'),
    )
    expect(await raw`select 1 from book_notes`).toHaveLength(0)
  })

  it('edits and clears the note of a removed book, but starts none on it', async () => {
    const { user, cookie } = await signedIn()
    const gone = refFor('gone-from-the-library')
    await saveBookNote(db(), user.id, gone, 'Before')
    expect(await sentTo(form(cookie, { intent: 'save-note', book: 'gone-from-the-library', text: 'After' }))).toEqual(
      back('status=note-saved', 'gone-from-the-library'),
    )
    expect(await raw`select body from book_notes`).toEqual([{ body: 'After' }])
    expect(await sentTo(form(cookie, { intent: 'save-note', book: 'gone-from-the-library', text: '' }))).toEqual(
      back('status=note-saved', 'gone-from-the-library'),
    )
    expect(await sentTo(form(cookie, { intent: 'save-note', book: 'gone-from-the-library', text: 'New' }))).toEqual(
      back('error=missing', 'gone-from-the-library'),
    )
    expect(await raw`select 1 from book_notes`).toHaveLength(0)
  })

  it('adds an entry on the day chosen, or today when none is', async () => {
    const { cookie } = await signedIn()
    expect(
      await sentTo(form(cookie, { intent: 'add-entry', book: 'the-prophet', day: '2026-11-30', text: 'Chosen' })),
    ).toEqual(back('status=added'))
    expect(await sentTo(form(cookie, { intent: 'add-entry', book: 'the-prophet', text: 'Today' }))).toEqual(
      back('status=added'),
    )
    expect(
      await sentTo(form(cookie, { intent: 'add-entry', book: 'the-prophet', day: '', text: 'Today too' })),
    ).toEqual(back('status=added'))
    const days = await raw<{ day: string }[]>`select day::text as day from journal_entries order by created_at`
    expect(days.map((d) => d.day)).toEqual(['2026-11-30', dayIn(new Date(), 'UTC'), dayIn(new Date(), 'UTC')])
  })

  it('refuses an empty entry, a bad day, a book it can’t open, and one past the cap', async () => {
    const { user, cookie } = await signedIn()
    expect(await sentTo(form(cookie, { intent: 'add-entry', book: 'the-prophet', text: ' ' }))).toEqual(
      back('error=invalid'),
    )
    expect(
      await sentTo(form(cookie, { intent: 'add-entry', book: 'the-prophet', day: '2099-01-01', text: 'Hi' })),
    ).toEqual(back('error=invalid'))
    expect(await sentTo(form(cookie, { intent: 'add-entry', book: 'gone-from-the-library', text: 'Hi' }))).toEqual(
      back('error=missing', 'gone-from-the-library'),
    )
    await raw`
      insert into journal_entries (user_id, book_slug, day, body)
      select ${user.id}, 'the-prophet', '2026-12-01', 'entry ' || g from generate_series(1, ${MAX_ENTRIES_PER_BOOK}) g`
    expect(await sentTo(form(cookie, { intent: 'add-entry', book: 'the-prophet', text: 'One more' }))).toEqual(
      back('error=quota'),
    )
  })

  it('edits an entry’s day and text, and deletes it', async () => {
    const { user, cookie } = await signedIn()
    const { id } = await entry(user.id)
    expect(
      await sentTo(
        form(cookie, { intent: 'edit-entry', book: 'the-prophet', id, day: '2026-11-15', text: 'Edited\r\nentry' }),
      ),
    ).toEqual(back('status=saved'))
    expect(await raw`select day::text as day, body from journal_entries`).toEqual([
      { day: '2026-11-15', body: 'Edited\nentry' },
    ])
    expect(await sentTo(form(cookie, { intent: 'delete-entry', book: 'the-prophet', id }))).toEqual(
      back('status=deleted'),
    )
    expect(await raw`select 1 from journal_entries`).toHaveLength(0)
  })

  it('answers missing for another reader’s entry, or one already gone, and invalid for a bad edit', async () => {
    const owner = await signedIn()
    const { cookie } = await signedIn()
    const { id } = await entry(owner.user.id)
    expect(
      await sentTo(form(cookie, { intent: 'edit-entry', book: 'the-prophet', id, day: '2026-11-15', text: 'X' })),
    ).toEqual(back('error=missing'))
    expect(await sentTo(form(cookie, { intent: 'delete-entry', book: 'the-prophet', id }))).toEqual(
      back('error=missing'),
    )
    expect(
      await sentTo(form(owner.cookie, { intent: 'edit-entry', book: 'the-prophet', id, day: 'soon', text: 'X' })),
    ).toEqual(back('error=invalid'))
    expect(
      await sentTo(form(owner.cookie, { intent: 'edit-entry', book: 'the-prophet', id: 'nope', text: 'X' })),
    ).toEqual(back('error=missing'))
    expect(await raw`select body from journal_entries`).toEqual([{ body: 'An entry' }])
  })

  it('answers an unknown intent or book on the main page, signed out at sign-in, and a failing database as unavailable on the book’s page', async () => {
    const { cookie } = await signedIn()
    expect(await sentTo(form(cookie, { intent: 'other', book: 'the-prophet' }))).toEqual(back('error=invalid'))
    expect(await sentTo(form(cookie, { intent: 'add-entry', book: 'Not A Slug', text: 'Hi' }))).toEqual([
      303,
      '/account/journal?error=invalid',
    ])
    const [status, location] = await sentTo(form(null, { intent: 'add-entry', book: 'the-prophet', text: 'Hi' }))
    expect([status, location]).toEqual([303, expect.stringMatching(/^\/login\?next=/)])
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.mocked(getDb).mockReturnValueOnce(getDb()).mockReturnValueOnce(brokenPool)
      expect(await sentTo(form(cookie, { intent: 'add-entry', book: 'the-prophet', text: 'Hi' }))).toEqual(
        back('error=unavailable'),
      )
    } finally {
      errors.mockRestore()
    }
  })
})

describe('the journal summary on a book’s page', () => {
  const summary = (cookie: string | null, slug: string) =>
    journalSummaryState(new Request(`${origin}/library/x/${slug}`, { headers: cookie ? { cookie } : {} }), slug)

  it('is hidden signed out', async () => {
    expect(await summary(null, 'the-prophet')).toEqual({ state: 'hidden' })
  })

  it('has nothing yet for a book with no journal', async () => {
    const { cookie } = await signedIn()
    expect(await summary(cookie, 'the-prophet')).toEqual({ state: 'ready', note: null, entries: [], total: 0 })
  })

  it('gives the note’s first 600 characters and the three newest of all the entries', async () => {
    const { user, cookie } = await signedIn()
    await saveBookNote(db(), user.id, PROPHET, `${'😀'.repeat(600)}and more`)
    for (const day of ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04']) await entry(user.id, PROPHET, day, day)
    const state = await summary(cookie, 'the-prophet')
    expect(state).toEqual({
      state: 'ready',
      note: `${'😀'.repeat(600)}…`,
      entries: [
        expect.objectContaining({ day: '2026-11-04' }),
        expect.objectContaining({ day: '2026-11-03' }),
        expect.objectContaining({ day: '2026-11-02' }),
      ],
      total: 4,
    })
  })

  it('gives a private book’s journal only to its reader', async () => {
    const { user, cookie } = await signedIn()
    const other = await signedIn()
    const mine = privateRef(await readyEbook(raw, user.id))
    await saveBookNote(db(), user.id, mine, 'Mine')
    await entry(user.id, mine)
    const slug = privateBookSlug(mine.userBookId)
    expect(await summary(cookie, slug)).toMatchObject({ note: 'Mine', total: 1 })
    expect(await summary(other.cookie, slug)).toEqual({ state: 'ready', note: null, entries: [], total: 0 })
  })
})
