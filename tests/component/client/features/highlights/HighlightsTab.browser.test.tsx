import { useState } from 'react'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { type Editing, HighlightsTab } from '~/client/features/highlights/HighlightsTab'
import type { HighlightItem, HighlightsApi } from '~/client/features/highlights/use-highlights'
import { buildReaderView, positionOf } from '~/shared/content/reader-view'
import type { FlashcardView } from '~/shared/flashcards/contract'
import { chapterFixture, metaFor } from '../../../../fixtures/books'
import { fixtureCatalog } from '../../../../fixtures/catalog'
import { json, pathsAndBodies } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const builtView = buildReaderView({ meta: metaFor('essays'), catalog: fixtureCatalog }, chapterFixture, 'history', '2')
if (!builtView) throw new Error('The essays fixture has no page 2 of History')
const VIEW = builtView

const CARD = {
  id: '6f1c0000-0000-4000-8000-000000000001',
  front: 'What is history?',
  back: 'What happened.',
  source: { pageHref: VIEW.canonicalPath, label: 'Ch. 1 · p. 2' },
  dueAt: '2026-11-01T10:00:00Z',
  createdAt: '2026-11-01T10:00:00Z',
} satisfies FlashcardView

let fetchSpy: MockInstance<typeof fetch>

const sent = () => pathsAndBodies(fetchSpy)

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No answer was set up'))
})

/** The tab's list of highlights, ready, with only what the tab reads and calls. */
function highlights(items: HighlightItem[] = []): HighlightsApi {
  return {
    state: 'ready',
    items,
    color: 'yellow',
    style: 'fill',
    create: vi.fn(() => 'new'),
    recolor: vi.fn(),
    restyle: vi.fn(),
    saveNote: vi.fn(async () => true),
    saveTags: vi.fn(async () => true),
    remove: vi.fn(),
    retry: vi.fn(),
  }
}

/** The tab with its editing state kept as the Reader keeps it. */
function Tab({
  api,
  savedLater,
  editing,
  offline = false,
}: {
  api: HighlightsApi
  savedLater: boolean
  editing: Editing | null
  offline?: boolean
}) {
  const [now, setNow] = useState<Editing | null>(editing)
  return (
    <HighlightsTab api={api} view={VIEW} editing={now} setEditing={setNow} savedLater={savedLater} offline={offline} />
  )
}

async function mountTab({
  items = [],
  savedLater = false,
  editing = null,
}: {
  items?: HighlightItem[]
  savedLater?: boolean
  editing?: Editing | null
} = {}): Promise<HighlightsApi> {
  const api = highlights(items)
  await mountAt(VIEW.canonicalPath, <Tab api={api} savedLater={savedLater} editing={editing} />)
  return api
}

/** A highlight on chapter 3, page 4 of the essays, with what the tab shows of it. */
const highlight = (over: Partial<HighlightItem> = {}): HighlightItem => ({
  key: 'h1',
  pending: false,
  id: '7a1c0000-0000-4000-8000-000000000001',
  color: 'yellow',
  style: 'fill',
  note: null,
  tags: [],
  text: 'History is the memory of things said and done.',
  status: 'ok',
  place: {
    chapterIndex: 2,
    chapterTitle: 'On Memory',
    chapter: 'memory',
    page: 4,
    pageHref: '/read/essays/memory/4',
    href: '/read/essays/memory/4#h1',
    label: 'Ch. 3 · p. 4',
    position: 0,
    start: 10,
    end: 57,
  },
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
  ...over,
})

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

describe('HighlightsTab, a passage', () => {
  it('lets the passage take its own direction, so a right-to-left one reads from the right', async () => {
    await mountTab({ items: [highlight({ text: 'التاريخ ذاكرة الأشياء' })] })
    await expect.element(page.getByText('التاريخ ذاكرة الأشياء')).toHaveAttribute('dir', 'auto')
  })
})

