import { fileURLToPath } from 'node:url'
import type { Locator, Page } from '@playwright/test'
import { anthropicKey, STUB_KEYS, STUB_RIGHT_ANSWER } from '../stubs/anthropic-stub.ts'
import { openAiKey } from '../stubs/openai-stub.ts'
import { expect, test } from './support/fixtures.ts'

const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))

/** Imports `field-notes.epub` through `/account/books` and opens it on Chapter 1 in the reader. */
async function importAndOpenFieldNotes(page: Page): Promise<string> {
  await page.goto('/account/books')
  await page.getByLabel('Choose book files').setInputFiles(FIELD_NOTES_EPUB)
  const saveButton = page.getByRole('button', { name: 'Save to my shelf' })
  await expect(saveButton).toBeEnabled()
  await saveButton.click()
  await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()

  await page.getByRole('link', { name: 'Start reading' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
  return page.url()
}

/** Opens `/account/api-keys` via `/account` and saves or replaces the Anthropic API key. */
async function saveAnthropicKey(page: Page, key: string, replace = false): Promise<void> {
  await page.goto('/account')
  await page.getByRole('link', { name: 'API keys' }).first().click()
  await expect(page).toHaveURL(/\/account\/api-keys/)

  const section = page.getByRole('region', { name: 'Anthropic' })
  if (replace) {
    await section.getByText('Replace').click()
    await page.getByLabel('New Anthropic API key').fill(key)
  } else {
    await page.getByLabel('Anthropic API key').fill(key)
  }
  await section.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(section.getByText('Key saved.', { exact: true })).toBeVisible()
}

/** Ensures the reader's Ask panel is open and returns its complementary landmark locator. */
async function openAskPanel(page: Page): Promise<Locator> {
  const askButton = page.getByRole('button', { name: 'Ask', exact: true })
  await expect(askButton).toBeVisible()
  if ((await askButton.getAttribute('aria-expanded')) !== 'true') await askButton.click()
  const askPanel = page.getByRole('complementary', { name: 'Ask this book' })
  await expect(askPanel).toBeVisible()
  return askPanel
}

test.describe('AI Ask, citations, error states and quizzes', () => {
  test('streams Ask with Anthropic and OpenAI stub keys, navigates citations, and persists history @smoke', async ({
    page,
    seedUser,
    db,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    const firstPageUrl = await importAndOpenFieldNotes(page)
    await saveAnthropicKey(page, anthropicKey())

    /** Ask a whole-book question with Anthropic so the stub cites the final chapter, then follow the citation. */
    await page.goto(firstPageUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()

    const askPanel = await openAskPanel(page)
    const wholeBookSwitch = askPanel.getByRole('switch', { name: 'Use the whole book' })
    await expect(wholeBookSwitch).not.toBeChecked()
    await wholeBookSwitch.click()
    await expect(wholeBookSwitch).toBeChecked()

    const firstQuestion = 'What happens at the end of Field Notes?'
    await askPanel.getByRole('textbox', { name: 'Your question about this book' }).fill(firstQuestion)
    await askPanel.getByRole('button', { name: 'Send question' }).click()

    await expect(askPanel.getByText(/I can see 4 pages of the book/)).toBeVisible()
    await expect(askPanel.getByText('Your page says so')).toBeVisible()

    const citationLink = askPanel.getByRole('link', { name: /^Source:/ }).first()
    await expect(citationLink).toBeVisible()
    await citationLink.click()

    await expect(page).toHaveURL(/\/final-words(?:[?#]|$)/)
    await expect(page.getByRole('heading', { level: 1, name: 'Final Words' })).toBeVisible()
    const citedPageUrl = page.url()

    /** Switch to an OpenAI stub key and GPT model on /account/api-keys. */
    await page.goto('/account')
    await page.getByRole('link', { name: 'API keys' }).first().click()
    await expect(page).toHaveURL(/\/account\/api-keys/)

    await page.getByLabel('OpenAI API key').fill(openAiKey())
    const openAiSection = page.getByRole('region', { name: 'OpenAI' })
    await openAiSection.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(openAiSection.getByText('Key saved.', { exact: true })).toBeVisible()

    const gptModel = page.getByRole('radio', { name: /GPT-6\.2 Astra/ })
    await gptModel.check()
    await expect(gptModel).toBeChecked()
    await page.getByRole('button', { name: 'Save model', exact: true }).click()
    await expect(page.getByText('Model saved.', { exact: true })).toBeVisible()

    /** Return to the cited page, opt into account history, ask a GPT follow-up, and verify persistence across reload. */
    await page.goto(citedPageUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Final Words' })).toBeVisible()

    const reopenedPanel = await openAskPanel(page)
    await expect(reopenedPanel.getByRole('link', { name: 'GPT-6.2 Astra' })).toBeVisible()
    await expect(reopenedPanel.getByText(firstQuestion)).toBeVisible()

    const keepSwitch = reopenedPanel.getByRole('switch', { name: 'Keep conversations in your account' })
    await expect(keepSwitch).toBeVisible()
    await keepSwitch.click()
    await expect(reopenedPanel.getByText('Your conversations are now kept in your account.')).toBeVisible()

    const followUpQuestion = 'What did the opening chapter say?'
    await reopenedPanel.getByRole('textbox', { name: 'Your question about this book' }).fill(followUpQuestion)
    await reopenedPanel.getByRole('button', { name: 'Send question' }).click()

    await expect(reopenedPanel.getByText(/GPT can see 4 pages of the book/)).toBeVisible()
    await expect(reopenedPanel.getByText(/Your page says so, on chapter 1/)).toBeVisible()

    /** Wait for the debounced account thread save to land in Postgres before reloading. */
    await expect
      .poll(async () => {
        const rows = await db<{ title: string }[]>`
          select title from ask_threads where user_id = ${user.id}`
        return rows.length
      })
      .toBe(1)

    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Final Words' })).toBeVisible()

    const reloadedPanel = await openAskPanel(page)
    await expect(reloadedPanel.getByText(firstQuestion)).toBeVisible()
    await expect(reloadedPanel.getByText(followUpQuestion)).toBeVisible()
    await expect(reloadedPanel.getByText(/GPT can see 4 pages of the book/)).toBeVisible()
  })

  test('surfaces provider rate-limit and rejected-key errors clearly without crashing or leaking keys', async ({
    page,
    seedUser,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    const readerUrl = await importAndOpenFieldNotes(page)

    /** Save a rate-limited stub key and verify Ask surfaces a retryable busy notice without leaking the key. */
    const rateLimitedKey = anthropicKey(STUB_KEYS.rateLimited)
    await saveAnthropicKey(page, rateLimitedKey)

    await page.goto(readerUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()

    const askPanel = await openAskPanel(page)
    await askPanel.getByRole('textbox', { name: 'Your question about this book' }).fill('Trigger rate limit')
    await askPanel.getByRole('button', { name: 'Send question' }).click()

    const rateLimitAlert = askPanel.getByRole('alert')
    await expect(rateLimitAlert).toContainText('Anthropic is busy. Try again in a moment.')
    await expect(rateLimitAlert.getByRole('button', { name: 'Retry' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    expect(await page.content()).not.toContain(rateLimitedKey)

    /** Replace with a rejected stub key and verify invalid-key error feedback and API keys link without key leak. */
    const rejectedKey = anthropicKey(STUB_KEYS.rejected)
    await saveAnthropicKey(page, rejectedKey, true)

    await page.goto(readerUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()

    const rejectedPanel = await openAskPanel(page)
    await rejectedPanel.getByRole('textbox', { name: 'Your question about this book' }).fill('Trigger rejected key')
    await rejectedPanel.getByRole('button', { name: 'Send question' }).click()

    const rejectedAlert = rejectedPanel.getByRole('alert')
    await expect(rejectedAlert).toContainText('Anthropic rejected your API key. Update it on the API keys page.')
    await expect(rejectedAlert.getByRole('link', { name: 'API keys' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    expect(await page.content()).not.toContain(rejectedKey)
  })

  test('generates a mixed quiz, grades answers, writes a study guide, and persists both across reload', async ({
    page,
    seedUser,
    db,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    const readerUrl = await importAndOpenFieldNotes(page)
    await saveAnthropicKey(page, anthropicKey())

    await page.goto(readerUrl)
    await page
      .getByRole('navigation', { name: 'Page navigation' })
      .getByRole('link', { name: 'Second Thoughts' })
      .click()
    await expect(page.getByRole('heading', { level: 1, name: 'Second Thoughts' })).toBeVisible()

    const askPanel = await openAskPanel(page)
    await askPanel.getByRole('button', { name: /Quiz me/ }).click()

    /** Complete all 5 mixed quiz questions (4 right, 1 wrong) to exercise every grading path and unlock study guides. */
    const q1 = askPanel.getByRole('group', { name: /1\. What does stub question 1 ask\?/ })
    await expect(q1).toBeVisible()
    await q1.getByRole('button', { name: new RegExp(STUB_RIGHT_ANSWER) }).click()
    await expect(q1.getByText('Right answer', { exact: true })).toBeVisible()

    const q2 = askPanel.getByRole('group', { name: /2\. Stub blank 2/ })
    await q2.getByRole('textbox', { name: 'Your answer' }).fill('filled')
    await q2.getByRole('button', { name: 'Check', exact: true }).click()
    await expect(q2.getByText('Right.', { exact: true })).toBeVisible()

    const q3 = askPanel.getByRole('group', { name: /3\. What does stub question 3 ask\?/ })
    await q3.getByRole('button', { name: /A wrong answer 3a/ }).click()
    await expect(q3.getByText('Your answer', { exact: true })).toBeVisible()
    await expect(q3.getByText('Right answer', { exact: true })).toBeVisible()

    const q4 = askPanel.getByRole('group', { name: /4\. Stub blank 4/ })
    await q4.getByRole('textbox', { name: 'Your answer' }).fill('full')
    await q4.getByRole('button', { name: 'Check', exact: true }).click()
    await expect(q4.getByText('Right.', { exact: true })).toBeVisible()

    const q5 = askPanel.getByRole('group', { name: /5\. Stub short 5\?/ })
    await q5.getByRole('textbox', { name: 'Your answer' }).fill('It works because the lighthouse keeps watch.')
    await q5.getByRole('button', { name: 'Check', exact: true }).click()
    await expect(q5.getByText(/Stub feedback on “It works because the lighthouse keeps watch\.”/)).toBeVisible()

    /** Verify the graded score saves to Postgres, then generate a study guide for the missed question. */
    await expect(askPanel.getByText('You got 4 of 5 right.')).toBeVisible()
    await expect(askPanel.getByText('Saved to your quiz results.')).toBeVisible()

    const guideButton = askPanel.getByRole('button', { name: 'Write a study guide' })
    await expect(guideButton).toBeVisible()
    await guideButton.click()
    await expect(askPanel.getByText(/Request: guide\./)).toBeVisible()

    await expect
      .poll(async () => {
        const results = await db<{ correct: number; total: number }[]>`
          select correct, total from quiz_results where user_id = ${user.id}`
        const guides = await db<{ id: string }[]>`
          select id from study_guides where user_id = ${user.id}`
        return { results: results.length, guides: guides.length }
      })
      .toEqual({ results: 1, guides: 1 })

    /** Reload, confirm the graded quiz and guide persist, and confirm saved results load from Postgres on a fresh thread. */
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Second Thoughts' })).toBeVisible()

    const reloadedPanel = await openAskPanel(page)
    await expect(reloadedPanel.getByText('You got 4 of 5 right.')).toBeVisible()
    await expect(reloadedPanel.getByText(/Request: guide\./)).toBeVisible()

    await reloadedPanel.getByRole('button', { name: 'Clear', exact: true }).click()
    const savedResultsRegion = reloadedPanel.getByRole('region', { name: 'Your quizzes in this book' })
    await expect(savedResultsRegion).toBeVisible()
    await expect(savedResultsRegion.getByText('4 of 5 right')).toBeVisible()

    const studyGuideSummary = savedResultsRegion.getByText(/^Study guide, /)
    await expect(studyGuideSummary).toBeVisible()
    await studyGuideSummary.click()
    await expect(savedResultsRegion.getByText(/Request: guide\./)).toBeVisible()
  })
})
