import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { HighlightPopover } from '~/client/features/highlights/HighlightPopover'
import type { HighlightItem } from '~/client/features/highlights/use-highlights'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { shownText } from '../../../../support/client/page-text'
import { mountAt } from '../../../../support/client/router'

const ITEM: HighlightItem = {
  key: 'h1',
  pending: false,
  id: '7a1c0000-0000-4000-8000-000000000001',
  color: 'yellow',
  note: null,
  tags: [],
  text: 'History is the memory of things said and done.',
  status: 'ok',
  place: null,
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
}

async function mountPopover({
  item = ITEM,
  drawnNote,
  onTags,
  onMakeCard,
  onShareImage,
}: {
  item?: HighlightItem
  drawnNote?: { exists: boolean; onOpen: () => void }
  onTags?: () => void
  onMakeCard?: () => void
  onShareImage?: () => void
} = {}) {
  await mountAt(
    '/read/essays/history/2',
    <HighlightPopover
      item={item}
      drawnNote={drawnNote}
      rect={new DOMRect(40, 40, 120, 20)}
      tone="default"
      onClose={() => {}}
      onColor={() => {}}
      onNote={() => {}}
      onTags={onTags}
      onMakeCard={onMakeCard}
      explainDisabled={false}
      onCopy={() => {}}
      onShareImage={onShareImage}
      onDelete={() => {}}
    />,
  )
}

/** Browser tests load no CSS, so the popover may sit off-screen: its controls are pressed through the DOM. */
const press = (testId: string) => (page.getByTestId(testId).element() as HTMLElement).click()

describe('HighlightPopover, Make card', () => {
  it('offers Make card and hands it to the reader', async () => {
    const onMakeCard = vi.fn()
    await mountPopover({ onMakeCard })
    await expect.element(page.getByTestId('highlight-popover-card')).toHaveTextContent('Make card')
    press('highlight-popover-card')
    expect(onMakeCard).toHaveBeenCalledOnce()
  })

  it('leaves it out where a card couldn’t be saved, such as offline', async () => {
    await mountPopover()
    await expect.element(page.getByTestId('highlight-popover-note')).toBeInTheDocument()
    await expect.element(page.getByTestId('highlight-popover-card')).not.toBeInTheDocument()
  })
})