describe('HighlightsTab, Make card', () => {
  const entry = page.getByRole('listitem').filter({ hasText: 'History is the memory' })

  it('opens the editor with the passage and its note as the back, and saves the card at the highlight’s page', async () => {
    fetchSpy.mockResolvedValueOnce(json(201, { card: CARD, existed: false }))
    await mountTab({ items: [highlight({ note: 'Cicero, more or less.' })] })
    await entry.getByRole('button', { name: 'Make card' }).click()
    const front = entry.getByRole('textbox', { name: 'Front' })
    await expect.element(front).toHaveFocus()
    await expect.element(front).toHaveValue('')
    await expect
      .element(entry.getByRole('textbox', { name: 'Back' }))
      .toHaveValue('History is the memory of things said and done.\nCicero, more or less.')
    await front.fill('What is history?')
    await entry.getByRole('button', { name: 'Save card' }).click()
    const saved = entry.getByRole('button', { name: 'Card saved' })
    await expect.element(saved).toBeVisible()
    await expect.element(saved).toHaveFocus()
    await expect.element(front).not.toBeInTheDocument()
    expect(sent()).toEqual([
      [
        '/account/flashcards/new',
        {
          book: VIEW.book.slug,
          front: 'What is history?',
          back: 'History is the memory of things said and done.\nCicero, more or less.',
          position: { chapter: 'memory', page: 4 },
          origin: 'highlight',
        },
      ],
    ])
  })

  it('says so when the book has a card with that front', async () => {
    fetchSpy.mockResolvedValueOnce(json(200, { card: CARD, existed: true }))
    await mountTab({ items: [highlight()] })
    await entry.getByRole('button', { name: 'Make card' }).click()
    await entry.getByRole('textbox', { name: 'Front' }).fill(CARD.front)
    await entry.getByRole('button', { name: 'Save card' }).click()
    await expect
      .element(entry.getByRole('alert'))
      .toHaveTextContent('A card with that front already exists in this book.')
    await expect.element(entry.getByRole('button', { name: 'Make card' })).not.toBeInTheDocument()
  })

  it('goes back to Make card on Cancel, sending nothing', async () => {
    await mountTab({ items: [highlight()] })
    await entry.getByRole('button', { name: 'Make card' }).click()
    await entry.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(entry.getByRole('button', { name: 'Make card' })).toHaveFocus()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('opens with the editor already open when the popover asked for it', async () => {
    await mountTab({ items: [highlight()], editing: { key: 'h1', focus: true, card: true } })
    await expect.element(entry.getByRole('textbox', { name: 'Front' })).toHaveFocus()
    await expect.element(entry.getByRole('textbox', { name: 'Back' })).toHaveValue(highlight().text)
    await expect.element(entry.getByRole('textbox', { name: 'Note' })).not.toBeInTheDocument()
  })

  it('isn’t offered on a passage no longer found', async () => {
    await mountTab({ items: [highlight({ status: 'missing' })] })
    await expect.element(entry.getByText(/^This passage changed or moved/)).toBeVisible()
    await expect.element(entry.getByRole('button', { name: 'Make card' })).not.toBeInTheDocument()
  })

  it('isn’t offered offline, when changes wait to be sent', async () => {
    await mountTab({ items: [highlight()], savedLater: true })
    await expect.element(entry.getByRole('button', { name: 'Delete' })).toBeVisible()
    await expect.element(entry.getByRole('button', { name: 'Make card' })).not.toBeInTheDocument()
  })
})

describe('HighlightsTab, how a highlight is drawn', () => {
  it('says the colour and the style before the passage, for a screen reader', async () => {
    await mountTab({
      items: [
        highlight({ color: 'green', style: 'underline' }),
        highlight({ key: 'h2', id: 'h2', color: 'pink', style: 'strikethrough' }),
        highlight({ key: 'h3', id: 'h3' }),
      ],
    })
    const entries = page.getByTestId('highlight-item')
    await expect.element(entries.first()).toBeVisible()
    expect(entries.elements().map((entry) => entry.querySelector('.sr-only')?.textContent?.trim())).toEqual([
      'Green underline:',
      'Pink strikethrough:',
      'Yellow highlight:',
    ])
  })
})

describe('HighlightsTab, tags', () => {
  const entry = page.getByTestId('highlight-item')
  const input = page.getByTestId('tags-input')

  it('shows a highlight’s tags under it', async () => {
    await mountTab({ items: [highlight({ note: 'Mine.', tags: ['stoicism', 'to-research'] })] })
    const tags = entry.getByTestId('highlight-tag')
    await expect.element(tags.first()).toHaveTextContent('#stoicism')
    expect(tags.elements().map((tag) => tag.textContent)).toEqual(['#stoicism', '#to-research'])
    await expect.element(entry.getByRole('list', { name: 'Tags' })).toBeVisible()
  })

  it('opens the editor from Tags with the tags in one field, offering the book’s tags, and saves them', async () => {
    const api = await mountTab({
      items: [highlight({ tags: ['stoicism'] }), highlight({ key: 'h2', id: 'h2', tags: ['quotes', 'stoicism'] })],
    })
    await entry.first().getByTestId('highlight-edit-tags').click()
    await expect.element(input).toHaveFocus()
    await expect.element(input).toHaveValue('stoicism')
    await expect.element(input).toHaveAccessibleName('Tags')
    const field = input.element()
    if (!(field instanceof HTMLInputElement)) throw new Error('no tags field')
    expect([...(field.list?.options ?? [])].map((option) => option.value)).toEqual(['stoicism', 'quotes'])
    await userEvent.clear(input)
    await userEvent.type(input, '#Later, quotes  stoicism')
    await page.getByTestId('tags-save').click()
    expect(api.saveTags).toHaveBeenCalledWith('h1', ['later', 'quotes', 'stoicism'])
    await expect.element(input).not.toBeInTheDocument()
  })

  it('saves an empty field as no tags, and saves on Enter', async () => {
    const api = await mountTab({ items: [highlight({ tags: ['stoicism'] })] })
    await page.getByTestId('highlight-edit-tags').click()
    await userEvent.clear(input)
    await userEvent.keyboard('{Enter}')
    expect(api.saveTags).toHaveBeenCalledWith('h1', [])
  })

  it('refuses a bad tag in place, saying why, and sends nothing', async () => {
    const api = await mountTab({ items: [highlight()] })
    await page.getByTestId('highlight-edit-tags').click()
    await userEvent.type(input, 'two words?')
    await page.getByTestId('tags-save').click()
    const error = page.getByTestId('tags-error')
    await expect
      .element(error)
      .toHaveTextContent('Tags are single words of up to 32 letters, numbers, hyphens or underscores, ten at most.')
    await expect.element(input).toHaveAttribute('aria-invalid', 'true')
    await expect.element(input).toHaveFocus()
    expect(api.saveTags).not.toHaveBeenCalled()
    await userEvent.type(input, '{Backspace}')
    await expect.element(error).not.toBeInTheDocument()
  })

  it('closes on Cancel or Escape, sending nothing, and goes back to Tags', async () => {
    const api = await mountTab({ items: [highlight()] })
    await page.getByTestId('highlight-edit-tags').click()
    await page.getByTestId('tags-cancel').click()
    await expect.element(input).not.toBeInTheDocument()
    await expect.element(page.getByTestId('highlight-edit-tags')).toHaveFocus()
    await page.getByTestId('highlight-edit-tags').click()
    await userEvent.keyboard('{Escape}')
    await expect.element(input).not.toBeInTheDocument()
    expect(api.saveTags).not.toHaveBeenCalled()
  })

  it('opens with the editor already open when the popover asked for it', async () => {
    await mountTab({ items: [highlight()], editing: { key: 'h1', focus: true, tags: true } })
    await expect.element(input).toHaveFocus()
    expect(page.getByTestId('note-input').query()).toBeNull()
  })

  it('isn’t offered on a passage no longer found', async () => {
    await mountTab({ items: [highlight({ status: 'missing', place: null, tags: ['kept'] })] })
    await expect.element(page.getByTestId('highlight-tag')).toHaveTextContent('#kept')
    expect(page.getByTestId('highlight-edit-tags').query()).toBeNull()
  })
})

/** A highlight whose words, chapter, place and tags are accented, as data a reader meets stays as it is in every language. */
const accented = (over: Partial<HighlightItem> = {}): HighlightItem =>
  highlight({
    text: 'Ĥíšţóŕý íš ţĥé ḿéḿóŕý óƒ ţĥíńĝš šáíð áńð ðóńé.',
    place: {
      ...(highlight().place as NonNullable<HighlightItem['place']>),
      chapterTitle: 'Óń Ḿéḿóŕý',
      label: 'Ćĥ. 3 · ṕ. 4',
    },
    ...over,
  })

/** A highlight on the page being read, with a note and tags, in green. */
const HERE = accented({
  key: 'h-here',
  color: 'green',
  note: 'Á ńóţé óń ţĥé ṕáĝé.',
  tags: ['ţĥéḿé', 'ŕéŕéáð'],
  place: {
    ...(highlight().place as NonNullable<HighlightItem['place']>),
    chapterIndex: 0,
    chapterTitle: 'Ĥíšţóŕý',
    pageHref: VIEW.canonicalPath,
    href: `${VIEW.canonicalPath}#h-here`,
    label: 'Ćĥ. 1 · ṕ. 2',
  },
})

/** A highlight too long to show whole, and one whose passage is no longer found. */
const LONG = accented({ key: 'h-long', text: Array.from({ length: 6 }, () => 'Á ļóńĝ ļíńé óƒ ţéхţ.').join('\n') })
const MISSING = accented({ key: 'h-missing', color: 'pink', status: 'missing', place: null, note: 'Ķéṕţ ńóţé.' })
const ALL = [HERE, LONG, MISSING]

type TabState = [
  string,
  {
    items?: HighlightItem[]
    state?: HighlightsApi['state']
    offline?: boolean
    savedLater?: boolean
    editing?: Editing | null
    act?: () => Promise<void>
  },
]

/** Every state the tab shows, for its text in English and in the pseudo-locale. */
const TAB_STATES: TabState[] = [
  ['with no highlights', {}],
  ['with highlights here, in a chapter and no longer found', { items: ALL }],
  ['with a long passage shown whole', { items: [LONG], act: () => page.getByTestId('highlight-show-more').click() }],
  [
    'asking to confirm deleting a highlight with a note',
    { items: [HERE], act: () => page.getByTestId('highlight-delete').click() },
  ],
  ['editing a note', { items: [HERE], editing: { key: HERE.key, focus: false } }],
  ['editing tags', { items: [HERE], editing: { key: HERE.key, focus: false, tags: true } }],
  [
    'refusing a bad tag',
    {
      items: [HERE],
      editing: { key: HERE.key, focus: false, tags: true },
      act: async () => {
        await page.getByTestId('tags-input').fill('not!a tag')
        await page.getByTestId('tags-save').click()
        await expect.element(page.getByTestId('tags-error')).toBeVisible()
      },
    },
  ],
  ['offline, with changes saved later', { items: [HERE], savedLater: true }],
  ['signed out', { state: 'signed_out' }],
  ['loading', { state: 'loading' }],
  ['unavailable', { state: 'unavailable' }],
  ['offline, with nothing kept', { offline: true }],
]

async function mountTextState(
  { items = [], state = 'ready', offline = false, savedLater = false, editing = null, act }: TabState[1],
  locale: 'en' | 'en-XA',
) {
  const api = { ...highlights(items), state }
  const router = await mountAt(
    VIEW.canonicalPath,
    <Tab api={api} savedLater={savedLater} editing={editing} offline={offline} />,
    { locale },
  )
  await act?.()
  return router
}

describe('HighlightsTab, the list', () => {
  it('has no accessibility problems with highlights here, in a chapter and no longer found', async () => {
    await mountTextState({ items: ALL }, 'en')
    await expect.poll(() => page.getByTestId('highlight-item').elements().length).toBe(ALL.length)
    await expectNoAxeViolations(document.body)
  })
})

describe('the Highlights tab’s text', () => {
  it.each(TAB_STATES)('reads in English as it did before translation: %s', async (_name, state) => {
    await mountTextState(state, 'en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(TAB_STATES)('leaves no English in the pseudo-locale: %s', async (_name, state) => {
    await mountTextState(state, 'en-XA')
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })

  it.each([
    ['writing a new card', () => page.getByTestId('highlights-new-card').click()],
    ['making a card from a highlight', () => page.getByTestId('highlight-make-card').click()],
  ])('reads in English as it did before translation: %s', async (_name, act) => {
    await mountTextState({ items: [HERE], act }, 'en')
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it('reads in English as it did before translation: after saving a new card', async () => {
    fetchSpy.mockResolvedValueOnce(json(201, { card: CARD, existed: false }))
    await mountTextState({ items: [HERE] }, 'en')
    await page.getByTestId('highlights-new-card').click()
    await page.getByRole('textbox', { name: 'Front' }).fill(CARD.front)
    await page.getByRole('textbox', { name: 'Back' }).fill(CARD.back)
    await page.getByRole('button', { name: 'Save card' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Card saved')
    expect(visibleText(document.body)).toMatchSnapshot()
  })
})

describe('the Highlights tab’s text, with the flashcard editor open', () => {
  it.each([
    ['writing a new card', () => page.getByTestId('highlights-new-card').click()],
    ['making a card from a highlight', () => page.getByTestId('highlight-make-card').click()],
  ])('leaves no English in the pseudo-locale: %s', async (_name, act) => {
    await mountTextState({ items: [HERE], act }, 'en-XA')
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
