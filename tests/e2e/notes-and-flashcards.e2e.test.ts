import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'

const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))
const HIGHLIGHT_PHRASE = 'Lighthouse keepers begin here'
const HIGHLIGHT_NOTE = 'Opening image of the keeper at the lantern'
const CARD_FRONT = 'Where do the lighthouse keepers begin?'
const JOURNAL_ENTRY = 'First chapter sets a calm coastal rhythm.'
const BOOK_NOTE = 'Compact lighthouse essays worth revisiting.'

/** Uploads `field-notes.epub` through `/account/books` and waits until the book page confirms the import. */
async function importFieldNotes(page: Page): Promise<void> {
  await page.goto('/account/books')
  await page.getByLabel('Choose book files').setInputFiles(FIELD_NOTES_EPUB)
  const saveButton = page.getByRole('button', { name: 'Save to my shelf' })
  await expect(saveButton).toBeEnabled()
  await saveButton.click()
  await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()
}

/** Selects `phrase` inside the reader prose and triggers `selectionchange` to open the highlight toolbar. */
async function selectReaderPhrase(page: Page, phrase: string): Promise<void> {
  await page.evaluate((targetPhrase) => {
    const paragraphs = [...document.querySelectorAll('article p')]
    for (const paragraph of paragraphs) {
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
      let node = walker.nextNode()
      while (node) {
        const text = node.textContent ?? ''
        const index = text.indexOf(targetPhrase)
        if (index >= 0) {
          const range = document.createRange()
          range.setStart(node, index)
          range.setEnd(node, index + targetPhrase.length)
          const selection = window.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
          document.dispatchEvent(new Event('selectionchange'))
          return
        }
        node = walker.nextNode()
      }
    }
    throw new Error(`Could not find "${targetPhrase}" on the current reader page`)
  }, phrase)
}

