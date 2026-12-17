import '~/client/styles/app.css'
import { Menu } from '@base-ui/react/menu'
import { Tabs } from '@base-ui/react/tabs'
import { useState } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { BookCard } from '~/client/components/BookCard'
import { HighlightPopover } from '~/client/features/highlights/HighlightPopover'
import { NO_OWN_FONT, type OwnFontView } from '~/client/features/reader/own-font'
import { BottomBar } from '~/client/features/reader/PageNav'
import { DEFAULT_PREFS } from '~/client/features/reader/prefs'
import { ReaderSearch } from '~/client/features/reader/ReaderSearch'
import { SettingsPopover } from '~/client/features/reader/SettingsPopover'
import type { ShelfBook } from '~/shared/content/library'
import { chapterFixture } from '../../../fixtures/books'
import { useForcedColors } from '../../../support/client/forced-colors'
import { mount } from '../../../support/client/mount'
import { readerViewAt } from '../../../support/client/reader-view'
import { mountAt } from '../../../support/client/router'

vi.mock('~/server/functions', () => ({ searchInBook: vi.fn() }))

const style = (element: Element, pseudo?: string) => getComputedStyle(element, pseudo)

/** What a system colour keyword computes to with the current colours, read from an element painted with it. */
function systemColor(keyword: string): string {
  const probe = document.createElement('div')
  probe.style.backgroundColor = keyword
  document.body.append(probe)
  const color = style(probe).backgroundColor
  probe.remove()
  return color
}

function Settings({ ownFont = NO_OWN_FONT }: { ownFont?: OwnFontView }) {
  const [open, setOpen] = useState(true)
  const [prefs, setPrefs] = useState(DEFAULT_PREFS)
  return (
    <SettingsPopover
      tone="default"
      prefs={prefs}
      update={(patch) => setPrefs((current) => ({ ...current, ...patch }))}
      showPanel
      syncs={false}
      offersRecap={false}
      ownFont={ownFont}
      open={open}
      onOpenChange={setOpen}
      trigger={<button type="button">Settings</button>}
    />
  )
}

const themes = page.getByRole('dialog', { name: 'Reading settings' }).getByRole('radiogroup', { name: 'Theme' })
const tile = (name: string) => {
  const label = themes.getByRole('radio', { name }).element().closest('label')
  if (!label) throw new Error(`no tile for ${name}`)
  return label
}

/** Focuses the Light tile's radio, then moves to Sepia with the arrow key, as a reader at the keyboard would. */
async function focusSepiaFromTheKeyboard() {
  ;(themes.getByRole('radio', { name: 'Light' }).element() as HTMLInputElement).focus()
  await userEvent.keyboard('{ArrowRight}')
  await expect.element(themes.getByRole('radio', { name: 'Sepia' })).toHaveFocus()
}

async function mountBottomBar() {
  await page.viewport(1280, 800)
  const href = '/read/essays/history/2'
  const view = readerViewAt(chapterFixture, href)
  await mountAt(
    href,
    <BottomBar
      view={view}
      progression={view.book.direction}
      goTo={vi.fn()}
      onShare={vi.fn()}
      progressMode="page"
      wordsPerMinute={null}
      onProgressMode={vi.fn()}
    />,
  )
  await expect.element(page.getByRole('navigation', { name: 'Page navigation' })).toBeVisible()
}

const BOOK: ShelfBook = {
  slug: 'history',
  title: 'History',
  author: 'Ralph Waldo Emerson',
  order: 0,
  href: '/library/s/history',
  coverUrl: '',
  hasAudio: false,
  cover: { background: ['#000000', '#111111'], ink: '#ffffff', motif: 'arch' },
  image: null,
}

/** The classes Contents gives its tabs and the menus give their items, which only show state with colour. */
const TAB = 'border-b-2 border-transparent data-[active]:border-r-accent'
const MENU_ITEM = 'outline-none data-highlighted:bg-panel'

