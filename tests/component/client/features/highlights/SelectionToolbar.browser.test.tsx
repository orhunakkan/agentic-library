import { useCallback, useRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import { SelectionToolbar } from '~/client/features/highlights/SelectionToolbar'
import type { LookupTarget } from '~/client/features/lookup/lookup-answers'
import type { PageRoot } from '~/client/features/reader/Page'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'

const PHONE = { width: 390, height: 844 }
const DESKTOP = { width: 1280, height: 800 }
/** The toolbar's height and the gap it keeps from the selection and the screen's edges, as SelectionToolbar.tsx has them. */
const BAR_H = 40
const GAP = 8
const PAGE_PATH = '/read/essays/self-reliance'
const SENTENCE = 'Whoso would be a man must be a nonconformist.'
const WORD = 'nonconformist'
const ACTIONS = ['Highlight', 'Note', 'Ask about this', 'Explain', 'Look up', 'Read aloud from here']

/** A page of the book with the toolbar over it, the way the Reader mounts it, with its line `offsetTop` px down. */
function ReadingPage({
  offsetTop,
  align,
  onLookUp = vi.fn(),
  text = SENTENCE,
}: {
  offsetTop: number
  align: 'left' | 'center' | 'right'
  onLookUp?: (target: LookupTarget) => void
  /** The page's one paragraph. */
  text?: string
}) {
  const area = useRef<HTMLDivElement>(null)
  const rootOf = useCallback((node: Node): PageRoot | null => {
    const el = area.current
    return el?.contains(node) ? { el, path: PAGE_PATH } : null
  }, [])
  return (
    <>
      <div ref={area} style={{ margin: 0, paddingTop: offsetTop, textAlign: align }}>
        <p style={{ margin: 0 }}>{text}</p>
      </div>
      <SelectionToolbar
        area={area}
        rootOf={rootOf}
        highlighting
        onAsk={vi.fn()}
        onExplain={vi.fn()}
        explainDisabled={false}
        onHighlight={vi.fn()}
        onReadAloud={vi.fn()}
        lang="en"
        onLookUp={onLookUp}
      />
    </>
  )
}

/**
 * The toolbar has no role of its own: it's a strip of buttons, found by its test id. Each test also finds the buttons
 * in it by role and name.
 */
const toolbar = page.getByTestId('selection-toolbar')

/** Selects the word, as a reader would by dragging over it, and returns where the selection sits on screen. */
function selectWord(): DOMRect {
  const paragraph = document.querySelector('p')
  const text = paragraph?.firstChild
  if (!(text instanceof Text)) throw new Error('The page has no text to select')
  const start = SENTENCE.indexOf(WORD)
  const range = document.createRange()
  range.setStart(text, start)
  range.setEnd(text, start + WORD.length)
  const selection = document.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
  return range.getBoundingClientRect()
}

/**
 * Where the toolbar sits on screen. It places itself with an inline top, left and max-width, and is always `BAR_H` tall.
 * Browser tests don't load Tailwind, so its `fixed` class does nothing here: the box is read from those inline
 * values, which with the app's CSS are the toolbar's place on screen. `right` uses the max-width, the widest it can be.
 */
function toolbarBox() {
  const style = (toolbar.element() as HTMLElement).style
  const left = Number.parseFloat(style.left)
  const top = Number.parseFloat(style.top)
  const width = Number.parseFloat(style.maxWidth)
  return { left, top, width, right: left + width, bottom: top + BAR_H }
}

/** Says the screen is a touch screen, so `(pointer: coarse)` matches, as it does on a phone. */
function touchScreen() {
  const realMatchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const list = realMatchMedia(query)
    if (query === '(pointer: coarse)') Object.defineProperty(list, 'matches', { value: true })
    return list
  })
}

async function expectEveryAction() {
  for (const name of ACTIONS) await expect.element(toolbar.getByRole('button', { name, exact: true })).toBeVisible()
}

/** Puts a note's strip in the page's paragraph, as one is in a list's item, after its text. */
function addStrip() {
  const strip = document.createElement('div')
  strip.dataset.highlightSkip = ''
  strip.dataset.inkStrip = ''
  strip.textContent = ' Open the note'
  document.querySelector('p')?.append(strip)
}

function expectOnScreen(box: ReturnType<typeof toolbarBox>) {
  expect(box.left).toBeGreaterThanOrEqual(GAP)
  expect(box.right).toBeLessThanOrEqual(window.innerWidth - GAP)
  expect(box.top).toBeGreaterThanOrEqual(GAP)
  expect(box.bottom).toBeLessThanOrEqual(window.innerHeight - GAP)
}

