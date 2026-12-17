import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { Applied, LookupMatch } from '~/client/features/book-details/details-client'
import { type LookupBook, LookupPanel } from '~/client/features/book-details/LookupPanel'
import { isObject } from '~/shared/lib/json-shape'
import type { ErrorAnswer } from '../../../../support/client/answers'
import { mount } from '../../../../support/client/mount'

const BOOK: LookupBook = { id: 'b1', title: 'The Voyage Out', author: 'Virginia Woolf', isbn: null }
const LOOKUP_URL = '/account/books/lookup'
const APPLY_URL = '/account/books/b1/open-library'

const VOYAGE: LookupMatch = {
  source: 'open-library',
  work: 'OL1W',
  title: 'The Voyage Out',
  author: 'Virginia Woolf',
  year: 1915,
  coverId: 7,
  thumb: 'https://covers.openlibrary.org/b/id/7-M.jpg',
}
const WAVES: LookupMatch = {
  source: 'open-library',
  work: 'OL2W',
  title: 'The Waves',
  author: null,
  year: null,
  coverId: null,
  thumb: null,
}

const HARBOUR: LookupMatch = {
  source: 'google-books',
  volume: 's1gVAAAAYAAJ',
  title: 'The Harbour Year',
  author: 'Ada Archer',
  year: 2019,
  thumb: null,
}

const APPLIED: Applied = {
  changed: { cover: true, description: true, isbn: false, year: false, publisher: false, series: false },
  cover: null,
}

/** The refusals the lookup and apply endpoints send. */
type LookupErrorCode = 'rate' | 'busy' | 'invalid' | 'unavailable' | 'not_found' | 'signed_out'

const answer = (status: number, body: { matches: LookupMatch[] } | Applied | ErrorAnswer<LookupErrorCode>) =>
  Response.json(body, { status })

let fetchSpy: MockInstance<typeof fetch>

/** The JSON bodies posted to `url`, in order. */
const sentTo = (url: string) =>
  fetchSpy.mock.calls
    .filter(([input]) => String(input) === url)
    .map(([, init]) => {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null
      return isObject(body) ? body : null
    })

/** Answers the lookup and the apply with what each test gives; any other request fails as the network would. */
function answerWith(answers: { lookup?: () => Response | Promise<Response>; apply?: () => Response }) {
  fetchSpy.mockImplementation(async (input) => {
    const url = String(input)
    if (url === LOOKUP_URL && answers.lookup) return answers.lookup()
    if (url === APPLY_URL && answers.apply) return answers.apply()
    throw new TypeError('Failed to fetch')
  })
}

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
})

function mountPanel(book: LookupBook = BOOK) {
  const onApplied = vi.fn()
  const onClose = vi.fn()
  mount(<LookupPanel book={book} onApplied={onApplied} onClose={onClose} />)
  return { onApplied, onClose }
}

const panel = page.getByRole('region', { name: 'Find cover and details' })
const titleField = panel.getByRole('textbox', { name: 'Title' })
const authorField = panel.getByRole('textbox', { name: 'Author' })
const isbnField = panel.getByRole('textbox', { name: 'ISBN' })
const searchButton = panel.getByRole('button', { name: 'Search' })
const status = panel.getByRole('status')
const matches = panel.getByRole('listitem')