/** Tabs and a menu as Base UI renders them, with the app's classes, to check what the shared rules select. */
function TabsAndMenu() {
  return (
    <>
      <Tabs.Root defaultValue="contents">
        <Tabs.List>
          <Tabs.Tab value="contents" className={TAB}>
            Contents
          </Tabs.Tab>
          <Tabs.Tab value="highlights" className={TAB}>
            Highlights
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.Root>
      <Menu.Root defaultOpen>
        <Menu.Trigger>Sleep timer</Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner>
            <Menu.Popup aria-label="Sleep timer">
              <Menu.Item className={MENU_ITEM}>Off</Menu.Item>
              <Menu.Item className={MENU_ITEM}>In 15 minutes</Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </>
  )
}

/** A paragraph with a saved highlight and the read-aloud marks on its words, as the reader paints them. */
function markText(): HTMLElement {
  const paragraph = document.createElement('p')
  paragraph.textContent = 'Every mind is one mind.'
  document.body.append(paragraph)
  const range = new Range()
  range.selectNodeContents(paragraph)
  for (const name of ['hl-yellow', 'hl-yellow-underline', 'hl-yellow-strikethrough', 'ra-sentence', 'ra-word'])
    CSS.highlights.set(name, new Highlight(range))
  onTestFinished(() => {
    CSS.highlights.clear()
    paragraph.remove()
  })
  return paragraph
}

/**
 * How many pixels of a picture of `element` are each colour, as `rgb(…)`. Chromium paints every highlight on text whose
 * colours it forces as a block of Highlight, whatever its computed style says, so only the pixels tell.
 */
async function pixelsByColor(element: HTMLElement): Promise<Map<string, number>> {
  const picture = await page.screenshot({ element, save: false })
  const bytes = Uint8Array.from(atob(picture), (char) => char.charCodeAt(0))
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
  const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')
  if (!context) throw new Error('no canvas to read the picture with')
  context.drawImage(bitmap, 0, 0)
  const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height)
  const counts = new Map<string, number>()
  for (let i = 0; i < data.length; i += 4) {
    const color = `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`
    counts.set(color, (counts.get(color) ?? 0) + 1)
  }
  return counts
}

/** A system colour as it shows on the page, opaque: Chromium's emulated Highlight lets the Canvas under it through. */
function shownColor(keyword: string): string {
  const context = new OffscreenCanvas(1, 1).getContext('2d')
  if (!context) throw new Error('no canvas to mix the colour with')
  for (const color of [systemColor('Canvas'), systemColor(keyword)]) {
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
  }
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data
  return `rgb(${red}, ${green}, ${blue})`
}

/** A page's text under `root`'s attributes, with `names` painted on all of it, until the test finishes. */
function markedPage(names: readonly string[], root: 'data-highlight-root' | 'repo-md' = 'data-highlight-root') {
  const text = document.createElement('div')
  if (root === 'repo-md') text.className = root
  else text.setAttribute(root, '')
  text.innerHTML = '<p>Every <em>mind</em> is one mind.</p>'
  document.body.append(text)
  const range = new Range()
  range.selectNodeContents(text)
  for (const name of names) CSS.highlights.set(name, new Highlight(range))
  onTestFinished(() => {
    CSS.highlights.clear()
    text.remove()
  })
  return text
}

