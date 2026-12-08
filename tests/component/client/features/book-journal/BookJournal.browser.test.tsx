import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { BookJournal } from '~/client/features/book-journal/BookJournal'
import type { JournalEntryView } from '~/shared/book-journal/contract'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mountAt } from '../../../../support/client/router'

const VIEWER = { username: 'ada' }

function entry(id: string, day: string, text: string, question: string | null = null): JournalEntryView {
  return {
    id,
    book: 'the-prophet',
    day,
    text,
    source: question ? 'ask' : 'mine',
    question,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  }
}

const section = page.getByTestId('book-journal')

describe('BookJournal', () => {
  it('shows the book note, the newest entries with their days, and a link to the whole journal', async () => {
    await mountAt(
      '/library/poetry/the-prophet',
      <BookJournal
        slug="the-prophet"
        journal={{
          state: 'ready',
          note: 'A slow book.\nBest a few pages a day.',
          entries: [
            entry('e3', '2026-12-03', 'Day three'),
            entry('e2', '2026-12-02', 'An answer', 'Who speaks?'),
            entry('e1', '2026-12-01', 'Day one'),
          ],
          total: 7,
        }}
      />,
      { viewer: VIEWER },
    )
    await expect.element(section.getByRole('heading', { level: 2, name: 'Your journal' })).toBeVisible()
    expect(section.getByTestId('book-journal-note').element().textContent).toBe('A slow book.\nBest a few pages a day.')
    const items = section.getByTestId('book-journal-entry')
    expect(items.elements().map((e) => e.getAttribute('data-key'))).toEqual(['e3', 'e2', 'e1'])
    await expect.element(items.nth(0)).toHaveTextContent('Thursday, 3 December 2026Day three')
    await expect.element(items.nth(1)).toHaveTextContent('Wednesday, 2 December 2026From Ask: Who speaks?An answer')
    await expect
      .element(section.getByRole('link', { name: 'Open journal (7 entries)' }))
      .toHaveAttribute('href', '/account/journal?book=the-prophet')
    await expect.element(section.getByRole('link', { name: 'Add a note about this book' })).not.toBeInTheDocument()
    await expectNoAxeViolations()
  })

  it('offers a note and a first entry when there is none yet, posting the entry to the Journal page', async () => {
    await mountAt(
      '/library/poetry/the-prophet',
      <BookJournal slug="the-prophet" journal={{ state: 'ready', note: null, entries: [], total: 0 }} />,
      { viewer: VIEWER },
    )
    await expect
      .element(section.getByRole('link', { name: 'Add a note about this book' }))
      .toHaveAttribute('href', '/account/journal?book=the-prophet#book-note')
    await expect.element(section.getByTestId('book-journal-entry')).not.toBeInTheDocument()
    await expect.element(section.getByRole('link', { name: 'Open journal (0 entries)' })).toBeVisible()
    const form = section.getByTestId('book-journal-add').element().closest('form') as HTMLFormElement
    expect([form.getAttribute('method'), form.getAttribute('action')]).toEqual(['post', '/account/journal'])
    await expect.element(section.getByRole('textbox', { name: 'New entry' })).toBeVisible()
    expect(Object.fromEntries(new FormData(form))).toEqual({ intent: 'add-entry', book: 'the-prophet', text: '' })
    await expectNoAxeViolations()
  })

  it('names one entry in the singular', async () => {
    await mountAt(
      '/library/poetry/the-prophet',
      <BookJournal
        slug="the-prophet"
        journal={{ state: 'ready', note: null, entries: [entry('e1', '2026-12-01', 'Day one')], total: 1 }}
      />,
      { viewer: VIEWER },
    )
    await expect.element(section.getByRole('link', { name: 'Open journal (1 entry)' })).toBeVisible()
  })

  it('renders nothing when hidden', async () => {
    await mountAt('/library/poetry/the-prophet', <BookJournal slug="the-prophet" journal={{ state: 'hidden' }} />)
    expect(section.query()).toBeNull()
  })

  it('says so when the journal couldn’t be read', async () => {
    await mountAt(
      '/library/poetry/the-prophet',
      <BookJournal slug="the-prophet" journal={{ state: 'unavailable' }} />,
      {
        viewer: VIEWER,
      },
    )
    await expect.element(section).toHaveTextContent('Your journalYour journal couldn’t be loaded. Try again later.')
  })
})
