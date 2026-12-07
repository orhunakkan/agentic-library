import '~/client/styles/app.css'
import { Menu } from '@base-ui/react/menu'
import { Tabs } from '@base-ui/react/tabs'
import { useState } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { BookCard } from '~/client/components/BookCard'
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

function Settings() {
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
  for (const name of ['hl-yellow', 'ra-sentence', 'ra-word']) CSS.highlights.set(name, new Highlight(range))
  onTestFinished(() => {
    CSS.highlights.clear()
    paragraph.remove()
  })
  return paragraph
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
  })
})
