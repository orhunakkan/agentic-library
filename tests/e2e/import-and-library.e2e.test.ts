import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'

const PDF_HANDBOOK = fileURLToPath(new URL('../fixtures/imports/pdf-handbook.pdf', import.meta.url))
const GARDEN_DIARY_MD = fileURLToPath(new URL('../fixtures/imports/garden-diary.md', import.meta.url))
const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))

/** Uploads a single book file through `/account/books`, filling an author if absent, and confirms the import. */
async function importBook(page: Page, filePath: string, author?: string): Promise<void> {
  await page.goto('/account/books')
  await page.getByLabel('Choose book files').setInputFiles(filePath)
  const saveButton = page.getByRole('button', { name: 'Save to my shelf' })
  await expect(saveButton).toBeEnabled()
  if (author !== undefined) {
    const authorInput = page.getByRole('textbox', { name: 'Author', exact: true })
    if ((await authorInput.inputValue()).trim() === '') await authorInput.fill(author)
  }
  await saveButton.click()
  await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()
}

test.describe('importing, articles, feeds, shelves, search and removal', () => {
  test('imports PDF and Markdown books, lists them in /library, and renders their text in the reader', async ({
    page,
    seedUser,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    await importBook(page, PDF_HANDBOOK, 'Ada Tester')
    await importBook(page, GARDEN_DIARY_MD)

    await page.goto('/library')
    const pdfLink = page.getByRole('link', { name: /The Lantern Handbook/ }).first()
    const markdownLink = page.getByRole('link', { name: /Garden Diary/ }).first()
    await expect(pdfLink).toBeVisible()
    await expect(markdownLink).toBeVisible()

    /** Open the imported PDF book in the reader and verify its rendered chapter heading and prose. */
    await pdfLink.click()
    await page.getByRole('link', { name: 'Start reading' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Keeping the Light' })).toBeVisible()
    await expect(page.getByText(/A keeper learns patience before anything/)).toBeVisible()

    /** Open the imported Markdown book in the reader and verify its rendered chapter heading and prose. */
    await page.goto('/library')
    await page
      .getByRole('link', { name: /Garden Diary/ })
      .first()
      .click()
    await page.getByRole('link', { name: 'Start reading' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Spring Planting' })).toBeVisible()
    await expect(page.getByText(/bridge harbour letter river journey/).first()).toBeVisible()
  })

  test('saves an article and follows an RSS feed via the local stub server, opening both in the reader', async ({
    page,
    seedUser,
    stubUrl,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    /** Save a stub HTML article on /account/articles and open it in the reader. */
    await page.goto('/account/articles')
    await page.getByLabel('Article address').fill(`${stubUrl}/articles/blog.html`)
    await page.getByRole('button', { name: 'Save', exact: true }).click()

    const readSavedArticle = page.getByRole('link', { name: 'Read it' })
    await expect(readSavedArticle).toBeVisible()
    await expect(page.getByRole('link', { name: 'Notes on Slow Reading', exact: true })).toBeVisible()
    await readSavedArticle.click()
    await expect(page.getByRole('heading', { level: 1, name: 'Notes on Slow Reading' })).toBeVisible()
    await expect(page.getByText(/I have been trying to read more slowly this year/)).toBeVisible()

    /** Follow the stub RSS 2.0 feed on /account/feed, verify the feed and entry render, save and open the entry. */
    await page.goto('/account/feed')
    await page.getByRole('textbox', { name: 'Follow a feed' }).fill(`${stubUrl}/feeds/rss2.xml`)
    await page.getByRole('button', { name: 'Follow', exact: true }).click()

    await expect(page.getByText('Following Notes & Letters.')).toBeVisible()
    const followingSection = page.getByRole('region', { name: 'Following' })
    await expect(followingSection.getByRole('link', { name: 'Notes & Letters' })).toBeVisible()

    const newPostsSection = page.getByRole('region', { name: 'New posts' })
    const feedEntry = newPostsSection.getByRole('listitem').filter({ hasText: 'Tea & toast' })
    await expect(feedEntry).toBeVisible()
    await expect(feedEntry.getByText(/On the making of tea & toast/)).toBeVisible()

    await feedEntry.getByRole('button', { name: 'Save Tea & toast' }).click()
    const readFeedEntry = feedEntry.getByRole('link', { name: 'Read it' })
    await expect(readFeedEntry).toBeVisible()
    await readFeedEntry.click()

    await expect(page.getByRole('heading', { level: 1, name: 'The Quiet Return of the Night Train' })).toBeVisible()
    await page.getByRole('link', { name: 'Start reading' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'The Quiet Return of the Night Train' })).toBeVisible()
    await expect(page.getByText(/At ten past nine in the evening/)).toBeVisible()
  })

  test('creates a custom shelf, searches imported book text via Command+K, and removes then restores a book', async ({
    page,
    seedUser,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    await importBook(page, FIELD_NOTES_EPUB)

    /** Create a custom shelf from the book page (which assigns the book to it) and filter /library by that shelf. */
    const shelfName = 'Coastal Reading'
    await page.getByRole('button', { name: 'Add to shelf' }).click()
    const shelfDialog = page.getByRole('dialog', { name: 'Add to shelf' })
    await shelfDialog.getByLabel('New shelf').fill(shelfName)
    await shelfDialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(shelfDialog.getByRole('checkbox', { name: shelfName })).toBeChecked()
    await expect(page.getByRole('button', { name: new RegExp(`On “\\s*${shelfName}\\s*”`) })).toBeVisible()

    await page.goto('/library')
    const shelfChip = page.getByRole('button', { name: shelfName, exact: true })
    await expect(shelfChip).toBeVisible()
    await shelfChip.click()
    await expect(shelfChip).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('link', { name: /Field Notes/ }).first()).toBeVisible()

    /** Open library search (Ctrl+K / Cmd+K), search a unique phrase from Field Notes, and open the hit. */
    await page.keyboard.press('Control+k')
    const searchInput = page.getByRole('combobox', { name: 'Search your books, series and chapters' })
    await expect(searchInput).toBeVisible()
    await searchInput.fill('Lighthouse keepers begin here')

    const textHitsGroup = page.getByRole('group', { name: 'In the text of your books' })
    const hitOption = textHitsGroup.getByRole('option', { name: /Field Notes/ }).first()
    await expect(hitOption).toBeVisible()
    await hitOption.click()

    await expect(page).toHaveURL(/\/read\/u-/)
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    await expect(page.getByText(/Lighthouse keepers begin here/)).toBeVisible()

    /** Remove a catalogue book from /library, verify it moves to Removed from your library, then restore it. */
    await page.goto('/library')
    const catalogBookLink = page.getByRole('link', { name: /Pride and Prejudice/ }).first()
    await expect(catalogBookLink).toBeVisible()
    await catalogBookLink.click()

    await page.getByRole('button', { name: 'Remove from library' }).click()
    await expect(page.getByRole('button', { name: 'Restore to library' })).toBeVisible()

    await page.goto('/library')
    const removedSection = page.getByRole('region', { name: 'Removed from your library' })
    await expect(removedSection).toBeVisible()
    await expect(removedSection.getByRole('link', { name: 'Pride and Prejudice' })).toBeVisible()
    await expect(page.getByRole('link', { name: /Pride and Prejudice/ })).toHaveCount(1)

    await removedSection.getByRole('button', { name: 'Restore Pride and Prejudice' }).click()
    await expect(removedSection).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Pride and Prejudice/ }).first()).toBeVisible()
  })
})