describe('with forced colours on', () => {
  beforeEach(async () => {
    await useForcedColors()
    expect(matchMedia('(forced-colors: active)').matches).toBe(true)
  })

  it('tells the chosen settings tile apart from the others', async () => {
    mount(<Settings />)
    await expect.element(themes.getByRole('radio', { name: 'Light' })).toBeChecked()
    expect(style(tile('Light')).backgroundColor).not.toBe(style(tile('Sepia')).backgroundColor)
    expect(style(tile('Light')).backgroundColor).toBe(systemColor('SelectedItem'))
  })

  it('outlines a settings tile focused from the keyboard', async () => {
    mount(<Settings />)
    await focusSepiaFromTheKeyboard()
    expect(style(tile('Sepia'))).toMatchObject({ outlineStyle: 'solid', outlineWidth: '2px' })
  })

  it('outlines the own font’s file button focused from the keyboard, though its input is out of sight', async () => {
    const font = { name: 'My Font', variable: false, italic: null }
    mount(<Settings ownFont={{ state: 'ready', font, revision: 1 }} />)
    const replace = page.getByLabelText('Replace')
    const tiles = page.getByRole('radiogroup', { name: 'Font', exact: true })
    /** Opening the settings moves the focus into them, which must be over before the test moves it. */
    const dialog = page.getByRole('dialog', { name: 'Reading settings' })
    await vi.waitFor(() => expect(dialog.element().contains(document.activeElement)).toBe(true))
    ;(tiles.getByRole('radio', { name: 'Literata' }).element() as HTMLInputElement).focus()
    await userEvent.keyboard('{Tab}')
    await expect.element(replace).toHaveFocus()
    const label = replace.element().closest('label')
    if (!label) throw new Error('no label around the input')
    expect(style(label)).toMatchObject({ outlineStyle: 'solid', outlineWidth: '2px' })
  })

  it('shows the current page dot apart from the others, and both apart from the page, and the progress made', async () => {
    await mountBottomBar()
    const dots = page.getByTestId('reader-page-dot').elements()
    const current = dots.find((dot) => dot.getAttribute('aria-current') === 'page')
    const other = dots.find((dot) => dot.getAttribute('aria-current') !== 'page')
    if (!current || !other) throw new Error('the bar shows no current page dot and another')
    /** The page is Canvas; the dots are the page's text colour, and the current one and the progress Highlight. */
    expect(style(current).backgroundColor).toBe(systemColor('Highlight'))
    expect(style(other).backgroundColor).toBe(systemColor('CanvasText'))
    expect(systemColor('Canvas')).not.toBe(systemColor('Highlight'))
    expect(systemColor('Canvas')).not.toBe(systemColor('CanvasText'))
    const fill = page.getByTestId('reader-progress').element().firstElementChild
    if (!fill) throw new Error('the progress bar has no fill')
    expect(style(fill).backgroundColor).toBe(systemColor('Highlight'))
  })

  it('outlines the reader’s search field focused from the keyboard, though it turns its outline off', async () => {
    await mountAt(
      '/read/essays/history',
      <ReaderSearch slug="essays" paged={false} onNavigate={vi.fn()}>
        <ol aria-label="Chapters" />
      </ReaderSearch>,
    )
    const field = page.getByTestId('reader-search')
    await userEvent.keyboard('{Tab}')
    await expect.element(field).toHaveFocus()
    expect(style(field.element())).toMatchObject({ outlineStyle: 'solid', outlineWidth: '2px' })
  })

  it('outlines a book card focused from the keyboard, though it turns its outline off', async () => {
    await mountAt('/library', <BookCard book={BOOK} />)
    const card = page.getByTestId('book-card')
    await userEvent.keyboard('{Tab}')
    await expect.element(card).toHaveFocus()
    expect(style(card.element())).toMatchObject({ outlineStyle: 'solid', outlineWidth: '2px' })
  })

  it('marks the open tab apart from the others', async () => {
    mount(<TabsAndMenu />)
    const open = page.getByRole('tab', { name: 'Contents' }).element()
    const closed = page.getByRole('tab', { name: 'Highlights' }).element()
    expect(style(open).borderBottomColor).toBe(systemColor('Highlight'))
    expect(style(closed).borderBottomColor).toBe(systemColor('Canvas'))
  })

  it('marks the highlighted menu item apart from the others', async () => {
    mount(<TabsAndMenu />)
    const item = page.getByRole('menuitem', { name: 'In 15 minutes' })
    await item.hover()
    await expect.element(item).toHaveAttribute('data-highlighted')
    expect(style(item.element()).backgroundColor).toBe(systemColor('Highlight'))
    expect(style(page.getByRole('menuitem', { name: 'Off' }).element()).backgroundColor).not.toBe(
      systemColor('Highlight'),
    )
  })

  it('paints saved highlights as Mark, and the read-aloud mark as Highlight', () => {
    const paragraph = markText()
    expect(style(paragraph, '::highlight(hl-yellow)').backgroundColor).toBe(systemColor('Mark'))
    expect(style(paragraph, '::highlight(ra-sentence)').backgroundColor).toBe(systemColor('Highlight'))
    expect(style(paragraph, '::highlight(ra-word)').backgroundColor).toBe(systemColor('Highlight'))
  })

  it.each(['data-highlight-root', 'repo-md'] as const)('shows a fill on the page as Mark, under %s', async (root) => {
    const pixels = await pixelsByColor(markedPage(['hl-yellow'], root))
    expect(pixels.get(shownColor('Mark')) ?? 0).toBeGreaterThan(500)
    expect(pixels.get(shownColor('Highlight')) ?? 0).toBe(0)
  })

  it.each(['underline', 'strikethrough'])(
    'shows a highlight’s %s on the page as a line, with no block behind it',
    async (name) => {
      const text = markedPage([`hl-yellow-${name}`])
      const lined = await pixelsByColor(text)
      expect(lined.get(shownColor('Highlight')) ?? 0).toBe(0)
      CSS.highlights.clear()
      const plain = await pixelsByColor(text)
      /** The line runs the width of the words, 2px deep: far more of the text's colour than the words alone. */
      const inTextColor = (pixels: Map<string, number>) => pixels.get(shownColor('CanvasText')) ?? 0
      expect(inTextColor(lined) - inTextColor(plain)).toBeGreaterThan(150)
    },
  )

  it('shows the sentence read aloud on the page in Highlight', async () => {
    const pixels = await pixelsByColor(markedPage(['ra-sentence']))
    expect(pixels.get(shownColor('Highlight')) ?? 0).toBeGreaterThan(500)
  })

  it('marks the open highlight in Highlight on an e-ink display too, not in the reader’s own black', () => {
    const root = document.documentElement
    root.dataset.readerEink = 'on'
    onTestFinished(() => {
      delete root.dataset.readerEink
    })
    const open = style(markedPage(['hl-yellow', 'hl-active']), '::highlight(hl-active)')
    expect(open.backgroundColor).toBe(systemColor('Highlight'))
    expect(open.color).toBe(systemColor('HighlightText'))
  })

  it('shows the popover’s sample of a fill on Mark to its edges, with no block of Canvas behind its letters', async () => {
    await mountAt(
      '/read/essays/history/2',
      <HighlightPopover
        item={{ key: 'h1', color: 'yellow', style: 'fill', note: null }}
        rect={new DOMRect(200, 200, 120, 20)}
        tone="default"
        onClose={vi.fn()}
        onColor={vi.fn()}
        onStyle={vi.fn()}
        onNote={vi.fn()}
        explainDisabled={false}
        onCopy={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    const fill = page.getByRole('radio', { name: 'Fill' })
    await expect.element(fill).toBeChecked()
    const sample = fill.element().nextElementSibling
    if (!(sample instanceof HTMLElement)) throw new Error('no sample beside Fill')
    const pixels = await pixelsByColor(sample)
    expect(pixels.get(shownColor('Mark')) ?? 0).toBeGreaterThan(300)
    /** Only the corners outside its rounded border are Canvas. */
    expect(pixels.get(shownColor('Canvas')) ?? 0).toBeLessThan(60)
    expect(style(sample).borderTopColor, 'chosen').toBe(systemColor('Highlight'))
  })

  it('keeps the page’s own text, links and lines in the system’s colours, though it forces none itself', () => {
    const text = markedPage([])
    text.className = 'prose-reader'
    text.innerHTML =
      '<details><summary>More</summary></details><button type="button" class="gloss">logos</button><p style="color: red">Plain <em>stressed</em> <a href="#x">a <b>link</b></a> <code>code</code></p><aside class="notes"><p>Note</p></aside>'
    const of = (selector: string) => {
      const element = text.querySelector(selector)
      if (!element) throw new Error(`no ${selector}`)
      return style(element)
    }
    for (const selector of ['p', 'em', 'code', 'aside p']) {
      expect(of(selector).color, selector).toBe(systemColor('CanvasText'))
      expect(of(selector).backgroundColor, selector).toBe('rgba(0, 0, 0, 0)')
    }
    for (const selector of ['a', 'a b', 'summary']) expect(of(selector).color, selector).toBe(systemColor('LinkText'))
    expect(of('button').color).toBe(systemColor('ButtonText'))
    expect(of('aside').borderTopColor).toBe(systemColor('CanvasText'))
  })

  it('shows a note in the text by its border, its buttons and a pressed tool, with no mark across it', async () => {
    const text = markedPage([])
    const strip = document.createElement('div')
    strip.dataset.highlightSkip = ''
    strip.dataset.inkStrip = ''
    strip.innerHTML =
      '<div class="border border-r-line bg-r-paper"><a href="#x">Open the note</a><button type="button">Write</button><button type="button" aria-pressed="true">Pen</button></div>'
    text.append(strip)
    const part = (selector: string) => {
      const element = strip.querySelector<HTMLElement>(selector)
      if (!element) throw new Error(`no ${selector}`)
      return element
    }
    expect(style(part('div')).borderTopColor).toBe(systemColor('CanvasText'))
    expect(style(part('a')).color).toBe(systemColor('LinkText'))
    expect(style(part('button')).color).toBe(systemColor('ButtonText'))
    expect(style(part('button')).backgroundColor).toBe(systemColor('Canvas'))
    expect(style(part('[aria-pressed]')).backgroundColor).toBe(systemColor('Highlight'))
    expect(style(part('[aria-pressed]')).color).toBe(systemColor('HighlightText'))
    const range = new Range()
    range.selectNodeContents(text)
    const plain = await pixelsByColor(strip)
    for (const name of ['hl-yellow', 'hl-note', 'hl-flash', 'ra-sentence', 'ra-word']) {
      CSS.highlights.clear()
      CSS.highlights.set(name, new Highlight(range))
      const marked = await pixelsByColor(strip)
      for (const color of ['Highlight', 'Mark'])
        expect([name, color, marked.get(shownColor(color)) ?? 0]).toEqual([
          name,
          color,
          plain.get(shownColor(color)) ?? 0,
        ])
    }
  })

  it.each([
    ['underline', 'underline'],
    ['strikethrough', 'line-through'],
  ])('draws a highlight’s %s as that line in the text’s colour, with no Mark behind it', (name, line) => {
    const painted = style(markText(), `::highlight(hl-yellow-${name})`)
    expect(painted.textDecorationLine).toBe(line)
    expect(painted.textDecorationColor).toBe(systemColor('CanvasText'))
    expect(painted.backgroundColor).not.toBe(systemColor('Mark'))
  })
})

describe('with forced colours off', () => {
  it('leaves the chosen tile in the theme’s accent, and the search field’s outline off', async () => {
    mount(<Settings />)
    await expect.element(themes.getByRole('radio', { name: 'Light' })).toBeChecked()
    /** The light theme's default accent, `--r-accent-default`. */
    expect(style(tile('Light')).backgroundColor).toBe('rgb(109, 40, 217)')
    await focusSepiaFromTheKeyboard()
    expect(style(tile('Sepia')).outlineStyle).toBe('none')
  })

  it('leaves highlights in their own colours', () => {
    const paragraph = markText()
    expect(style(paragraph, '::highlight(hl-yellow)').backgroundColor).not.toBe(systemColor('Mark'))
    /** The light theme's yellow line, `--r-hl-yellow-line`. */
    expect(style(paragraph, '::highlight(hl-yellow-underline)').textDecorationColor).toBe('rgb(176, 124, 0)')
  })
})
