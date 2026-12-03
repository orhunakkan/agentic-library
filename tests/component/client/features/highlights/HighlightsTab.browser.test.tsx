import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { HighlightsTab } from '~/client/features/highlights/HighlightsTab'
import type { HighlightItem, HighlightsApi } from '~/client/features/highlights/use-highlights'
import { buildReaderView, positionOf } from '~/shared/content/reader-view'
import type { FlashcardView } from '~/shared/flashcards/contract'
import { isObject } from '~/shared/lib/json-shape'
import { chapterFixture, metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { mountAt } from '../../../../support/client/router'

const builtView = buildReaderView({ meta: metaFor('essays'), catalog: fixtureCatalog }, chapterFixture, 'history', '2')
if (!builtView) throw new Error('The essays fixture has no page 2 of History')
const VIEW = builtView

const CARD = {
  id: '6f1c0000-0000-4000-8000-000000000001',
  front: 'What is history?',
  back: 'What happened.',
  source: { pageHref: VIEW.canonicalPath, label: 'Ch. 1 · p. 2' },
  box: 0,
  dueAt: '2026-11-01T10:00:00Z',
  createdAt: '2026-11-01T10:00:00Z',
} satisfies FlashcardView

/** The flashcard endpoints' answers, written by hand as no contract types them (#22). */
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let fetchSpy: MockInstance<typeof fetch>

/** The paths and bodies posted, in order. */
const sent = () =>
  fetchSpy.mock.calls.map(([input, init]) => {
    const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    return [String(input), isObject(body) ? body : null]
  })

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer was set up'))
})

/** The tab's list of highlights, ready, with only what the tab reads and calls. */
function highlights(items: HighlightItem[] = []): HighlightsApi {
  return {
    state: 'ready',
    items,
    color: 'yellow',
    create: vi.fn(() => 'new'),
    recolor: vi.fn(),
    saveNote: vi.fn(async () => true),
    remove: vi.fn(),
    retry: vi.fn(),
  }
}

async function mountTab({ items = [], savedLater = false }: { items?: HighlightItem[]; savedLater?: boolean } = {}) {
  await mountAt(
    VIEW.canonicalPath,
    <HighlightsTab api={highlights(items)} view={VIEW} editing={null} setEditing={() => {}} savedLater={savedLater} />,
  )
}

describe('HighlightsTab, New card', () => {
  it('writes a card at the page being read', async () => {
    fetchSpy.mockResolvedValueOnce(json(201, { card: CARD, existed: false }))
    await mountTab()
    await page.getByRole('button', { name: 'New card' }).click()
    await expect.element(page.getByRole('textbox', { name: 'Front' })).toHaveFocus()
    await page.getByRole('textbox', { name: 'Front' }).fill(CARD.front)
    await page.getByRole('textbox', { name: 'Back' }).fill(CARD.back)
    await page.getByRole('button', { name: 'Save card' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Card saved')
    await expect.element(page.getByRole('textbox', { name: 'Front' })).not.toBeInTheDocument()
    expect(sent()).toEqual([
      [
        '/account/flashcards/new',
        { book: VIEW.book.slug, front: CARD.front, back: CARD.back, position: positionOf(VIEW), origin: 'manual' },
      ],
    ])
  })

  it('says so when the book has a card with that front, and keeps the editor open', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, { card: CARD, existed: true }))
    await mountTab()
    await page.getByRole('button', { name: 'New card' }).click()
    await page.getByRole('textbox', { name: 'Front' }).fill(CARD.front)
    await page.getByRole('textbox', { name: 'Back' }).fill('Something else')
    await page.getByRole('button', { name: 'Save card' }).click()
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent('A card with that front already exists in this book.')
    await expect.element(page.getByRole('textbox', { name: 'Front' })).toBeVisible()
  })

  it('closes the editor on Escape, sending nothing', async () => {
    await mountTab()
    await page.getByRole('button', { name: 'New card' }).click()
    await page.getByRole('textbox', { name: 'Front' }).fill('Half a question')
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('textbox', { name: 'Front' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'New card' })).toHaveFocus()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('isn’t offered offline, when only highlights wait to be sent', async () => {
    await mountTab({ savedLater: true })
    await expect.element(page.getByText('Select text on the page to highlight it or add a note.')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'New card' })).not.toBeInTheDocument()
  })
})
