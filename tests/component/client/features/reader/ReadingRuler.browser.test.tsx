import '~/client/styles/app.css'
import { useState } from 'react'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ReadingRuler } from '~/client/features/reader/ReadingRuler'
import { useForcedColors } from '../../../../support/client/forced-colors'
import { mount } from '../../../../support/client/mount'

const DESKTOP = { width: 1280, height: 800 }
const PHONE = { width: 390, height: 844 }

/** The free band the reader's bars leave, as the Reader measures it. */
const BAND = { top: 100, bottom: 700 }
/** The book's default line: 19px type at 1.85 line spacing. */
const LINE = 19 * 1.85
const band = () => BAND

/** Eighty paragraphs, taller than the window, with a link in the first and the reading ruler over them. */
function RuledPage({ lineHeight = LINE, freeBand = band }: { lineHeight?: number; freeBand?: () => typeof BAND }) {
  return (
    <>
      <main data-reader className="bg-r-page text-r-ink">
        <p>
          The first paragraph, with <a href="#walden">a link to Walden</a> in it.
        </p>
        {Array.from({ length: 80 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of paragraphs
          <p key={i}>Paragraph {i + 2} of the ruled page, long enough to read across.</p>
        ))}
      </main>
      <ReadingRuler band={freeBand} lineHeight={lineHeight} />
    </>
  )
}

/** The ruled page with a button that sets the type larger, as the reading settings would. */
function Growing() {
  const [line, setLine] = useState(LINE)
  return (
    <>
      <button type="button" onClick={() => setLine(30 * 1.85)}>
        Larger type
      </button>
      <RuledPage lineHeight={line} />
    </>
  )
}

const above = () => document.querySelector('[data-testid="reader-ruler-above"]') as HTMLElement
const below = () => document.querySelector('[data-testid="reader-ruler-below"]') as HTMLElement
/** The clear band between the panes, in viewport pixels. */
const clear = () => ({ top: above().getBoundingClientRect().bottom, bottom: below().getBoundingClientRect().top })

/** Makes the device a touch screen, which matches no fine hovering pointer. */
function touchScreen() {
  const realMatchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const list = realMatchMedia(query)
    if (query === '(hover: hover) and (pointer: fine)') Object.defineProperty(list, 'matches', { value: false })
    return list
  })
}

function moveMouse(clientY: number) {
  window.dispatchEvent(new PointerEvent('pointermove', { clientX: 400, clientY, pointerType: 'mouse' }))
}

