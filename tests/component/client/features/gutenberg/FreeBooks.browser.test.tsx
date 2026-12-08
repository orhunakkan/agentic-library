import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { FreeBooks } from '~/client/features/gutenberg/FreeBooks'
import type { GutenbergProblem } from '~/client/features/gutenberg/gutenberg-client'
import type { GutenbergSearchAnswer } from '~/shared/gutenberg/contract'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { mount } from '../../../../support/client/mount'

type Searched = { ok: true; value: GutenbergSearchAnswer } | { ok: false; problem: GutenbergProblem }

const client = vi.hoisted(() => ({
  searchGutenberg: vi.fn<(query: string, page: number) => Promise<Searched>>(),
  fetchGutenbergFile: vi.fn<(id: number) => Promise<File | GutenbergProblem>>(),
}))
vi.mock('~/client/features/gutenberg/gutenberg-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/client/features/gutenberg/gutenberg-client')>()),
  ...client,
}))

const AUSTEN = [
  { id: 1342, title: 'Pride and Prejudice', author: 'Jane Austen' },
  { id: 158, title: 'Emma', author: 'Jane Austen' },
]
const LATER = [{ id: 17797, title: 'Memoir of Jane Austen', author: null }]

/** A promise and the call that settles it, to look at the page while a request is still out. */
function pending<T>() {
  let settle: (value: T) => void = () => {}
  const promise = new Promise<T>((resolve) => {
    settle = resolve
  })
  return { promise, settle }
}

beforeEach(() => {
  client.searchGutenberg.mockReset()
  client.fetchGutenbergFile.mockReset()
})

function render(importBlocked?: string) {
  const onFile = vi.fn<(file: File, key: string) => void>()
  mount(<FreeBooks onFile={onFile} importBlocked={importBlocked} />)
  return onFile
}

const field = page.getByRole('searchbox', { name: 'Title or author' })
const searchButton = page.getByRole('button', { name: 'Search', exact: true })
const results = page.getByTestId('free-books-result')
const more = page.getByTestId('free-books-more')

async function search(query: string) {
  await userEvent.fill(field, query)
  await searchButton.click()
}