test.describe('highlights, notes, flashcards and exports', () => {
  test('creates a highlight and flashcard, reviews it as Good, and persists FSRS state across reload', async ({
    page,
    seedUser,
    db,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    await importFieldNotes(page)
    await page.getByRole('link', { name: 'Start reading' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()

    /** Create a highlight with a note on the opening passage. */
    await selectReaderPhrase(page, HIGHLIGHT_PHRASE)
    await page.getByRole('button', { name: 'Note', exact: true }).click()
    await page.getByRole('textbox', { name: 'Note', exact: true }).fill(HIGHLIGHT_NOTE)
    await page.getByRole('button', { name: 'Save', exact: true }).click()

    await expect
      .poll(async () => {
        const rows = await db<{ exact: string; note: string | null }[]>`
          select exact, note from highlights where user_id = ${user.id}`
        return rows
      })
      .toEqual([expect.objectContaining({ exact: HIGHLIGHT_PHRASE, note: HIGHLIGHT_NOTE })])

    /** Make a flashcard directly from the highlight in the reader's Highlights tab. */
    await page.getByRole('tab', { name: 'Highlights' }).click()
    const highlightsPanel = page.getByRole('tabpanel', { name: 'Highlights' })
    await expect(highlightsPanel.getByText(HIGHLIGHT_PHRASE)).toBeVisible()
    await highlightsPanel.getByRole('button', { name: 'Make card' }).click()

    const frontField = highlightsPanel.getByLabel('Front')
    const backField = highlightsPanel.getByLabel('Back')
    await expect(frontField).toBeVisible()
    await expect(backField).toHaveValue(`${HIGHLIGHT_PHRASE}\n${HIGHLIGHT_NOTE}`)
    await frontField.fill(CARD_FRONT)
    await highlightsPanel.getByRole('button', { name: 'Save card' }).click()
    await expect(highlightsPanel.getByRole('button', { name: 'Card saved' })).toBeVisible()

    /** Complete a review session on /account/flashcards and rate the card Good. */
    await page.goto('/account/flashcards')
    await expect(page.getByRole('link', { name: 'Field Notes', exact: true })).toBeVisible()
    await page.getByRole('link', { name: /^Review 1/ }).click()

    await expect(page).toHaveURL(/\/account\/flashcards\?book=u-/)
    const reviewSection = page.getByRole('region', { name: 'Review' })
    await reviewSection.getByRole('button', { name: 'Start review (1)' }).click()
    await expect(reviewSection.getByText(CARD_FRONT, { exact: true })).toBeVisible()
    await reviewSection.getByRole('button', { name: 'Show answer' }).click()
    await expect(reviewSection.getByText(HIGHLIGHT_PHRASE)).toBeVisible()

    const beforeReviewMs = Date.now()
    await reviewSection.getByRole('button', { name: 'Good', exact: true }).click()
    await expect(reviewSection.getByText(/Done for now\. Next card due on /)).toBeVisible()

    /** Reload and assert the card is no longer immediately due and FSRS state persisted in Postgres. */
    await page.reload()
    await expect(reviewSection.getByText(/Nothing due\. Next card due on /)).toBeVisible()
    await expect(reviewSection.getByRole('button', { name: /^Start review/ })).toHaveCount(0)

    const cardRows = await db<{ front: string; due_at: Date; reviewed_at: Date | null; fsrs: unknown }[]>`
      select front, due_at, reviewed_at, fsrs from flashcards where user_id = ${user.id}`
    expect(cardRows).toHaveLength(1)
    const savedCard = cardRows[0]
    expect(savedCard?.front).toBe(CARD_FRONT)
    expect(savedCard?.reviewed_at).not.toBeNull()
    expect(savedCard?.fsrs).not.toBeNull()
    expect((savedCard?.due_at.getTime() ?? 0) > beforeReviewMs).toBe(true)

    const reviewRows = await db<{ grade: number }[]>`
      select grade from flashcard_reviews where user_id = ${user.id}`
    expect(reviewRows).toEqual([{ grade: 3 }])
  })

  test('persists book journal entries and book note across reload and exports highlights as Markdown and CSV', async ({
    page,
    seedUser,
    db,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    await importFieldNotes(page)

    /** Add a journal entry from the book page and a book note on /account/journal, then verify reload persistence. */
    const bookJournalSection = page.getByRole('region', { name: 'Your journal' })
    await bookJournalSection.getByLabel('New entry').fill(JOURNAL_ENTRY)
    await bookJournalSection.getByRole('button', { name: 'Add entry' }).click()

    const entriesSection = page.getByRole('region', { name: 'Entries' })
    await expect(page).toHaveURL(/\/account\/journal\?book=u-.*status=added/)
    await expect(page.getByText('Entry added.')).toBeVisible()
    await expect(entriesSection.getByRole('paragraph').filter({ hasText: JOURNAL_ENTRY })).toBeVisible()

    await page.getByLabel('Your notes on the book as a whole').fill(BOOK_NOTE)
    await page.getByRole('button', { name: 'Save note' }).click()
    await expect(page.getByText('Book note saved.')).toBeVisible()

    await page.reload()
    await expect(page.getByLabel('Your notes on the book as a whole')).toHaveValue(BOOK_NOTE)
    await expect(entriesSection.getByRole('paragraph').filter({ hasText: JOURNAL_ENTRY })).toBeVisible()

    await page.goto('/account/journal')
    await expect(page.getByRole('link', { name: 'Field Notes' })).toBeVisible()
    await page.getByRole('link', { name: 'Field Notes' }).click()
    await expect(page.getByLabel('Your notes on the book as a whole')).toHaveValue(BOOK_NOTE)
    await expect(entriesSection.getByRole('paragraph').filter({ hasText: JOURNAL_ENTRY })).toBeVisible()

    /** Open the book in the reader, save a highlight, then export highlights as Markdown and CSV. */
    await page.getByRole('link', { name: 'Back to the book' }).click()
    await page.getByRole('link', { name: 'Start reading' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()

    await selectReaderPhrase(page, HIGHLIGHT_PHRASE)
    await page.getByRole('button', { name: 'Note', exact: true }).click()
    await page.getByRole('textbox', { name: 'Note', exact: true }).fill(HIGHLIGHT_NOTE)
    await page.getByRole('button', { name: 'Save', exact: true }).click()

    await expect
      .poll(async () => {
        const rows = await db<{ exact: string }[]>`
          select exact from highlights where user_id = ${user.id}`
        return rows
      })
      .toEqual([{ exact: HIGHLIGHT_PHRASE }])

    await page.goto('/account/highlights')
    await expect(page.getByRole('link', { name: 'Field Notes' })).toBeVisible()

    const exportForm = page.getByRole('form', { name: 'Export all highlights' })
    await exportForm.getByLabel('Format').selectOption('markdown')
    const [markdownDownload] = await Promise.all([
      page.waitForEvent('download'),
      exportForm.getByRole('button', { name: 'Export', exact: true }).click(),
    ])
    expect(markdownDownload.suggestedFilename()).toMatch(/\.md$/)
    const markdownPath = await markdownDownload.path()
    expect(markdownPath).not.toBeNull()
    const markdownContent = readFileSync(markdownPath as string, 'utf8')
    expect(markdownContent).toContain(HIGHLIGHT_PHRASE)
    expect(markdownContent).toContain(HIGHLIGHT_NOTE)

    await exportForm.getByLabel('Format').selectOption('csv')
    const [csvDownload] = await Promise.all([
      page.waitForEvent('download'),
      exportForm.getByRole('button', { name: 'Export', exact: true }).click(),
    ])
    expect(csvDownload.suggestedFilename()).toMatch(/\.csv$/)
    const csvPath = await csvDownload.path()
    expect(csvPath).not.toBeNull()
    const csvContent = readFileSync(csvPath as string, 'utf8')
    expect(csvContent).toContain(HIGHLIGHT_PHRASE)
    expect(csvContent).toContain(HIGHLIGHT_NOTE)
  })
})