describe('HighlightPopover, the drawn note', () => {
  const drawn = page.getByTestId('highlight-popover-drawn-note')

  it('offers to draw a note on a highlight that has none, apart from its typed note', async () => {
    const onOpen = vi.fn()
    await mountPopover({ drawnNote: { exists: false, onOpen } })
    await expect.element(drawn).toHaveTextContent('Draw a note')
    await expect.element(page.getByTestId('highlight-popover-note')).toHaveTextContent('Add note')
    press('highlight-popover-drawn-note')
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('offers to open the drawn note a highlight has', async () => {
    const onOpen = vi.fn()
    await mountPopover({ item: { ...ITEM, note: 'Typed' }, drawnNote: { exists: true, onOpen } })
    await expect.element(drawn).toHaveTextContent('Open drawn note')
    await expect.element(page.getByTestId('highlight-popover-note')).toHaveTextContent('Edit note')
    press('highlight-popover-drawn-note')
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('leaves it out for a highlight not saved yet, which has no id to attach a note to', async () => {
    await mountPopover({ item: { ...ITEM, pending: true }, drawnNote: { exists: false, onOpen: () => {} } })
    await expect.element(page.getByTestId('highlight-popover-note')).toBeInTheDocument()
    expect(drawn.query()).toBeNull()
  })

  it('leaves it out where the reader can’t draw notes, offline or embedded', async () => {
    await mountPopover()
    await expect.element(page.getByTestId('highlight-popover-note')).toBeInTheDocument()
    expect(drawn.query()).toBeNull()
  })
})

describe('HighlightPopover, tags', () => {
  const tags = page.getByTestId('highlight-popover-tags')

  it('offers to add tags to a highlight with none, and hands it to the reader', async () => {
    const onTags = vi.fn()
    await mountPopover({ onTags })
    await expect.element(tags).toHaveTextContent('Add tags')
    press('highlight-popover-tags')
    expect(onTags).toHaveBeenCalledOnce()
  })

  it('offers to edit the tags a highlight has', async () => {
    await mountPopover({ item: { ...ITEM, tags: ['stoicism'] }, onTags: () => {} })
    await expect.element(tags).toHaveTextContent('Edit tags')
  })

  it('leaves it out where highlights can’t be tagged, as for a repository’s', async () => {
    await mountPopover()
    await expect.element(page.getByTestId('highlight-popover-note')).toBeInTheDocument()
    await expect.element(tags).not.toBeInTheDocument()
  })
})

describe('HighlightPopover, Share as image', () => {
  const share = page.getByTestId('highlight-popover-share-image')

  it('offers Share as image after Copy, and hands it to the reader', async () => {
    const onShareImage = vi.fn()
    await mountPopover({ onShareImage })
    await expect.element(share).toHaveTextContent('Share as image')
    const copy = page.getByTestId('highlight-popover-copy').element()
    expect(copy.compareDocumentPosition(share.element()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    press('highlight-popover-share-image')
    expect(onShareImage).toHaveBeenCalledOnce()
  })

  it('hides it while the highlight is still being saved', async () => {
    await mountPopover({ item: { ...ITEM, pending: true }, onShareImage: vi.fn() })
    await expect.element(page.getByTestId('highlight-popover-copy')).toBeInTheDocument()
    await expect.element(share).not.toBeInTheDocument()
  })

  it('leaves it out where a card can’t be made, such as offline or for a repository', async () => {
    await mountPopover()
    await expect.element(page.getByTestId('highlight-popover-copy')).toBeInTheDocument()
    await expect.element(share).not.toBeInTheDocument()
  })
})

/** The popover with every action offered, for a highlight with no note or tags, or one with both. */
async function mountEverything(item: HighlightItem, drawn: boolean) {
  await mountAt(
    '/read/essays/history/2',
    <HighlightPopover
      item={item}
      drawnNote={{ exists: drawn, onOpen: () => {} }}
      rect={new DOMRect(40, 40, 120, 20)}
      tone="default"
      onClose={() => {}}
      onColor={() => {}}
      onNote={() => {}}
      onTags={() => {}}
      onMakeCard={() => {}}
      onAsk={() => {}}
      onExplain={() => {}}
      explainDisabled={drawn}
      onCopy={() => {}}
      onShareImage={() => {}}
      onDelete={() => {}}
    />,
  )
  await expect.element(page.getByTestId('highlight-popover')).toBeInTheDocument()
}

describe('HighlightPopover’s text', () => {
  it('reads in English as it did before translation: a plain highlight', async () => {
    await mountEverything({ ...ITEM, text: 'Ĥíśţóŕý' }, false)
    expect(shownText()).toMatchSnapshot()
  })

  it('reads in English as it did before translation: a highlight with a note and tags, deleting', async () => {
    await mountEverything({ ...ITEM, text: 'Ĥíśţóŕý', note: 'Ńóţé', tags: ['ţáĝ'] }, true)
    press('highlight-popover-delete')
    await expect.element(page.getByTestId('highlight-popover-delete')).toHaveTextContent('Delete highlight and note?')
    expect(shownText()).toMatchSnapshot()
  })
})

describe('HighlightPopover in the pseudo-locale', () => {
  it.each([false, true])('leaves no English, with a note, tags and a drawn note: %s', async (full) => {
    await mountAt(
      '/read/essays/history/2',
      <HighlightPopover
        item={full ? { ...ITEM, note: 'Ńóţé', tags: ['ţáĝ'] } : ITEM}
        drawnNote={{ exists: full, onOpen: () => {} }}
        rect={new DOMRect(40, 40, 120, 20)}
        tone="default"
        onClose={() => {}}
        onColor={() => {}}
        onNote={() => {}}
        onTags={() => {}}
        onMakeCard={() => {}}
        onAsk={() => {}}
        onExplain={() => {}}
        explainDisabled={full}
        onCopy={() => {}}
        onShareImage={() => {}}
        onDelete={() => {}}
      />,
      { locale: 'en-XA' },
    )
    await expect.element(page.getByTestId('highlight-popover')).toBeInTheDocument()
    if (full) press('highlight-popover-delete')
    await expect.element(page.getByTestId('highlight-popover-delete')).toBeInTheDocument()
    expect(untranslatedWords(visibleText(document.body))).toEqual([])
  })
})
