import { useRef } from 'react'
import { describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'
import { useChapterLinks } from '~/client/features/reader/chapter-links'
import { mountAt } from '../../../../support/client/router'

/** A reading area with a chapter link in its text, a chapter link outside the text, and one a page handler takes. */
function Area() {
  const area = useRef<HTMLDivElement>(null)
  useChapterLinks(area)
  return (
    <div ref={area}>
      <div data-highlight-root>
        <a data-chapter="2" href="/read/book/two">
          To two
        </a>
        <a data-chapter="3" href="/read/book/three" onClick={(event) => event.preventDefault()}>
          Taken by the page
        </a>
      </div>
      <a data-chapter="4" href="#not-in-the-text">
        Outside the text
      </a>
    </div>
  )
}

describe('useChapterLinks', () => {
  it('opens a chapter link in the text inside the app', async () => {
    const router = await mountAt('/read/book/one', <Area />)
    await page.getByRole('link', { name: 'To two' }).click()
    await expect.poll(() => router.state.location.pathname).toBe('/read/book/two')
  })

  it('leaves a link another handler took, and one outside the text, to them', async () => {
    const router = await mountAt('/read/book/one', <Area />)
    await page.getByRole('link', { name: 'Taken by the page' }).click()
    await page.getByRole('link', { name: 'Outside the text' }).click()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(router.state.location.pathname).toBe('/read/book/one')
  })
})