describe('SelectionToolbar at desktop width', () => {
  it('opens above a selection made with a mouse, wide enough for every label, and inside the screen', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    mount(<ReadingPage offsetTop={400} align="right" />)
    const selected = selectWord()
    await expect.element(toolbar).toBeInTheDocument()
    await expectEveryAction()
    const box = toolbarBox()
    /** Room for all six labels: 660px for a passage with Read aloud, and 110px more for Look up. */
    expect(box.width).toBe(770)
    expect(box.bottom).toBeLessThanOrEqual(selected.top)
    expectOnScreen(box)
  })
})

describe('SelectionToolbar, accessibility', () => {
  it('has no accessibility problems with the toolbar open', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    mount(<ReadingPage offsetTop={400} align="left" />)
    selectWord()
    await expectEveryAction()
    await expectNoAxeViolations(document.body)
  })
})

describe('SelectionToolbar’s Look up', () => {
  it('hands over the word, its sentence and the path of the page it is on', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    const onLookUp = vi.fn<(target: LookupTarget) => void>()
    mount(<ReadingPage offsetTop={400} align="left" onLookUp={onLookUp} />)
    selectWord()
    await toolbar.getByRole('button', { name: 'Look up' }).click()
    expect(onLookUp).toHaveBeenCalledWith({
      kind: 'term',
      text: WORD,
      term: WORD,
      context: SENTENCE,
      path: PAGE_PATH,
      rect: expect.any(DOMRect),
    })
  })

  it('leaves a note shown in the text out of the word’s sentence', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    /** A list's item with no full stop, so nothing but the strip's own element ends the sentence. */
    const item = SENTENCE.slice(0, -1)
    const onLookUp = vi.fn<(target: LookupTarget) => void>()
    mount(<ReadingPage offsetTop={400} align="left" onLookUp={onLookUp} text={item} />)
    addStrip()
    selectWord()
    await toolbar.getByRole('button', { name: 'Look up' }).click()
    expect(onLookUp).toHaveBeenCalledWith(expect.objectContaining({ context: item }))
  })

  it('leaves the readings of furigana out of the word’s sentence', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    const onLookUp = vi.fn<(target: LookupTarget) => void>()
    mount(<ReadingPage offsetTop={400} align="left" onLookUp={onLookUp} />)
    const before = document.createElement('span')
    before.innerHTML = '<ruby>漢字<rt data-highlight-skip>かんじ</rt></ruby> '
    document.querySelector('p')?.prepend(before)
    const text = document.querySelector('p')?.lastChild
    if (!(text instanceof Text)) throw new Error('The page has no text to select')
    const start = SENTENCE.indexOf(WORD)
    document.getSelection()?.setBaseAndExtent(text, start, text, start + WORD.length)
    await toolbar.getByRole('button', { name: 'Look up' }).click()
    expect(onLookUp).toHaveBeenCalledWith(expect.objectContaining({ text: WORD, context: `漢字 ${SENTENCE}` }))
  })
})

describe('SelectionToolbar’s Translate', () => {
  /** Selects the whole paragraph, as a reader would by dragging from its first word to its last. */
  function selectParagraph() {
    const paragraph = document.querySelector('p')
    if (!paragraph) throw new Error('The page has no paragraph to select')
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }

  it('offers Translate for a selection of 3,000 characters, and hands the passage over', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    const onLookUp = vi.fn<(target: LookupTarget) => void>()
    const passage = `${SENTENCE} `.repeat(Math.ceil(3000 / (SENTENCE.length + 1))).slice(0, 3000)
    mount(<ReadingPage offsetTop={400} align="left" onLookUp={onLookUp} text={passage} />)
    selectParagraph()
    await toolbar.getByRole('button', { name: 'Translate' }).click()
    expect(onLookUp).toHaveBeenCalledWith(expect.objectContaining({ kind: 'passage', text: passage }))
  })
})

