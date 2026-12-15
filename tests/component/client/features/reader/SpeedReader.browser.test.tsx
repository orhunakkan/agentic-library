import { useState } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { SpeedReader, type SpeedSource } from '~/client/features/reader/SpeedReader'
import { SPEED_READING_KEY } from '~/client/features/reader/speed-reading'
import { mount } from '../../../../support/client/mount'

/** A page's text root, as the Reader's page lays it out, holding `html`. */
function pageRoot(html: string): HTMLElement {
  const root = document.createElement('div')
  root.setAttribute('data-highlight-root', '')
  root.innerHTML = html
  document.body.append(root)
  onTestFinished(() => root.remove())
  return root
}

/** Speed reading open on `first`, which Next page swaps for `second`. */
function Harness({ first, second }: { first: HTMLElement; second?: HTMLElement }) {
  const [source, setSource] = useState<SpeedSource>({ root: first, href: '/read/a/one', from: 0 })
  return (
    <SpeedReader
      open
      source={source}
      lang="en"
      dir="ltr"
      atBookEnd={false}
      onNextPage={() => second && setSource({ root: second, href: '/read/a/one/2', from: 0 })}
      onClose={vi.fn()}
    />
  )
}

const dialog = page.getByRole('dialog', { name: 'Speed reading' })
const shownWord = page.getByTestId('reader-speed-word')
const toggle = dialog.getByRole('button', { name: 'Pause' })
const pace = page.getByTestId('reader-speed-pace')

beforeEach(() => {
  localStorage.removeItem(SPEED_READING_KEY)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
})

/** The next `count` words speed reading shows, in turn, moving its timers on a little at a time. */
async function shownWords(count: number): Promise<string[]> {
  const seen = [shownWord.element().textContent ?? '']
  while (seen.length < count) {
    const before = seen.at(-1)
    await vi.waitFor(() => {
      vi.advanceTimersByTime(50)
      expect(shownWord.element().textContent).not.toBe(before)
    })
    seen.push(shownWord.element().textContent ?? '')
  }
  return seen
}

describe('SpeedReader', () => {
  it('reads the lines of a verse apart, where the page’s text runs them together', async () => {
    mount(<Harness first={pageRoot('<p>line one<br>line two</p>')} />)
    await expect.element(shownWord).toHaveTextContent('line')
    expect(await shownWords(3)).toEqual(['line', 'one', 'line'])
  })

  it('reads a footnote’s marker apart from the word it follows', async () => {
    mount(<Harness first={pageRoot('<p>A word<sup>1</sup> and more.</p>')} />)
    await expect.element(shownWord).toHaveTextContent('A')
    expect(await shownWords(3)).toEqual(['A', 'word', '1'])
  })

  it('leaves Space to a focused button other than Pause', async () => {
    mount(<Harness first={pageRoot('<p>One mind. Two minds.</p>')} />)
    await expect.element(toggle).toHaveFocus()
    dialog.getByRole('button', { name: 'Slower' }).element().focus()
    await userEvent.keyboard(' ')
    await expect.element(pace).toHaveTextContent('275 words a minute')
    await expect.element(toggle).toHaveAttribute('aria-pressed', 'false')
  })

  it('keeps focus on Faster at the fastest pace, so the keys still work', async () => {
    localStorage.setItem(SPEED_READING_KEY, '975')
    mount(<Harness first={pageRoot('<p>One mind. Two minds.</p>')} />)
    const faster = dialog.getByRole('button', { name: 'Faster' })
    faster.element().focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(pace).toHaveTextContent('1000 words a minute')
    await expect.element(faster).toHaveAttribute('aria-disabled', 'true')
    await expect.element(faster).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(pace).toHaveTextContent('1000 words a minute')
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(pace).toHaveTextContent('975 words a minute')
  })

  it('moves focus to Pause on the next page, so Space still pauses', async () => {
    mount(<Harness first={pageRoot('<p>One.</p>')} second={pageRoot('<p>Two minds.</p>')} />)
    vi.advanceTimersByTime(400)
    const nextPage = dialog.getByRole('button', { name: 'Next page' })
    await expect.element(nextPage).toBeVisible()
    nextPage.element().focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(shownWord).toHaveTextContent('Two')
    await expect.element(toggle).toHaveFocus()
    await userEvent.keyboard(' ')
    await expect.element(toggle).toHaveAttribute('aria-pressed', 'true')
  })
})