describe('LookupPanel', () => {
  it('starts with the book’s title and author, the title focused, and says what it sends', async () => {
    mountPanel({ ...BOOK, isbn: '9780141182827' })
    await expect.element(titleField).toHaveFocus()
    await expect.element(titleField).toHaveValue('The Voyage Out')
    await expect.element(authorField).toHaveValue('Virginia Woolf')
    await expect.element(isbnField).toHaveValue('9780141182827')
    await expect
      .element(
        panel.getByText(/sends the title and author, or the ISBN, below to Open Library .* and to Google Books too/),
      )
      .toBeVisible()
    await expect.element(status).toBeEmptyDOMElement()
  })

  it('searches with what the fields hold, and lists the matches', async () => {
    answerWith({ lookup: () => answer(200, { matches: [VOYAGE, WAVES] }) })
    mountPanel()
    await userEvent.fill(authorField, 'Woolf')
    await userEvent.fill(isbnField, '0141182822')
    await userEvent.click(searchButton)
    await expect.element(status).toHaveTextContent('2 matches')
    expect(sentTo(LOOKUP_URL)).toEqual([{ book: 'b1', title: 'The Voyage Out', author: 'Woolf', isbn: '0141182822' }])
    await expect.element(matches).toHaveLength(2)
    await expect.element(matches.nth(0).getByText('Virginia Woolf · 1915')).toBeVisible()
    /** The thumbnail is decorative (the match's title is beside it), so it has no role to find it by. */
    const thumb = matches.nth(0).element().querySelector('img')
    expect(thumb?.getAttribute('src')).toBe('https://covers.openlibrary.org/b/id/7-M.jpg')
    expect(thumb?.alt).toBe('')
    /** A match with no thumbnail shows the cover Folio draws from its title, as an inline SVG. */
    const drawn = matches.nth(1).element()
    expect(drawn.querySelector('img')).toBeNull()
    expect(drawn.querySelector('svg')?.textContent).toContain('The Waves')
    await expect.element(panel.getByRole('checkbox', { name: 'Use its cover' })).toBeChecked()
    await expect.element(panel.getByRole('checkbox', { name: 'Use its description' })).toBeChecked()
  })

  it('says when one match or none is found', async () => {
    answerWith({ lookup: () => answer(200, { matches: [VOYAGE] }) })
    mountPanel()
    await userEvent.click(searchButton)
    await expect.element(status).toHaveTextContent('1 match')
    answerWith({ lookup: () => answer(200, { matches: [] }) })
    await userEvent.click(searchButton)
    await expect.element(status).toHaveTextContent('No matches. Try fewer words, or the ISBN.')
    expect(matches.query()).toBeNull()
    expect(panel.getByRole('checkbox', { name: 'Use its cover' }).query()).toBeNull()
  })

  it('asks for a title or an ISBN before it searches', async () => {
    mountPanel()
    await userEvent.clear(titleField)
    await userEvent.click(searchButton)
    await expect.element(status).toHaveTextContent('Enter a title or an ISBN.')
    expect(sentTo(LOOKUP_URL)).toEqual([])
  })

  it('searches by ISBN alone', async () => {
    answerWith({ lookup: () => answer(200, { matches: [VOYAGE] }) })
    mountPanel()
    await userEvent.clear(titleField)
    await userEvent.fill(isbnField, '9780141182827')
    await userEvent.click(searchButton)
    await expect.element(status).toHaveTextContent('1 match')
  })

  it('shows that it’s searching, and sends one search at a time', async () => {
    let release: (response: Response) => void = () => {}
    answerWith({
      lookup: () =>
        new Promise<Response>((resolve) => {
          release = resolve
        }),
    })
    mountPanel()
    await userEvent.click(searchButton)
    const searching = panel.getByRole('button', { name: 'Searching…' })
    await expect.element(searching).toBeDisabled()
    /** The button is disabled, but the form can still be sent another way, as Enter in a field would. */
    panel.element().querySelector('form')?.requestSubmit()
    expect(sentTo(LOOKUP_URL)).toHaveLength(1)
    release(answer(200, { matches: [] }))
    await expect.element(searchButton).toBeEnabled()
  })

  it.each([
    [429, 'rate', 'You’ve looked up 30 times in the last hour. Try again later.'],
    [503, 'busy', 'The book lookup is busy. Try again in a moment.'],
    [401, 'signed_out', 'You’ve been signed out. Sign in and try again.'],
    [404, 'not_found', 'This book isn’t on your shelf any more.'],
    [500, 'unavailable', 'The book lookup couldn’t be reached. Try again later.'],
  ] as const)('says why a search was refused (%s %s)', async (code, error, text) => {
    answerWith({ lookup: () => answer(code, { error }) })
    mountPanel()
    await userEvent.click(searchButton)
    await expect.element(status).toHaveTextContent(text)
  })

  it('says the lookup couldn’t be reached when the network fails', async () => {
    mountPanel()
    await userEvent.click(searchButton)
    await expect.element(status).toHaveTextContent('The book lookup couldn’t be reached. Try again later.')
  })

  it('applies a match with what the reader chose to use from it', async () => {
    answerWith({ lookup: () => answer(200, { matches: [VOYAGE, WAVES] }), apply: () => answer(200, APPLIED) })
    const { onApplied } = mountPanel()
    await userEvent.click(searchButton)
    await userEvent.click(panel.getByRole('checkbox', { name: 'Use its description' }))
    await userEvent.click(panel.getByRole('button', { name: 'Use this match for The Voyage Out, from Open Library' }))
    await expect.poll(() => onApplied.mock.calls).toEqual([[APPLIED]])
    expect(sentTo(APPLY_URL)).toEqual([
      { source: 'open-library', work: 'OL1W', coverId: 7, useCover: true, useDescription: false },
    ])
    await expect.element(status).toBeEmptyDOMElement()
  })

  it('says which site each match is from, and applies a Google Books one by its volume', async () => {
    answerWith({ lookup: () => answer(200, { matches: [VOYAGE, HARBOUR] }), apply: () => answer(200, APPLIED) })
    const { onApplied } = mountPanel()
    await userEvent.click(searchButton)
    await expect.element(matches.nth(0).getByText('Open Library', { exact: true })).toBeVisible()
    await expect.element(matches.nth(1).getByText('Google Books', { exact: true })).toBeVisible()
    await userEvent.click(
      panel.getByRole('button', { name: 'Use this match for The Harbour Year, from Google Books', exact: true }),
    )
    await expect.poll(() => onApplied.mock.calls).toEqual([[APPLIED]])
    expect(sentTo(APPLY_URL)).toEqual([
      { source: 'google-books', volume: 's1gVAAAAYAAJ', useCover: true, useDescription: true },
    ])
  })

  it('shows the match being applied, and holds the others until it’s done', async () => {
    let release: (response: Response) => void = () => {}
    answerWith({ lookup: () => answer(200, { matches: [VOYAGE, WAVES] }) })
    mountPanel()
    await userEvent.click(searchButton)
    fetchSpy.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve
        }),
    )
    await userEvent.click(panel.getByRole('button', { name: 'Use this match for The Waves, from Open Library' }))
    await expect
      .element(panel.getByRole('button', { name: 'Applying… for The Waves, from Open Library' }))
      .toBeDisabled()
    await expect
      .element(panel.getByRole('button', { name: 'Use this match for The Voyage Out, from Open Library' }))
      .toBeDisabled()
    release(answer(200, APPLIED))
    await expect
      .element(panel.getByRole('button', { name: 'Use this match for The Waves, from Open Library' }))
      .toBeEnabled()
  })

  it('says why a match couldn’t be applied, and doesn’t report it applied', async () => {
    answerWith({
      lookup: () => answer(200, { matches: [VOYAGE] }),
      apply: () => answer(429, { error: 'rate' }),
    })
    const { onApplied } = mountPanel()
    await userEvent.click(searchButton)
    await userEvent.click(panel.getByRole('button', { name: 'Use this match for The Voyage Out, from Open Library' }))
    await expect.element(status).toHaveTextContent('You’ve looked up 30 times in the last hour. Try again later.')
    expect(onApplied).not.toHaveBeenCalled()
  })

  it('says when a match’s cover was too large, and still reports what was applied', async () => {
    const applied: Applied = { ...APPLIED, coverProblem: 'cover-too-large' }
    answerWith({ lookup: () => answer(200, { matches: [VOYAGE] }), apply: () => answer(200, applied) })
    const { onApplied } = mountPanel()
    await userEvent.click(searchButton)
    await userEvent.click(panel.getByRole('button', { name: 'Use this match for The Voyage Out, from Open Library' }))
    await expect
      .element(status)
      .toHaveTextContent('That cover is too large to use. (The description is still applied.)')
    expect(onApplied).toHaveBeenCalledWith(applied)
  })

  it('closes on its Close button and on Escape', async () => {
    const { onClose } = mountPanel()
    await userEvent.click(panel.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    await userEvent.click(titleField)
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
