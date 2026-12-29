import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Locator, Page } from '@playwright/test'
import { anthropicKey, STUB_KEYS } from '../stubs/anthropic-stub.ts'
import { openAiKey, STUB_OPENAI_KEYS } from '../stubs/openai-stub.ts'
import { expect, test, waitForHydrated } from './support/fixtures.ts'

const FIELD_NOTES_EPUB = fileURLToPath(new URL('../fixtures/imports/field-notes.epub', import.meta.url))
const CORRUPT_EPUB = fileURLToPath(new URL('../fixtures/imports/corrupt.epub', import.meta.url))
const OVERSIZED_TXT_BYTES = 101 * 1024 * 1024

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

/** Saves or replaces the Anthropic API key on `/account/api-keys`. */
async function saveAnthropicKey(page: Page, key: string, replace = false): Promise<void> {
  await page.goto('/account/api-keys')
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
  await waitForHydrated(page)
  const askButton = page.getByRole('button', { name: 'Ask', exact: true })
  await expect(askButton).toBeVisible()
  if ((await askButton.getAttribute('aria-expanded')) !== 'true') await askButton.click()
  const askPanel = page.getByRole('complementary', { name: 'Ask this book' })
  await expect(askPanel).toBeVisible()
  return askPanel
}

test.describe('import failures and AI provider outages', () => {
  test('rejects corrupt, oversized, and unsupported book uploads, then recovers on a valid EPUB', async ({
    page,
    seedUser,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    const scratchDir = mkdtempSync(join(tmpdir(), 'folio-e2e-oversized-'))
    const oversizedPath = join(scratchDir, 'too-big.txt')
    writeFileSync(oversizedPath, '')
    truncateSync(oversizedPath, OVERSIZED_TXT_BYTES)

    try {
      await page.goto('/account/books')
      await waitForHydrated(page)

      const fileInput = page.getByLabel('Choose book files')

      /** 1. Corrupt truncated EPUB fails with a read error. */
      await fileInput.setInputFiles(CORRUPT_EPUB)
      await expect(page.getByText(/This file couldn’t be read:/)).toBeVisible()

      /** 2. Oversized 101 MB .txt file is refused upfront against MAX_SOURCE_BYTES (100 MB). */
      await fileInput.setInputFiles(oversizedPath)
      await expect(page.getByText('The file is larger than 100 MB.', { exact: true })).toBeVisible()

      /** 3. Unsupported executable file type is refused with the exact supported-formats message. */
      await fileInput.setInputFiles({
        name: 'bad.exe',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('MZ-not-a-book'),
      })
      await expect(
        page.getByText('Choose an EPUB, PDF, Markdown, text, HTML, Word, FictionBook or Kindle (MOBI, AZW3) file.', {
          exact: true,
        }),
      ).toBeVisible()

      /** Confirm no book was imported to /library from any of the rejected files. */
      await page.goto('/library')
      await expect(page.getByRole('link', { name: /Field Notes/ })).toHaveCount(0)

      /** Confirm importing a valid EPUB recovers cleanly and appears on /library. */
      await page.goto('/account/books')
      await waitForHydrated(page)
      await page.getByLabel('Choose book files').setInputFiles(FIELD_NOTES_EPUB)
      const saveButton = page.getByRole('button', { name: 'Save to my shelf' })
      await expect(saveButton).toBeEnabled()
      await saveButton.click()
      await expect(page.getByText('Book imported. It’s on your shelf.')).toBeVisible()

      await page.goto('/library')
      await expect(page.getByRole('link', { name: /Field Notes/ }).first()).toBeVisible()
    } finally {
      rmSync(scratchDir, { recursive: true, force: true })
    }
  })

  test('handles Anthropic 500/529 outages without leaking keys and does not persist incomplete mid-stream replies', async ({
    page,
    seedUser,
    askThreadsOf,
  }) => {
    const user = await seedUser()
    await user.signIn(page)

    const readerUrl = await importAndOpenFieldNotes(page)

    /** Enable account-backed Ask history upfront via the Ask panel's History view. */
    const initialPanel = await openAskPanel(page)
    await initialPanel.getByRole('button', { name: 'History' }).click()
    const keepSwitch = initialPanel.getByRole('switch', { name: 'Keep conversations in your account' })
    await expect(keepSwitch).toBeVisible()
    await keepSwitch.click()
    await expect(keepSwitch).toBeChecked()
    await initialPanel.getByRole('button', { name: 'Back to the conversation' }).click()

    /** 1. Anthropic HTTP 500 surfaces a generic failure alert and never leaks the API key. */
    const serverErrorKey = anthropicKey(STUB_KEYS.serverError)
    await saveAnthropicKey(page, serverErrorKey)

    await page.goto(readerUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    const panel500 = await openAskPanel(page)
    await panel500.getByRole('textbox', { name: 'Your question about this book' }).fill('Trigger HTTP 500')
    await panel500.getByRole('button', { name: 'Send question' }).click()

    await expect(panel500.getByRole('alert')).toContainText('Couldn’t get an answer. Try again.')
    const bodyText500 = await page.evaluate(() => document.body.textContent ?? '')
    expect(bodyText500).not.toContain(serverErrorKey)

    /** 2. Anthropic HTTP 529 (overloaded) surfaces the busy alert without leaking the key. */
    const overloadedKey = anthropicKey(STUB_KEYS.overloaded)
    await saveAnthropicKey(page, overloadedKey, true)

    await page.goto(readerUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    const panel529 = await openAskPanel(page)
    await panel529.getByRole('textbox', { name: 'Your question about this book' }).fill('Trigger HTTP 529')
    await panel529.getByRole('button', { name: 'Send question' }).click()

    await expect(panel529.getByRole('alert')).toContainText('Anthropic is busy. Try again in a moment.')
    const bodyText529 = await page.evaluate(() => document.body.textContent ?? '')
    expect(bodyText529).not.toContain(overloadedKey)

    /** 3. OpenAI mid-stream SSE server_error renders an alert and does NOT persist the partial reply. */
    const midStreamKey = openAiKey(STUB_OPENAI_KEYS.midStreamError)
    await page.goto('/account/api-keys')
    await page.getByLabel('OpenAI API key').fill(midStreamKey)
    const openAiSection = page.getByRole('region', { name: 'OpenAI' })
    await openAiSection.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(openAiSection.getByText('Key saved.', { exact: true })).toBeVisible()

    const gptModel = page.getByRole('radio', { name: /GPT-6\.2 Astra/ })
    await gptModel.check()
    await page.getByRole('button', { name: 'Save model', exact: true }).click()
    await expect(page.getByText('Model saved.', { exact: true })).toBeVisible()

    await page.goto(readerUrl)
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    const panelMidStream = await openAskPanel(page)
    await expect(panelMidStream.getByRole('link', { name: 'GPT-6.2 Astra' })).toBeVisible()

    const midStreamQuestion = 'Trigger OpenAI mid-stream error'
    await panelMidStream.getByRole('textbox', { name: 'Your question about this book' }).fill(midStreamQuestion)
    await panelMidStream.getByRole('button', { name: 'Send question' }).click()

    await expect(panelMidStream.getByRole('alert')).toBeVisible()
    const bodyTextMidStream = await page.evaluate(() => document.body.textContent ?? '')
    expect(bodyTextMidStream).not.toContain(midStreamKey)

    /** Reload the reader and verify neither the UI nor Postgres persisted the incomplete streamed turn. */
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'Getting Started' })).toBeVisible()
    const reloadedPanel = await openAskPanel(page)
    await expect(reloadedPanel.getByText(/GPT can see/)).toHaveCount(0)
    await expect(reloadedPanel.getByText(midStreamQuestion)).toHaveCount(0)
    expect(await askThreadsOf(user.id)).toEqual([])
  })
})