describe('FreeBooks', () => {
  it('says what it searches, and searches only when the form is sent, saying so while it waits', async () => {
    const answer = pending<Searched>()
    client.searchGutenberg.mockReturnValue(answer.promise)
    render()
    await expect
      .element(
        page.getByText(
          'Search Project Gutenberg’s free public-domain books and import one into your library. Like any book you import, it’s private to your account.',
        ),
      )
      .toBeVisible()
    await userEvent.fill(field, 'austen')
    expect(client.searchGutenberg).not.toHaveBeenCalled()
    await searchButton.click()
    expect(client.searchGutenberg).toHaveBeenCalledWith('austen', 1)
    await expect.element(page.getByRole('status')).toHaveTextContent('Searching…')
    answer.settle({ ok: true, value: { books: AUSTEN, next: false } })
    await expect.element(results.first()).toBeVisible()
    expect(results.elements().map((row) => [row.dataset.key, row.textContent])).toEqual([
      ['1342', 'Pride and PrejudiceJane AustenImport Pride and Prejudice'],
      ['158', 'EmmaJane AustenImport Emma'],
    ])
    await expect.element(more).not.toBeInTheDocument()
    await expectNoAxeViolations()
  })

  it('adds the next page under “More results” until there is none, and a new search starts again', async () => {
    client.searchGutenberg
      .mockResolvedValueOnce({ ok: true, value: { books: AUSTEN, next: true } })
      .mockResolvedValueOnce({ ok: true, value: { books: LATER, next: false } })
      .mockResolvedValueOnce({ ok: true, value: { books: [AUSTEN[1] as (typeof AUSTEN)[number]], next: false } })
    render()
    await search('austen')
    await more.click()
    await expect.element(results.nth(2)).toHaveTextContent('Memoir of Jane AustenImport Memoir of Jane Austen')
    expect(client.searchGutenberg).toHaveBeenLastCalledWith('austen', 2)
    expect(results.elements()).toHaveLength(3)
    await expect.element(more).not.toBeInTheDocument()
    await search('emma')
    await vi.waitFor(() => expect(results.elements()).toHaveLength(1))
    expect(client.searchGutenberg).toHaveBeenLastCalledWith('emma', 1)
  })

  it('pages on with the words searched, not the words typed since', async () => {
    client.searchGutenberg
      .mockResolvedValueOnce({ ok: true, value: { books: AUSTEN, next: true } })
      .mockResolvedValueOnce({ ok: true, value: { books: LATER, next: false } })
    render()
    await search('austen')
    await userEvent.fill(field, 'something else')
    await more.click()
    expect(client.searchGutenberg).toHaveBeenLastCalledWith('austen', 2)
  })

  it('says when nothing was found', async () => {
    client.searchGutenberg.mockResolvedValue({ ok: true, value: { books: [], next: false } })
    render()
    await search('xqzzyv')
    await expect.element(page.getByTestId('free-books-none')).toHaveTextContent('No books found.')
  })

  it('says what went wrong in words, and keeps the results already found', async () => {
    client.searchGutenberg
      .mockResolvedValueOnce({ ok: true, value: { books: AUSTEN, next: true } })
      .mockResolvedValueOnce({ ok: false, problem: { code: 'busy' } })
    render()
    await search('austen')
    await more.click()
    await expect
      .element(page.getByTestId('free-books-error'))
      .toHaveTextContent('Project Gutenberg is busy. Try again in a minute.')
    expect(results.elements()).toHaveLength(2)
  })

  it('checks the length of a search before asking', async () => {
    render()
    await search('a')
    await expect.element(page.getByTestId('free-books-error')).toHaveTextContent('Search for 2 to 200 characters.')
    expect(client.searchGutenberg).not.toHaveBeenCalled()
  })

  it('fetches the book chosen and hands its file over, once per Import', async () => {
    client.searchGutenberg.mockResolvedValue({ ok: true, value: { books: AUSTEN, next: false } })
    const download = pending<File | GutenbergProblem>()
    client.fetchGutenbergFile.mockReturnValue(download.promise)
    const onFile = render()
    await search('austen')
    const importEmma = results.nth(1).getByRole('button')
    await importEmma.click()
    expect(client.fetchGutenbergFile).toHaveBeenCalledWith(158)
    await expect.element(importEmma).toHaveAccessibleName('Fetching… Emma')
    await expect.element(page.getByRole('button', { name: 'Import Pride and Prejudice' })).toBeDisabled()
    const file = new File(['PK'], 'pg158.epub', { type: 'application/epub+zip' })
    download.settle(file)
    await vi.waitFor(() => expect(onFile).toHaveBeenCalledTimes(1))
    expect(onFile.mock.calls[0]?.[0]).toBe(file)
    await expect.element(page.getByRole('status')).toHaveTextContent('Emma is open for review under Import a book.')
    await expect.element(importEmma).toHaveAccessibleName('Import Emma')
    client.fetchGutenbergFile.mockResolvedValue(file)
    await importEmma.click()
    await vi.waitFor(() => expect(onFile).toHaveBeenCalledTimes(2))
    expect(onFile.mock.calls[0]?.[1]).not.toBe(onFile.mock.calls[1]?.[1])
  })

  it('says why a book couldn’t be fetched, and hands nothing over', async () => {
    client.searchGutenberg.mockResolvedValue({ ok: true, value: { books: AUSTEN, next: false } })
    client.fetchGutenbergFile.mockResolvedValue({ code: 'too_large' })
    const onFile = render()
    await search('austen')
    await page.getByRole('button', { name: 'Import Emma' }).click()
    await expect
      .element(page.getByTestId('free-books-error'))
      .toHaveTextContent('That book’s file is larger than 50 MB.')
    expect(onFile).not.toHaveBeenCalled()
  })

  it('says why a book can’t be imported yet, and fetches nothing while it can’t', async () => {
    client.searchGutenberg.mockResolvedValue({ ok: true, value: { books: AUSTEN, next: false } })
    const onFile = render('Finish the import above first, then choose another book.')
    await search('austen')
    await expect
      .element(page.getByTestId('free-books-blocked'))
      .toHaveTextContent('Finish the import above first, then choose another book.')
    const importEmma = page.getByRole('button', { name: 'Import Emma' })
    await expect.element(importEmma).toBeDisabled()
    await expect
      .element(importEmma)
      .toHaveAccessibleDescription('Finish the import above first, then choose another book.')
    expect(client.fetchGutenbergFile).not.toHaveBeenCalled()
    expect(onFile).not.toHaveBeenCalled()
  })
})
