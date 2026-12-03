import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { HighlightPopover } from '~/client/features/highlights/HighlightPopover'
import type { HighlightItem } from '~/client/features/highlights/use-highlights'
import { mountAt } from '../../../../support/client/router'

const ITEM: HighlightItem = {
  key: 'h1',
  pending: false,
  id: '7a1c0000-0000-4000-8000-000000000001',
  color: 'yellow',
  note: null,
  text: 'History is the memory of things said and done.',
  status: 'ok',
  place: null,
  createdAt: '2026-11-01T10:00:00Z',
  updatedAt: '2026-11-01T10:00:00Z',
}

async function mountPopover(onMakeCard?: () => void) {
  await mountAt(
    '/read/essays/history/2',
    <HighlightPopover
      item={ITEM}
      rect={new DOMRect(40, 40, 120, 20)}
      tone="default"
      onClose={() => {}}
      onColor={() => {}}
      onNote={() => {}}
      onMakeCard={onMakeCard}
      explainDisabled={false}
      onCopy={() => {}}
      onDelete={() => {}}
    />,
  )
}

/** Browser tests load no CSS, so the popover may sit off-screen: its controls are pressed through the DOM. */
const press = (testId: string) => (page.getByTestId(testId).element() as HTMLElement).click()

describe('HighlightPopover, Make card', () => {
  it('offers Make card and hands it to the reader', async () => {
    const onMakeCard = vi.fn()
    await mountPopover(onMakeCard)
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
