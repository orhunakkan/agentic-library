import { useRef, useState } from 'react'
import { describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { useNoteLinks } from '~/client/features/reader/note-links'
import { mount } from '../../../../support/client/mount'

/** A page whose note marker reads `1`, with its note listed below it, as paginate writes them. */
const notedPage = (text: string, note: string) =>
  `<p>${text}<sup class="note-ref"><button type="button" data-note="1" aria-label="Note 1">1</button></sup></p>` +
  `<aside class="notes" role="doc-endnotes"><ol><li data-note-body="1" data-mark="1"><p>${note}</p></li></ol></aside>`

function PageHtml({ testId, html }: { testId: string; html: string }) {
  // biome-ignore lint/security/noDangerouslySetInnerHtml: fixed test markup.
  return <div data-testid={testId} data-highlight-root dangerouslySetInnerHTML={{ __html: html }} />
}

/** Two pages on screen at once, as the scrolling reader shows them, each with a note `1`, and the note last opened. */
function Area() {
  const area = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useState<string | null>(null)
  useNoteLinks(area, setOpened)
  return (
    <div ref={area}>
      <PageHtml testId="first" html={notedPage('First', 'First note')} />
      <PageHtml testId="second" html={notedPage('Second', 'Second note')} />
      <output data-testid="opened">{opened ?? 'none'}</output>
    </div>
  )
}

describe('useNoteLinks', () => {
  it('opens the note of the page whose marker was pressed', async () => {
    mount(<Area />)
    await page.getByTestId('second').getByRole('button', { name: 'Note 1' }).click()
    await expect.element(page.getByTestId('opened')).toHaveTextContent('<p>Second note</p>')
    await page.getByTestId('first').getByRole('button', { name: 'Note 1' }).click()
    await expect.element(page.getByTestId('opened')).toHaveTextContent('<p>First note</p>')
  })

  it('leaves a modified click alone', async () => {
    mount(<Area />)
    await userEvent.keyboard('{Shift>}')
    await page.getByTestId('first').getByRole('button', { name: 'Note 1' }).click()
    await userEvent.keyboard('{/Shift}')
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect.element(page.getByTestId('opened')).toHaveTextContent('none')
  })
})