describe('ReadingRuler', () => {
  it('lets a click through to a link under its dimmed pane', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    let followed = false
    const onClick = (event: MouseEvent) => {
      followed = (event.target as Element).closest('a') !== null
      event.preventDefault()
    }
    document.addEventListener('click', onClick)
    onTestFinished(() => document.removeEventListener('click', onClick))
    mount(<RuledPage />)
    await expect.element(page.getByTestId('reader-ruler')).toBeInTheDocument()
    const link = page.getByRole('link', { name: 'a link to Walden' })
    const box = link.element().getBoundingClientRect()
    expect(box.bottom).toBeLessThan(clear().top)
    await link.click()
    expect(followed).toBe(true)
  })

  it('lets a drag under the panes select the text', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    mount(<RuledPage />)
    await expect.element(page.getByTestId('reader-ruler')).toBeInTheDocument()
    await userEvent.dragAndDrop(
      page.getByText('Paragraph 2 of', { exact: false }),
      page.getByText('Paragraph 4 of', { exact: false }),
    )
    expect(document.getSelection()?.toString()).toContain('Paragraph 3 of the ruled page')
  })

  it('follows the mouse’s height on a computer, within the free band', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    mount(<RuledPage />)
    await expect.element(page.getByTestId('reader-ruler')).toBeInTheDocument()
    moveMouse(500)
    await vi.waitFor(() => expect(clear().top).toBeCloseTo(500 - (1.6 * LINE) / 2, 0))
    expect(clear().bottom).toBeCloseTo(500 + (1.6 * LINE) / 2, 0)
    moveMouse(20)
    await vi.waitFor(() => expect(clear().top).toBeCloseTo(BAND.top, 0))
  })

  it('holds 38% down the free band on a touch screen while the page scrolls under it', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    touchScreen()
    mount(<RuledPage />)
    await expect.element(page.getByTestId('reader-ruler')).toBeInTheDocument()
    const at = BAND.top + 0.38 * (BAND.bottom - BAND.top)
    await vi.waitFor(() => expect(clear().top).toBeCloseTo(at - (1.6 * LINE) / 2, 0))
    const before = clear()
    window.scrollTo({ top: 600 })
    moveMouse(650)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(window.scrollY).toBe(600)
    expect(clear()).toEqual(before)
    onTestFinished(() => window.scrollTo({ top: 0 }))
  })

  it('draws a 2px edge at the band under forced colours, where the dimming is lost', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await useForcedColors()
    mount(<RuledPage />)
    await expect.element(page.getByTestId('reader-ruler')).toBeInTheDocument()
    expect(getComputedStyle(above()).borderBottomWidth).toBe('2px')
    expect(getComputedStyle(below()).borderTopWidth).toBe('2px')
    expect(getComputedStyle(above()).backgroundColor).toMatch(/, 0\)$/)
  })

  it('grows with the line as the type grows', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    touchScreen()
    mount(<Growing />)
    await vi.waitFor(() => expect(clear().bottom - clear().top).toBeCloseTo(1.6 * LINE, 0))
    ;(page.getByRole('button', { name: 'Larger type' }).element() as HTMLButtonElement).click()
    await vi.waitFor(() => expect(clear().bottom - clear().top).toBeCloseTo(1.6 * 30 * 1.85, 0))
  })

  it('moves with the free band as the page bar comes and goes', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    touchScreen()
    const bar = document.createElement('nav')
    bar.setAttribute('data-testid', 'reader-page-nav')
    bar.style.cssText = 'position: fixed; bottom: 0; left: 0; right: 0; height: 60px'
    document.body.append(bar)
    onTestFinished(() => bar.remove())
    const freeBand = () => {
      const box = bar.getBoundingClientRect()
      return { top: 0, bottom: box.height > 0 ? box.top : window.innerHeight }
    }
    mount(<RuledPage freeBand={freeBand} />)
    const centre = () => (clear().top + clear().bottom) / 2
    await vi.waitFor(() => expect(centre()).toBeCloseTo(0.38 * (PHONE.height - 60), 0))
    bar.style.height = '0px'
    await vi.waitFor(() => expect(centre()).toBeCloseTo(0.38 * PHONE.height, 0))
  })

  it('takes no space from the text and hides from assistive technology', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    mount(<RuledPage />)
    const ruler = page.getByTestId('reader-ruler')
    await expect.element(ruler).toHaveAttribute('aria-hidden', 'true')
    expect(getComputedStyle(ruler.element()).position).toBe('fixed')
    expect(getComputedStyle(ruler.element()).pointerEvents).toBe('none')
  })
})

describe('ReadingRuler over vertical text', () => {
  const ruled = () => mount(<ReadingRuler band={band} lineHeight={LINE} vertical />)
  /** The clear band between the panes, across the window. */
  const clearAcross = () => ({
    left: above().getBoundingClientRect().right,
    right: below().getBoundingClientRect().left,
  })
  const moveTo = (clientX: number) =>
    window.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY: 300, pointerType: 'mouse' }))

  it('stands upright, a line and a half wide, and follows the mouse sideways', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    ruled()
    moveTo(500)
    await vi.waitFor(() => expect(clearAcross().left).toBeCloseTo(500 - (1.6 * LINE) / 2, 0))
    expect(clearAcross().right).toBeCloseTo(500 + (1.6 * LINE) / 2, 0)
    for (const pane of [above(), below()]) expect(pane.getBoundingClientRect().height).toBe(DESKTOP.height)
    moveTo(DESKTOP.width)
    await vi.waitFor(() => expect(clearAcross().right).toBeCloseTo(DESKTOP.width, 0))
  })

  it('doesn’t show on a touch screen, where no text scrolls through it', async () => {
    touchScreen()
    ruled()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await expect.element(page.getByTestId('reader-ruler')).not.toBeInTheDocument()
  })

  it('draws its 2px edges left and right of the line under forced colours', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    await useForcedColors()
    ruled()
    await expect.element(page.getByTestId('reader-ruler')).toBeInTheDocument()
    expect(getComputedStyle(above()).borderRightWidth).toBe('2px')
    expect(getComputedStyle(below()).borderLeftWidth).toBe('2px')
    expect(getComputedStyle(above()).borderBottomWidth).toBe('0px')
    expect(getComputedStyle(above()).backgroundColor).toMatch(/, 0\)$/)
  })
})