describe('SelectionToolbar at phone width', () => {
  it('narrows to the screen less 8px each side, and keeps every action', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    mount(<ReadingPage offsetTop={400} align="center" />)
    selectWord()
    await expect.element(toolbar).toBeInTheDocument()
    await expectEveryAction()
    const box = toolbarBox()
    expect(box.width).toBe(PHONE.width - 2 * GAP)
    expect(box.left).toBe(GAP)
    expectOnScreen(box)
  })

  it('opens below a selection made by touch, clear of the menu the phone shows above it', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    touchScreen()
    mount(<ReadingPage offsetTop={400} align="center" />)
    const selected = selectWord()
    await expect.element(toolbar).toBeInTheDocument()
    const box = toolbarBox()
    expect(box.top).toBeGreaterThanOrEqual(selected.bottom + GAP)
    expectOnScreen(box)
  })

  it('opens above a touch selection at the foot of the screen, so it never falls off the bottom', async () => {
    await page.viewport(PHONE.width, PHONE.height)
    touchScreen()
    mount(<ReadingPage offsetTop={PHONE.height - 40} align="center" />)
    const selected = selectWord()
    expect(selected.bottom).toBeLessThanOrEqual(PHONE.height)
    await expect.element(toolbar).toBeInTheDocument()
    const box = toolbarBox()
    expect(box.bottom).toBeLessThanOrEqual(selected.top)
    expectOnScreen(box)
  })
})

describe('SelectionToolbar when the window changes size', () => {
  it('narrows to fit when a desktop window shrinks to phone width with a selection open', async () => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    mount(<ReadingPage offsetTop={400} align="center" />)
    selectWord()
    await expect.element(toolbar).toBeInTheDocument()
    expect(toolbarBox().width).toBe(770)
    await page.viewport(PHONE.width, PHONE.height)
    await expect.poll(() => toolbarBox().width).toBe(PHONE.width - 2 * GAP)
    expectOnScreen(toolbarBox())
  })
})

/** A page with the toolbar over it, offering read-along listening and Explain as `explainBusy` leaves it. */
function TextPage({ text, explainBusy, narrated }: { text: string; explainBusy: boolean; narrated: boolean }) {
  const area = useRef<HTMLDivElement>(null)
  const rootOf = useCallback((node: Node): PageRoot | null => {
    const el = area.current
    return el?.contains(node) ? { el, path: PAGE_PATH } : null
  }, [])
  return (
    <>
      <div ref={area}>
        <p>{text}</p>
      </div>
      <SelectionToolbar
        area={area}
        rootOf={rootOf}
        highlighting
        onAsk={vi.fn()}
        onExplain={vi.fn()}
        explainDisabled={explainBusy}
        onHighlight={vi.fn()}
        onReadAloud={vi.fn()}
        listensAt={() => narrated}
        onListen={vi.fn()}
        lang="en"
        onLookUp={vi.fn()}
      />
    </>
  )
}

/** Selects the first `length` characters of the page's paragraph. */
function selectStart(length: number) {
  const text = document.querySelector('p')?.firstChild
  if (!(text instanceof Text)) throw new Error('The page has no text to select')
  const range = document.createRange()
  range.setStart(text, 0)
  range.setEnd(text, length)
  document.getSelection()?.removeAllRanges()
  document.getSelection()?.addRange(range)
}

/** Every state the toolbar shows, for its text in English and in the pseudo-locale: the words it offers, on a wide screen. */
const TOOLBAR_STATES: [string, { text: string; length: number; explainBusy: boolean; narrated: boolean }][] = [
  ['a word', { text: SENTENCE, length: 'Whoso'.length, explainBusy: false, narrated: false }],
  [
    'a sentence on a narrated page, while an answer is under way',
    { text: SENTENCE, length: SENTENCE.length, explainBusy: true, narrated: true },
  ],
  [
    'a passage too long to highlight',
    { text: `${SENTENCE} `.repeat(100), length: 4_500, explainBusy: false, narrated: false },
  ],
]

describe('the selection toolbar’s text', () => {
  it.each(TOOLBAR_STATES)('reads in English as it did before translation: %s', async (_name, state) => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    mount(<TextPage {...state} />)
    selectStart(state.length)
    await expect.element(toolbar).toBeInTheDocument()
    expect(visibleText(toolbar.element() as HTMLElement)).toMatchSnapshot()
  })

  it.each(TOOLBAR_STATES)('leaves no English in the pseudo-locale: %s', async (_name, state) => {
    await page.viewport(DESKTOP.width, DESKTOP.height)
    mount(<TextPage {...state} />, { locale: 'en-XA' })
    selectStart(state.length)
    await expect.element(toolbar).toBeInTheDocument()
    expect(untranslatedWords(visibleText(toolbar.element() as HTMLElement))).toEqual([])
  })
})
