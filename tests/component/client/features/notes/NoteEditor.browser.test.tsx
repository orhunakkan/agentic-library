import { Activity, createRef, useState } from 'react'
import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import {
  type NoteAttachment,
  NoteEditor,
  type NoteEditorHandle,
  type StripOptions,
  stoppedText,
} from '~/client/features/notes/NoteEditor'
import { noteName } from '~/client/features/notes/note-dates'
import type { NoteProblem } from '~/client/features/notes/notes-client'
import type { PageText } from '~/shared/notes/ai-contract'
import type { EditorNote, NoteLinkView } from '~/shared/notes/contract'
import type { NotePage, Stroke } from '~/shared/notes/format'
import { MAX_STROKES_PER_PAGE } from '~/shared/notes/limits'
import { inkShade, pageShades } from '~/shared/notes/palette'
import { json } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { catchDownloads } from '../../../../support/client/downloads'
import { type TestLocale, testI18n, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'
import { timesAsIso } from '../../../../support/client/text-states'

const notePage = page.getByRole('img', { name: 'Page 1 of 1' })
/** Page `n` of a note of `total` pages, mounted near the viewport. */
const pageOf = (n: number, total: number) => page.getByRole('img', { name: `Page ${n} of ${total}`, exact: true })
const addPageButton = page.getByTestId('note-add-page')
const saveStatus = page.getByRole('status', { name: 'Save status' })

const NOTE_ID = '6f1c0000-0000-4000-8000-0000000000aa'
const PAGE_ID = '6f1c0000-0000-4000-8000-0000000000bb'

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('No answer was set up'))
})

/** Answers a note's create as the server does, with the id the editor chose for it. */
const answerCreated = async (_path: RequestInfo | URL, init?: RequestInit) =>
  json(201, { id: JSON.parse(String(init?.body)).id, revision: 1, existed: false })

/** A request whose answer never comes back, as when the connection drops. */
const connectionLost = async () => {
  throw new TypeError('Network connection lost')
}

/** The path and parsed body of each request the editor sent, in order. */
const sent = () =>
  fetchSpy.mock.calls.map(([path, init]) => ({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined }))

const STORED: EditorNote = {
  id: NOTE_ID,
  title: 'Ideas',
  pages: [
    {
      id: PAGE_ID,
      page: {
        version: 1,
        strokes: [
          { tool: 'pen', color: 'ink', width: 'bold', points: [300, 300, 50, 900, 300, 50] },
          { tool: 'pen', color: 'blue', width: 'bold', points: [300, 900, 50, 900, 900, 50] },
        ],
      },
    },
  ],
  revision: 3,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-29T10:00:00.000Z',
  link: null,
  texts: [],
}

/**
 * Opens the editor on a new note, attached where `attach` says, or on `note`, and hands back what it calls when a note
 * is made or reloaded.
 */
async function openEditor(note: EditorNote | null = null, attach: NoteAttachment | null = null) {
  const onCreated = vi.fn<(id: string) => void>()
  const onReload = vi.fn<(id: string) => void>()
  const router = await mountAt(
    note ? `/account/notes/${note.id}` : '/account/notes/new',
    <NoteEditor note={note} attach={attach} pageColor="auto" onCreated={onCreated} onReload={onReload} />,
    { viewer: { username: 'ada' } },
  )
  await expect.element(page.getByTestId('note-page').first()).toBeVisible()
  return { onCreated, onReload, router }
}

/** Sends one pointer event to the page at a point given as a fraction of its width and height. */
function pointerAt(
  type: string,
  pointerType: string,
  across: number,
  down: number,
  extra: PointerEventInit = {},
  on = notePage,
) {
  const target = on.element()
  const rect = target.getBoundingClientRect()
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: pointerType === 'mouse' ? 1 : 7,
    pointerType,
    isPrimary: true,
    button: type === 'pointermove' ? -1 : 0,
    pressure: 0.6,
    clientX: rect.left + rect.width * across,
    clientY: rect.top + rect.height * down,
    ...extra,
  })
  target.dispatchEvent(event)
  return event
}

/** Draws a short line across the page with one pointer, from `from` to `to` (fractions of the page). */
function drawLine(pointerType: string, from: [number, number], to: [number, number], on = notePage) {
  pointerAt('pointerdown', pointerType, ...from, {}, on)
  for (let step = 1; step <= 5; step++) {
    const fraction = step / 5
    pointerAt(
      'pointermove',
      pointerType,
      from[0] + (to[0] - from[0]) * fraction,
      from[1] + (to[1] - from[1]) * fraction,
      {},
      on,
    )
  }
  pointerAt('pointerup', pointerType, ...to, {}, on)
}

/** A stored note of `count` pages, each with an id of its own and `strokes` on it. */
function noteOfPages(count: number, strokes: Stroke[] = []): EditorNote {
  const pages = Array.from({ length: count }, (_, i) => ({
    id: `6f1c0000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    page: { version: 1 as const, strokes },
  }))
  return { ...STORED, pages }
}

/** A page at its point limit: 100 strokes of 2,000 points. */
const FULL_PAGE: NotePage = {
  version: 1,
  strokes: Array.from({ length: 100 }, (_, i) => ({
    tool: 'pen' as const,
    color: 'ink' as const,
    width: 'fine' as const,
    points: Array.from({ length: 2000 }, (_, j) => [j % 2000, 20 + i * 29, 50]).flat(),
  })),
}

/** The colour of the base canvas at a point given as a fraction of the page. */
function pixelAt(across: number, down: number): [number, number, number] {
  const canvas = notePage.element().querySelector('canvas') as HTMLCanvasElement
  const context = canvas.getContext('2d') as CanvasRenderingContext2D
  const [red = 0, green = 0, blue = 0] = context.getImageData(
    Math.round(canvas.width * across),
    Math.round(canvas.height * down),
    1,
    1,
  ).data
  return [red, green, blue]
}

const hex = (rgb: [number, number, number]) =>
  `#${rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`

/** Sends a touchstart whose one touch reports `touchType`, as iPadOS Safari does, or none, as Chrome does; returns it. */
function touchStart(touchType?: 'stylus' | 'direct') {
  const target = notePage.element()
  const event = new TouchEvent('touchstart', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'changedTouches', { value: [touchType ? { touchType } : {}] })
  target.dispatchEvent(event)
  return event
}

/** Lets a test hide the editor and show it again. */
interface VisibilityControls {
  show?: (visible: boolean) => void
}

/** Activity runs the editor's effect cleanups when hidden and its effects again when shown, keeping its state. */
function HideAndShow({ controls }: { controls: VisibilityControls }) {
  const [visible, setVisible] = useState(true)
  controls.show = setVisible
  return (
    <Activity mode={visible ? 'visible' : 'hidden'}>
      <NoteEditor note={STORED} pageColor="auto" onCreated={() => {}} onReload={() => {}} />
    </Activity>
  )
}

describe('NoteEditor', () => {
  it('shows an A4 page, as tall as A4 is for its width', async () => {
    await openEditor()
    const rect = notePage.element().getBoundingClientRect()
    expect(rect.height / rect.width).toBeCloseTo(297 / 210, 2)
    await expect.element(notePage).toHaveAttribute('data-strokes', '0')
  })

  it('draws a stroke with a pen', async () => {
    await openEditor()
    const before = pixelAt(0.3, 0.2)
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await expect.poll(() => pixelAt(0.3, 0.2)).not.toEqual(before)
  })

  it('draws a stroke with a mouse', async () => {
    await openEditor()
    drawLine('mouse', [0.2, 0.5], [0.6, 0.5])
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
  })

  it("doesn't draw with a touch, so a finger or a palm leaves no mark", async () => {
    await openEditor()
    const before = pixelAt(0.3, 0.3)
    drawLine('touch', [0.2, 0.3], [0.4, 0.3])
    await expect.element(notePage).toHaveAttribute('data-strokes', '0')
    expect(pixelAt(0.3, 0.3)).toEqual(before)
  })

  it("doesn't draw with a mouse's right button", async () => {
    await openEditor()
    pointerAt('pointerdown', 'mouse', 0.2, 0.2, { button: 2 })
    pointerAt('pointerup', 'mouse', 0.3, 0.2, { button: 2 })
    await expect.element(notePage).toHaveAttribute('data-strokes', '0')
  })

  it("cancels a pen's pointerdown and a stylus touch, so the Pencil doesn't scroll, and leaves a finger's touch alone", async () => {
    await openEditor()
    expect(touchStart('stylus').defaultPrevented).toBe(true)
    expect(touchStart('direct').defaultPrevented).toBe(false)
    expect(pointerAt('pointerdown', 'pen', 0.5, 0.5).defaultPrevented).toBe(true)
    pointerAt('pointerup', 'pen', 0.5, 0.5)
    expect(pointerAt('pointerdown', 'touch', 0.5, 0.5).defaultPrevented).toBe(false)
  })

  it('cancels the touch of a pen on Android, which only the pointerdown before it tells from a finger’s', async () => {
    await openEditor()
    pointerAt('pointerdown', 'pen', 0.5, 0.5)
    expect(touchStart().defaultPrevented).toBe(true)
    pointerAt('pointerup', 'pen', 0.5, 0.5)
    pointerAt('pointerdown', 'touch', 0.5, 0.5)
    expect(touchStart().defaultPrevented).toBe(false)
  })

  it('turns off text selection and the long-press callout on the page', async () => {
    await openEditor()
    const style = getComputedStyle(notePage.element())
    expect(style.userSelect).toBe('none')
    expect(style.touchAction).toBe('pan-x pan-y')
  })

  it('ends a stroke when the pointer is cancelled, keeping what was drawn', async () => {
    await openEditor()
    pointerAt('pointerdown', 'pen', 0.1, 0.1)
    pointerAt('pointermove', 'pen', 0.15, 0.1)
    pointerAt('pointercancel', 'pen', 0.15, 0.1)
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
  })

  it('draws each new stroke in the tool, colour and width chosen in the toolbar', async () => {
    await openEditor()
    await page.getByRole('button', { name: 'Red', exact: true }).click()
    await page.getByRole('button', { name: 'Bold', exact: true }).click()
    drawLine('pen', [0.2, 0.4], [0.6, 0.4])
    await expect.poll(() => hex(pixelAt(0.4, 0.4))).toBe(inkShade({ tool: 'pen', color: 'red' }, 'light'))
  })

  it('draws the highlighter under the pen, even when it is drawn after', async () => {
    await openEditor()
    await page.getByRole('button', { name: 'Blue', exact: true }).click()
    await page.getByRole('button', { name: 'Bold', exact: true }).click()
    drawLine('pen', [0.5, 0.3], [0.5, 0.5])
    await page.getByRole('button', { name: 'Highlighter', exact: true }).click()
    drawLine('pen', [0.3, 0.4], [0.7, 0.4])
    await expect.element(notePage).toHaveAttribute('data-strokes', '2')
    await expect.poll(() => hex(pixelAt(0.5, 0.4))).toBe(inkShade({ tool: 'pen', color: 'blue' }, 'light'))
    expect(hex(pixelAt(0.4, 0.4))).not.toBe(hex(pixelAt(0.4, 0.6)))
  })

  it('erases a stroke the eraser crosses, and undo brings it back and redo removes it again', async () => {
    await openEditor()
    const undoButton = page.getByRole('button', { name: 'Undo', exact: true })
    const redoButton = page.getByRole('button', { name: 'Redo', exact: true })
    await expect.element(undoButton).toBeDisabled()
    await expect.element(redoButton).toBeDisabled()
    const blank = pixelAt(0.4, 0.4)
    await page.getByRole('button', { name: 'Bold', exact: true }).click()
    drawLine('pen', [0.2, 0.4], [0.6, 0.4])
    drawLine('pen', [0.2, 0.7], [0.6, 0.7])
    await expect.element(notePage).toHaveAttribute('data-strokes', '2')
    const inked = pixelAt(0.4, 0.4)
    expect(inked).not.toEqual(blank)

    await page.getByRole('button', { name: 'Eraser', exact: true }).click()
    await expect
      .element(page.getByRole('button', { name: 'Eraser', exact: true }))
      .toHaveAttribute('aria-pressed', 'true')
    drawLine('mouse', [0.4, 0.3], [0.4, 0.5])
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await expect.poll(() => pixelAt(0.4, 0.4)).toEqual(blank)
    expect(pixelAt(0.4, 0.7)).not.toEqual(blank)

    await undoButton.click()
    await expect.element(notePage).toHaveAttribute('data-strokes', '2')
    await expect.poll(() => pixelAt(0.4, 0.4)).toEqual(inked)
    await expect.element(redoButton).toBeEnabled()
    await redoButton.click()
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await expect.poll(() => pixelAt(0.4, 0.4)).toEqual(blank)
    await expect.element(redoButton).toBeDisabled()
  })

  it("doesn't let a touch erase", async () => {
    await openEditor()
    drawLine('pen', [0.2, 0.4], [0.6, 0.4])
    await page.getByRole('button', { name: 'Eraser', exact: true }).click()
    drawLine('touch', [0.4, 0.3], [0.4, 0.5])
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
  })

  it('opens a stored note with its strokes', async () => {
    await openEditor(STORED)
    await expect.element(notePage).toHaveAttribute('data-strokes', '2')
    await expect.poll(() => hex(pixelAt(600 / 2100, 300 / 2970))).toBe(inkShade({ tool: 'pen', color: 'ink' }, 'light'))
  })

  it('makes the note with its first stroke a second later, then sends the ink, and hands over its id', async () => {
    const { onCreated } = await openEditor()
    fetchSpy.mockImplementationOnce(answerCreated).mockImplementationOnce(async () => json(200, { revision: 2 }))
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    await expect.element(saveStatus).toHaveTextContent('Saving…')
    expect(fetchSpy).not.toHaveBeenCalled()
    await expect.element(saveStatus).toHaveTextContent('Saved')
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    const [created, ink] = sent()
    const id = created?.body.id
    const pageId = created?.body.pages[0].id
    /** The create names the pages and holds no ink, so it can't outgrow the request limit; the ink goes a page at a time. */
    expect(created).toEqual({
      path: '/account/notes',
      body: {
        id: expect.stringMatching(uuid),
        pages: [{ id: expect.stringMatching(uuid), page: { version: 1, strokes: [] } }],
      },
    })
    expect(pageId).not.toBe(id)
    expect(ink).toMatchObject({ path: `/account/notes/${id}`, body: { pageId, revision: 1 } })
    expect(ink?.body.page.strokes).toHaveLength(1)
    expect(onCreated).toHaveBeenCalledWith(id)
  })

  it('sends the ink of a new note one page per request after the create, never all of it in one', async () => {
    await openEditor()
    fetchSpy
      .mockImplementationOnce(answerCreated)
      .mockImplementationOnce(async () => json(200, { revision: 2 }))
      .mockImplementationOnce(async () => json(200, { revision: 3 }))
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    await addPageButton.click()
    const second = pageOf(2, 2)
    await expect.element(second).toBeVisible()
    drawLine('pen', [0.2, 0.3], [0.4, 0.3], second)
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    const [created, first, other] = sent()
    expect(created?.body.pages.map((entry: { page: NotePage }) => entry.page.strokes)).toEqual([[], []])
    expect([first?.body.pageId, other?.body.pageId]).toEqual(
      created?.body.pages.map((entry: { id: string }) => entry.id),
    )
    expect([first?.body.revision, other?.body.revision]).toEqual([1, 2])
  })

  it("stores nothing for a new note that hasn't been drawn on", async () => {
    await openEditor()
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(saveStatus.element().textContent).toBe('')
  })

  it('saves a later stroke on the revision the note was at', async () => {
    await openEditor(STORED)
    fetchSpy.mockResolvedValueOnce(json(200, { revision: 4 })).mockResolvedValueOnce(json(200, { revision: 5 }))
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    await expect.element(saveStatus).toHaveTextContent('Saved')
    drawLine('pen', [0.2, 0.6], [0.4, 0.6])
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(2)
    const [first, second] = sent()
    expect(first).toMatchObject({ path: `/account/notes/${NOTE_ID}`, body: { pageId: PAGE_ID, revision: 3 } })
    expect(first?.body.page.strokes).toHaveLength(3)
    expect(second).toMatchObject({ path: `/account/notes/${NOTE_ID}`, body: { pageId: PAGE_ID, revision: 4 } })
    expect(second?.body.page.strokes).toHaveLength(4)
  })

  it('saves an erase, an undo and a redo like a stroke', async () => {
    await openEditor(STORED)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    await page.getByRole('button', { name: 'Eraser', exact: true }).click()
    drawLine('mouse', [0.2, 0.05], [0.2, 0.15])
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(1)
    expect(sent()[0]?.body.page.strokes).toHaveLength(1)
  })

  it('says when a save failed and tries it again', async () => {
    await openEditor(STORED)
    fetchSpy
      .mockResolvedValueOnce(json(500, { error: 'failed' }))
      .mockResolvedValueOnce(
        json(200, { title: 'Ideas', pages: STORED.pages, revision: 3, updatedAt: '2026-11-30T10:00:00.000Z' }),
      )
      .mockResolvedValueOnce(json(200, { revision: 4 }))
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    await expect.element(saveStatus).toHaveTextContent('Couldn’t save, retrying')
    await expect.element(saveStatus, { timeout: 4000 }).toHaveTextContent('Saved')
    /** A failure may come after the server stored the save, so the note is read back before it is sent again. */
    expect(sent().map((request) => request.path)).toEqual([
      `/account/notes/${NOTE_ID}`,
      `/account/notes/${NOTE_ID}/page`,
      `/account/notes/${NOTE_ID}`,
    ])
  })

  it('stops saving on a 409 and offers to reload the note instead of overwriting it', async () => {
    const { onReload } = await openEditor(STORED)
    fetchSpy.mockResolvedValueOnce(json(409, { error: 'conflict' }))
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    const conflict = page.getByRole('alert')
    await expect.element(conflict, { timeout: 3000 }).toBeVisible()
    expect(conflict.element().textContent).toContain('changed in another tab or on another device')
    drawLine('pen', [0.2, 0.6], [0.4, 0.6])
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    await conflict.getByRole('button', { name: 'Reload the note' }).click()
    expect(onReload).toHaveBeenCalledWith(NOTE_ID)
  })

  it('saves at once when the page is hidden', async () => {
    await openEditor(STORED)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    try {
      document.dispatchEvent(new Event('visibilitychange'))
    } finally {
      Reflect.deleteProperty(document, 'visibilityState')
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('asks before leaving with a change not yet saved, and stays when the reader says no', async () => {
    const { router } = await openEditor(STORED)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    /** A navigation the blocker holds never settles, so it isn't awaited. */
    void router.navigate({ to: '/library' })
    await expect.poll(() => confirm.mock.calls.length).toBe(1)
    expect(router.state.location.pathname).toBe(`/account/notes/${NOTE_ID}`)
  })

  it('leaves without asking once everything is saved', async () => {
    const { router } = await openEditor(STORED)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    await expect.element(saveStatus).toHaveTextContent('Saved')
    await router.navigate({ to: '/library' })
    expect(confirm).not.toHaveBeenCalled()
    expect(router.state.location.pathname).toBe('/library')
  })

  it('still saves after React hid the editor and showed it again, keeping its state', async () => {
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    const controls: VisibilityControls = {}
    await mountAt(`/account/notes/${NOTE_ID}`, <HideAndShow controls={controls} />, { viewer: { username: 'ada' } })
    await expect.element(notePage).toBeVisible()
    controls.show?.(false)
    await expect.poll(() => notePage.query()).toBeNull()
    controls.show?.(true)
    await expect.element(notePage).toBeVisible()
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('renames the note in place, and shows the day it was made once the title is cleared', async () => {
    await openEditor(STORED)
    fetchSpy.mockImplementation(async () => json(200, { revision: 3 }))
    await page.getByRole('button', { name: 'Rename note' }).click()
    const title = page.getByRole('textbox', { name: 'Title' })
    await expect.element(title).toHaveValue('Ideas')
    await title.fill('Plans for the garden')
    await page.getByRole('button', { name: 'Save title' }).click()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Plans for the garden' })).toBeVisible()
    expect(sent()).toEqual([{ path: `/account/notes/${NOTE_ID}`, body: { title: 'Plans for the garden' } }])

    await page.getByRole('button', { name: 'Rename note' }).click()
    await page.getByRole('textbox', { name: 'Title' }).fill('')
    await userEvent.keyboard('{Enter}')
    const day = new Date(STORED.createdAt).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    await expect.element(page.getByRole('heading', { level: 1, name: day })).toBeVisible()
    expect(sent()[1]).toEqual({ path: `/account/notes/${NOTE_ID}`, body: { title: null } })
  })

  it('keeps the title as it was when renaming is cancelled, or refused until it is tried again', async () => {
    await openEditor(STORED)
    await page.getByRole('button', { name: 'Rename note' }).click()
    await page.getByRole('textbox', { name: 'Title' }).fill('Never mind')
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByRole('heading', { level: 1, name: 'Ideas' })).toBeVisible()
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockResolvedValueOnce(json(500, { error: 'failed' }))
    await page.getByRole('button', { name: 'Rename note' }).click()
    await page.getByRole('textbox', { name: 'Title' }).fill('Lost')
    await page.getByRole('button', { name: 'Save title' }).click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(page.getByRole('alert').element().textContent).toContain('couldn’t be renamed')
    /** The field stays open with what was typed, to try again or cancel. */
    await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveValue('Lost')
    await page.getByRole('button', { name: 'Cancel renaming' }).click()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Ideas' })).toBeVisible()
  })

  it('takes no more than 100 characters in a title', async () => {
    await openEditor(STORED)
    await page.getByRole('button', { name: 'Rename note' }).click()
    await expect.element(page.getByRole('textbox', { name: 'Title' })).toHaveAttribute('maxlength', '100')
  })

  it('sends a title given before the first stroke with the new note', async () => {
    await openEditor()
    fetchSpy
      .mockResolvedValueOnce(json(201, { id: NOTE_ID, revision: 1, existed: false }))
      .mockResolvedValueOnce(json(200, { revision: 2 }))
    await page.getByRole('button', { name: 'Rename note' }).click()
    await page.getByRole('textbox', { name: 'Title' }).fill('First thoughts')
    await page.getByRole('button', { name: 'Save title' }).click()
    await expect.element(page.getByRole('heading', { level: 1, name: 'First thoughts' })).toBeVisible()
    expect(fetchSpy).not.toHaveBeenCalled()
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    expect(sent()[0]?.body).toMatchObject({ title: 'First thoughts' })
  })

  it('deletes the note after asking, and goes back to the list; cancelling deletes nothing', async () => {
    const { router } = await openEditor(STORED)
    await page.getByRole('button', { name: 'Delete note' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete this note?' })
    await expect.element(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 204 }))
    await page.getByRole('button', { name: 'Delete note' }).click()
    await page.getByRole('dialog', { name: 'Delete this note?' }).getByRole('button', { name: 'Delete' }).click()
    await expect.poll(() => router.state.location.pathname).toBe('/account/notes')
    expect(sent()).toEqual([{ path: `/account/notes/${NOTE_ID}/delete`, body: undefined }])
  })

  it('offers no delete for a new note that was never stored', async () => {
    await openEditor()
    expect(page.getByRole('button', { name: 'Delete note' }).query()).toBeNull()
  })

  it('draws the page in the colour chosen at once, and saves the choice to the account', async () => {
    document.documentElement.classList.add('dark')
    try {
      await openEditor(STORED)
      fetchSpy.mockImplementation(async () => new Response(null, { status: 204 }))
      const colors = page.getByRole('group', { name: 'Page colour' })
      await expect.element(colors.getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true')
      await expect.poll(() => hex(pixelAt(0.99, 0.99))).toBe(pageShades('dark').paper)
      await colors.getByRole('button', { name: 'Light' }).click()
      await expect.element(colors.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true')
      await expect.poll(() => hex(pixelAt(0.99, 0.99))).toBe(pageShades('light').paper)
      expect(sent()).toEqual([{ path: '/account/notes/page-color', body: { color: 'light' } }])
    } finally {
      document.documentElement.classList.remove('dark')
    }
  })

  it('follows the site theme on Auto, redrawing the page when it changes', async () => {
    await openEditor(STORED)
    await expect.poll(() => hex(pixelAt(0.99, 0.99))).toBe(pageShades('light').paper)
    document.documentElement.classList.add('dark')
    try {
      await expect.poll(() => hex(pixelAt(0.99, 0.99))).toBe(pageShades('dark').paper)
    } finally {
      document.documentElement.classList.remove('dark')
    }
  })

  it('explains the limit when a new note is refused for being past the 1,000 an account keeps', async () => {
    await openEditor()
    fetchSpy.mockImplementation(async () => json(409, { error: 'quota', scope: 'notes', max: 1000 }))
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    const alert = page.getByRole('alert')
    await expect.element(alert, { timeout: 3000 }).toBeVisible()
    expect(alert.element().textContent).toContain('1,000 notes')
    await expect.element(saveStatus).toHaveTextContent('Not saved')
  })

  it('says so when the account already holds its 2,000 pages', async () => {
    await openEditor()
    fetchSpy.mockImplementation(async () => json(409, { error: 'quota', scope: 'pages', max: 2000 }))
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    const alert = page.getByRole('alert')
    await expect.element(alert, { timeout: 3000 }).toBeVisible()
    expect(alert.element().textContent).toContain('2,000 pages')
  })

  it('stops drawing on a page at its point limit, says why, and lets the eraser make room', async () => {
    await openEditor({ ...STORED, pages: [{ id: PAGE_ID, page: FULL_PAGE }] })
    const notice = page.getByTestId('note-full')
    await expect.element(notice).toBeVisible()
    expect(notice.element().textContent).toContain('Page 1 is full')
    expect(notice.element().textContent).toContain('200,000 points')
    expect(notice.element().textContent).toContain('add a page to keep writing')
    drawLine('pen', [0.5, 0.995], [0.6, 0.995])
    await expect.element(notePage).toHaveAttribute('data-strokes', '100')
    await page.getByRole('button', { name: 'Eraser', exact: true }).click()
    drawLine('mouse', [0.1, 0.0], [0.1, 0.02])
    await expect.poll(() => Number(notePage.element().getAttribute('data-strokes'))).toBeLessThan(100)
    expect(notice.query()).toBeNull()
  })

  it('carries on when a save went through but its answer was lost, instead of calling it a conflict', async () => {
    await openEditor(STORED)
    let storedPage: NotePage | null = null
    fetchSpy
      .mockImplementationOnce(async (_path, init) => {
        /** The server stores the page, but the answer never comes back. */
        storedPage = JSON.parse(String(init?.body)).page
        throw new TypeError('Network connection lost')
      })
      .mockImplementationOnce(async () =>
        json(200, {
          title: 'Ideas',
          pages: [{ id: PAGE_ID, page: storedPage }],
          revision: 4,
          updatedAt: '2026-11-30T10:00:00.000Z',
        }),
      )
      .mockImplementationOnce(async () => json(200, { revision: 5 }))
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    await expect.element(saveStatus, { timeout: 6000 }).toHaveTextContent('Saved')
    expect(page.getByRole('alert').query()).toBeNull()
    const requests = sent()
    expect(requests.map((request) => request.path)).toEqual([
      `/account/notes/${NOTE_ID}`,
      `/account/notes/${NOTE_ID}/page`,
    ])
  })

  it('sends a step again when its answer was lost and the note shows it never arrived', async () => {
    await openEditor(STORED)
    fetchSpy
      .mockImplementationOnce(connectionLost)
      .mockImplementationOnce(async () =>
        json(200, { title: 'Ideas', pages: STORED.pages, revision: 3, updatedAt: '2026-11-30T10:00:00.000Z' }),
      )
      .mockImplementationOnce(async () => json(200, { revision: 4 }))
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    await expect.element(saveStatus, { timeout: 6000 }).toHaveTextContent('Saved')
    const [lost, read, again] = sent()
    expect(read?.path).toBe(`/account/notes/${NOTE_ID}/page`)
    expect(again?.body).toEqual(lost?.body)
  })

  it('still calls it a conflict when the stored page is not the one whose answer was lost', async () => {
    await openEditor(STORED)
    fetchSpy
      .mockImplementationOnce(connectionLost)
      .mockImplementationOnce(async () =>
        json(200, { title: 'Ideas', pages: STORED.pages, revision: 4, updatedAt: '2026-11-30T10:00:00.000Z' }),
      )
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    await expect.element(page.getByRole('alert'), { timeout: 6000 }).toBeVisible()
    expect(page.getByRole('alert').element().textContent).toContain('changed in another tab')
  })

  it('makes one note, not two, when the answer to its create was lost, and saves its pages again on it', async () => {
    const { onCreated } = await openEditor()
    fetchSpy
      .mockImplementationOnce(connectionLost)
      .mockImplementationOnce(async (_path, init) =>
        json(200, { id: JSON.parse(String(init?.body)).id, revision: 1, existed: true }),
      )
      .mockImplementationOnce(async () => json(200, { revision: 2 }))
      .mockImplementationOnce(async () => json(200, { revision: 3 }))
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    await expect.element(saveStatus, { timeout: 6000 }).toHaveTextContent('Saved')
    const [first, second, third, fourth] = sent()
    const pageId = first?.body.pages[0].id
    expect(second?.body.id).toBe(first?.body.id)
    expect(second?.body.pages[0].id).toBe(pageId)
    /** What the lost create stored isn't known, so the page list and every page are sent again. */
    expect(third).toEqual({ path: `/account/notes/${first?.body.id}`, body: { pages: [pageId], revision: 1 } })
    expect(fourth).toMatchObject({ path: `/account/notes/${first?.body.id}`, body: { pageId, revision: 2 } })
    expect(fourth?.body.page.strokes).toHaveLength(1)
    expect(onCreated).toHaveBeenCalledTimes(1)
  })

  it('erases the right strokes when undo is pressed in the middle of an eraser drag', async () => {
    await openEditor()
    await page.getByRole('button', { name: 'Bold', exact: true }).click()
    drawLine('pen', [0.2, 0.3], [0.6, 0.3])
    drawLine('pen', [0.2, 0.6], [0.6, 0.6])
    await expect.element(notePage).toHaveAttribute('data-strokes', '2')
    await page.getByRole('button', { name: 'Eraser', exact: true }).click()
    /** The Pencil erases the second stroke, and a finger taps Undo, taking that stroke away, before the Pencil lifts. */
    pointerAt('pointerdown', 'pen', 0.4, 0.55)
    pointerAt('pointermove', 'pen', 0.4, 0.65)
    const undoButton = page.getByRole('button', { name: 'Undo', exact: true }).element() as HTMLButtonElement
    undoButton.click()
    pointerAt('pointerup', 'pen', 0.4, 0.65)
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.element(notePage).toHaveAttribute('data-strokes', '0')
    await expect.element(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
  })

  it('stores a title given while the new note was being made', async () => {
    await openEditor()
    const createAnswer = Promise.withResolvers<Response>()
    fetchSpy
      .mockImplementationOnce(() => createAnswer.promise)
      .mockImplementationOnce(async () => json(200, { revision: 1 }))
      .mockImplementationOnce(async () => json(200, { revision: 2 }))
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(1)
    await page.getByRole('button', { name: 'Rename note' }).click()
    await page.getByRole('textbox', { name: 'Title' }).fill('Late title')
    await page.getByRole('button', { name: 'Save title' }).click()
    const id = sent()[0]?.body.id
    createAnswer.resolve(json(201, { id, revision: 1, existed: false }))
    await expect.poll(() => fetchSpy.mock.calls.length).toBe(3)
    expect(sent()[1]).toEqual({ path: `/account/notes/${id}`, body: { title: 'Late title' } })
    expect(sent()[2]?.body.page.strokes).toHaveLength(1)
  })

  it('waits for a save still under way when React hid and showed the editor, then saves on its revision', async () => {
    const firstAnswer = Promise.withResolvers<Response>()
    fetchSpy
      .mockImplementationOnce(() => firstAnswer.promise)
      .mockImplementationOnce(async () => json(200, { revision: 5 }))
    const controls: VisibilityControls = {}
    await mountAt(`/account/notes/${NOTE_ID}`, <HideAndShow controls={controls} />, { viewer: { username: 'ada' } })
    await expect.element(notePage).toBeVisible()
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(1)
    controls.show?.(false)
    await expect.poll(() => notePage.query()).toBeNull()
    controls.show?.(true)
    await expect.element(notePage).toBeVisible()
    drawLine('pen', [0.2, 0.6], [0.4, 0.6])
    await new Promise((resolve) => setTimeout(resolve, 1300))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    firstAnswer.resolve(json(200, { revision: 4 }))
    await expect.poll(() => fetchSpy.mock.calls.length).toBe(2)
    expect(sent()[1]?.body.revision).toBe(4)
  })

  it('tries again, rather than calling it a conflict, when the note could not be read after an answer was lost', async () => {
    await openEditor(STORED)
    let storedPage: NotePage | null = null
    fetchSpy
      .mockImplementationOnce(async (_path, init) => {
        storedPage = JSON.parse(String(init?.body)).page
        throw new TypeError('Network connection lost')
      })
      .mockImplementationOnce(connectionLost)
      .mockImplementationOnce(async () =>
        json(200, {
          title: 'Ideas',
          pages: [{ id: PAGE_ID, page: storedPage }],
          revision: 4,
          updatedAt: '2026-11-30T10:00:00.000Z',
        }),
      )
      .mockImplementationOnce(async () => json(200, { revision: 5 }))
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    await expect.element(saveStatus, { timeout: 12_000 }).toHaveTextContent('Saved')
    expect(page.getByRole('alert').query()).toBeNull()
    expect(sent().map((request) => request.path)).toEqual([
      `/account/notes/${NOTE_ID}`,
      `/account/notes/${NOTE_ID}/page`,
      `/account/notes/${NOTE_ID}/page`,
    ])
  }, 20_000)

  it('adds a page under the last, scrolls to it, and saves only the page list and the page drawn on', async () => {
    await openEditor(STORED)
    fetchSpy.mockResolvedValueOnce(json(200, { revision: 4 })).mockResolvedValueOnce(json(200, { revision: 5 }))
    await addPageButton.click()
    const second = pageOf(2, 2)
    await expect.element(second).toBeVisible()
    await expect.element(pageOf(1, 2)).toHaveAttribute('data-strokes', '2')
    expect(
      page
        .getByTestId('note-page-caption')
        .elements()
        .map((caption) => caption.textContent),
    ).toEqual(['Page 1', 'Page 2'])
    await expect.poll(() => second.element().getBoundingClientRect().top).toBeLessThan(window.innerHeight)
    drawLine('pen', [0.2, 0.2], [0.4, 0.2], second)
    await expect.element(second).toHaveAttribute('data-strokes', '1')
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    const [order, drawn] = sent()
    const added = order?.body.pages[1]
    expect(order).toEqual({ path: `/account/notes/${NOTE_ID}`, body: { pages: [PAGE_ID, added], revision: 3 } })
    expect(drawn).toMatchObject({ path: `/account/notes/${NOTE_ID}`, body: { pageId: added, revision: 4 } })
    expect(drawn?.body.page.strokes).toHaveLength(1)
    expect(sent()).toHaveLength(2)
  })

  it('makes a new note with its pages when its first change is an added page', async () => {
    const { onCreated } = await openEditor()
    fetchSpy.mockImplementationOnce(answerCreated)
    await addPageButton.click()
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    expect(sent()).toEqual([
      {
        path: '/account/notes',
        body: {
          id: expect.any(String),
          pages: [
            { id: expect.any(String), page: { version: 1, strokes: [] } },
            { id: expect.any(String), page: { version: 1, strokes: [] } },
          ],
        },
      },
    ])
    expect(onCreated).toHaveBeenCalledWith(sent()[0]?.body.id)
  })

  it('repairs a page list whose answer was lost when Undo takes the change back before the retry', async () => {
    const second = { id: '6f1c0000-0000-4000-8000-0000000000cc', page: STORED.pages[0]?.page as NotePage }
    await openEditor({ ...STORED, pages: [...STORED.pages, second] })
    fetchSpy
      /** The server deletes page 2, but the answer never comes back. */
      .mockImplementationOnce(connectionLost)
      .mockImplementationOnce(async () =>
        json(200, { title: 'Ideas', pages: [STORED.pages[0]], revision: 4, updatedAt: '2026-11-30T10:00:00.000Z' }),
      )
      .mockImplementationOnce(async () => json(200, { revision: 5 }))
      .mockImplementationOnce(async () => json(200, { revision: 6 }))
    await page.getByRole('button', { name: 'Delete page 2', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete page' }).click()
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(1)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 6000 }).toBe(4)
    await expect.element(saveStatus).toHaveTextContent('Saved')
    const [, read, order, ink] = sent()
    expect(read?.path).toBe(`/account/notes/${NOTE_ID}/page`)
    expect(order?.body).toEqual({ pages: [PAGE_ID, second.id], revision: 4 })
    expect(ink?.body).toEqual({ pageId: second.id, page: second.page, revision: 5 })
  })

  it('carries on when the answer to a page list was lost, instead of calling it a conflict', async () => {
    await openEditor(STORED)
    let storedOrder: string[] = []
    fetchSpy
      .mockImplementationOnce(async (_path, init) => {
        storedOrder = JSON.parse(String(init?.body)).pages
        throw new TypeError('Network connection lost')
      })
      .mockImplementationOnce(async () =>
        json(200, {
          title: 'Ideas',
          pages: storedOrder.map((id) => ({
            id,
            page: id === PAGE_ID ? STORED.pages[0]?.page : { version: 1, strokes: [] },
          })),
          revision: 4,
          updatedAt: '2026-11-30T10:00:00.000Z',
        }),
      )
    await addPageButton.click()
    await expect.element(saveStatus, { timeout: 6000 }).toHaveTextContent('Saved')
    expect(page.getByRole('alert').query()).toBeNull()
    expect(sent().map((request) => request.path)).toEqual([
      `/account/notes/${NOTE_ID}`,
      `/account/notes/${NOTE_ID}/page`,
    ])
  })

  it('stops ink on a full page with a notice naming it, while the next page still takes ink', async () => {
    const note = { ...STORED, pages: [{ id: PAGE_ID, page: FULL_PAGE }] }
    await openEditor(note)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    const first = pageOf(1, 1)
    drawLine('pen', [0.5, 0.995], [0.6, 0.995], first)
    await expect.element(first).toHaveAttribute('data-strokes', '100')
    await addPageButton.click()
    const second = pageOf(2, 2)
    await expect.element(second).toBeVisible()
    drawLine('pen', [0.2, 0.2], [0.4, 0.2], second)
    await expect.element(second).toHaveAttribute('data-strokes', '1')
    expect(page.getByTestId('note-full').elements()).toHaveLength(1)
    expect(page.getByTestId('note-full').element().textContent).toContain('Page 1 is full')
  })

  it("doesn't draw a page again when ink goes on another, or the save status changes", async () => {
    const note = noteOfPages(2, [STORED.pages[0]?.page.strokes[0] as Stroke])
    await openEditor(note)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    document.querySelectorAll('[data-page-id]')[1]?.scrollIntoView()
    const second = pageOf(2, 2)
    await expect.element(second).toBeVisible()
    await expect.element(pageOf(1, 2)).toBeInTheDocument()
    /** Let the page's first drawing settle before counting. */
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const context = second.element().querySelector('canvas')?.getContext('2d') as CanvasRenderingContext2D
    const redraws = vi.spyOn(context, 'fillRect')
    drawLine('pen', [0.2, 0.5], [0.4, 0.5], pageOf(1, 2))
    await expect.element(pageOf(1, 2)).toHaveAttribute('data-strokes', '2')
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    expect(redraws).not.toHaveBeenCalled()
  })

  it('mounts only the pages near the screen, and refuses a 51st page, saying why', async () => {
    await openEditor(noteOfPages(49))
    await expect.element(pageOf(1, 49)).toBeVisible()
    expect(page.getByTestId('note-page').elements().length).toBeLessThan(10)
    expect(page.getByTestId('note-page-placeholder').elements().length).toBeGreaterThan(39)
    await addPageButton.click()
    await expect.element(pageOf(50, 50)).toBeVisible()
    await expect.element(addPageButton).toBeDisabled()
    await expect
      .element(page.getByTestId('note-page-limit'))
      .toHaveTextContent('A note holds up to 50 pages. Start a new note to keep writing.')
    expect(addPageButton.element().getAttribute('aria-describedby')).toBe(
      page.getByTestId('note-page-limit').element().id,
    )
    expect(page.getByTestId('note-page').elements().length).toBeLessThan(10)
    expect(pageOf(1, 50).query()).toBeNull()
  })

  it('scrolls the page an undo changes back into view', async () => {
    await openEditor(noteOfPages(4))
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    const last = page.getByRole('region', { name: 'Page 4' })
    last.element().scrollIntoView()
    const fourth = pageOf(4, 4)
    await expect.element(fourth).toBeVisible()
    drawLine('pen', [0.2, 0.2], [0.4, 0.2], fourth)
    await expect.element(fourth).toHaveAttribute('data-strokes', '1')
    window.scrollTo(0, 0)
    await expect.poll(() => last.element().getBoundingClientRect().top).toBeGreaterThan(window.innerHeight)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => last.element().getBoundingClientRect().top).toBeLessThan(window.innerHeight)
    await expect.element(fourth).toHaveAttribute('data-strokes', '0')
  })

  describe('page menus', () => {
    const inked = (count: number): Stroke[] =>
      Array.from({ length: count }, (_, i) => ({
        tool: 'pen',
        color: 'ink',
        width: 'fine',
        points: [100 + i * 10, 100, 50],
      }))
    /** A note whose page n holds n strokes, so a page can be told by its stroke count wherever it goes. */
    function countedNote(count: number): EditorNote {
      const note = noteOfPages(count)
      return {
        ...note,
        pages: note.pages.map((entry, i) => ({ ...entry, page: { version: 1, strokes: inked(i + 1) } })),
      }
    }
    /** The page n of `countedNote` each slot shows, in order, read from the ids of the slots, mounted or not. */
    const strokeCounts = () =>
      [...document.querySelectorAll('[data-page-id]')].map((slot) =>
        Number(slot.getAttribute('data-page-id')?.slice(-12)),
      )
    const button = (name: string) => page.getByRole('button', { name, exact: true })

    it('moves a page down and up again, saving the page list each time', async () => {
      const note = countedNote(3)
      const ids = note.pages.map((entry) => entry.id)
      await openEditor(note)
      fetchSpy.mockResolvedValueOnce(json(200, { revision: 4 })).mockResolvedValueOnce(json(200, { revision: 5 }))
      await expect.poll(strokeCounts).toEqual([1, 2, 3])
      await button('Move page 1 down').click()
      await expect.poll(strokeCounts).toEqual([2, 1, 3])
      await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
      await button('Move page 3 up').click()
      await expect.poll(strokeCounts).toEqual([2, 3, 1])
      await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(2)
      expect(sent()).toEqual([
        { path: `/account/notes/${NOTE_ID}`, body: { pages: [ids[1], ids[0], ids[2]], revision: 3 } },
        { path: `/account/notes/${NOTE_ID}`, body: { pages: [ids[1], ids[2], ids[0]], revision: 4 } },
      ])
    })

    it('offers no Move up on the first page, no Move down on the last, and nothing on an only page', async () => {
      await openEditor(countedNote(2))
      const menus = page.getByTestId('note-page-menu')
      await expect.element(menus.nth(1)).toBeVisible()
      expect(button('Move page 1 up').query()).toBeNull()
      expect(button('Move page 1 down').query()).not.toBeNull()
      expect(button('Move page 2 up').query()).not.toBeNull()
      expect(button('Move page 2 down').query()).toBeNull()
      expect(button('Delete page 1').query()).not.toBeNull()
    })

    it("offers the template but no Move or Delete on a note's only page", async () => {
      await openEditor(STORED)
      await expect.element(button('Template of page 1')).toBeVisible()
      expect(button('Move page 1 up').query()).toBeNull()
      expect(button('Move page 1 down').query()).toBeNull()
      expect(button('Delete page 1').query()).toBeNull()
    })

    it('deletes an empty page at once, and saves the page list', async () => {
      const note = {
        ...STORED,
        pages: [...STORED.pages, { id: noteOfPages(1).pages[0]?.id ?? '', page: { version: 1 as const, strokes: [] } }],
      }
      await openEditor(note)
      fetchSpy.mockResolvedValueOnce(json(200, { revision: 4 }))
      await button('Delete page 2').click()
      expect(page.getByRole('dialog').query()).toBeNull()
      await expect.element(notePage).toBeVisible()
      await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
      expect(sent()).toEqual([{ path: `/account/notes/${NOTE_ID}`, body: { pages: [PAGE_ID], revision: 3 } }])
    })

    it('asks before deleting a page with ink, and Undo brings it back', async () => {
      const note = countedNote(3)
      await openEditor(note)
      fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
      await button('Delete page 2').click()
      const dialog = page.getByRole('dialog')
      await expect.element(dialog).toBeVisible()
      expect(dialog.element().textContent).toContain('Delete page 2?')
      expect(dialog.element().textContent).toContain('You can undo this until you leave the note.')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await expect.poll(strokeCounts).toEqual([1, 2, 3])
      await button('Delete page 2').click()
      await page.getByRole('dialog').getByRole('button', { name: 'Delete page' }).click()
      await expect.poll(strokeCounts).toEqual([1, 3])
      expect(page.getByRole('dialog').query()).toBeNull()
      await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
      const ids = note.pages.map((entry) => entry.id)
      expect(sent()).toEqual([{ path: `/account/notes/${NOTE_ID}`, body: { pages: [ids[0], ids[2]], revision: 3 } }])
      await page.getByRole('button', { name: 'Undo', exact: true }).click()
      await expect.poll(strokeCounts).toEqual([1, 2, 3])
      /** The server deleted the page, so it is made again, empty, by the page list, and its ink is sent after. */
      await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(3)
      expect(sent().slice(1)).toEqual([
        { path: `/account/notes/${NOTE_ID}`, body: { pages: ids, revision: 4 } },
        { path: `/account/notes/${NOTE_ID}`, body: { pageId: ids[1], page: note.pages[1]?.page, revision: 4 } },
      ])
    })
  })
})

describe('choosing a page’s template', () => {
  const trigger = (number: number) => page.getByRole('button', { name: `Template of page ${number}`, exact: true })
  const menu = page.getByRole('menu')
  const choice = (name: string) => menu.getByRole('menuitemradio', { name, exact: true })
  const undoButton = page.getByRole('button', { name: 'Undo', exact: true })

  /** Opens the menu of page `number`, chooses `name` and waits for the menu to close. */
  async function choose(number: number, name: string) {
    await trigger(number).click()
    await choice(name).click()
    await expect.element(menu).not.toBeInTheDocument()
  }

  /** Expects page `number` to be ruled with `name`, as its menu says. */
  async function expectTemplate(number: number, name: string) {
    await trigger(number).click()
    await expect.element(choice(name)).toHaveAttribute('aria-checked', 'true')
    const checked = menu.getByRole('menuitemradio', { checked: true })
    expect(checked.elements()).toHaveLength(1)
    await userEvent.keyboard('{Escape}')
    await expect.element(menu).not.toBeInTheDocument()
  }

  /** The colours of a page's canvas in a strip 0.5% of its height, clear of the ink in STORED. */
  const coloursAt = (down: number) =>
    new Set(Array.from({ length: 40 }, (_, i) => hex(pixelAt(0.02 + i * 0.02, down + (i % 2) * 0.005))))

  it('saves the template chosen with the page’s ink, and Undo and Redo change it back and forth', async () => {
    await openEditor(STORED)
    fetchSpy
      .mockImplementationOnce(async () => json(200, { revision: 4 }))
      .mockImplementationOnce(async () => json(200, { revision: 5 }))
    await expectTemplate(1, 'Grid')
    await choose(1, 'Lined')
    await expectTemplate(1, 'Lined')
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    const strokes = STORED.pages[0]?.page.strokes ?? []
    expect(sent()).toEqual([
      {
        path: `/account/notes/${NOTE_ID}`,
        body: { pageId: PAGE_ID, page: { version: 1, strokes, template: 'lined' }, revision: 3 },
      },
    ])
    await undoButton.click()
    await expectTemplate(1, 'Grid')
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(2)
    expect(sent()[1]?.body).toEqual({ pageId: PAGE_ID, page: { version: 1, strokes }, revision: 4 })
    fetchSpy.mockImplementation(async () => json(200, { revision: 6 }))
    await page.getByRole('button', { name: 'Redo', exact: true }).click()
    await expectTemplate(1, 'Lined')
  })

  it('opens a stored page with its template, and draws the page again when another is chosen', async () => {
    const strokes = STORED.pages[0]?.page.strokes ?? []
    await openEditor({ ...STORED, pages: [{ id: PAGE_ID, page: { version: 1, strokes, template: 'blank' } }] })
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    await expectTemplate(1, 'Blank')
    const { paper } = pageShades('light')
    await expect.poll(() => [...coloursAt(0.5)]).toEqual([paper])
    await choose(1, 'Grid')
    await expect.poll(() => coloursAt(0.5).size).toBeGreaterThan(1)
  })

  it('gives an added page the last page’s template, and saves it there', async () => {
    const [entry] = STORED.pages
    const dotted: NotePage = { ...(entry?.page as NotePage), template: 'dotted' }
    await openEditor({ ...STORED, pages: [{ id: PAGE_ID, page: dotted }] })
    fetchSpy
      .mockImplementationOnce(async () => json(200, { revision: 4 }))
      .mockImplementationOnce(async () => json(200, { revision: 5 }))
    await addPageButton.click()
    await expectTemplate(2, 'Dotted')
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    const added = sent()[0]?.body.pages[1]
    expect(sent().map((request) => request.body)).toEqual([
      { pages: [PAGE_ID, added], revision: 3 },
      { pageId: added, page: { version: 1, strokes: [], template: 'dotted' }, revision: 4 },
    ])
  })

  it('starts a new note on a grid, and makes the note when its first change is a template', async () => {
    const { onCreated } = await openEditor()
    fetchSpy.mockImplementationOnce(answerCreated).mockImplementationOnce(async () => json(200, { revision: 2 }))
    await expectTemplate(1, 'Grid')
    await choose(1, 'Cornell')
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    const [created, ruled] = sent()
    expect(created?.body.pages[0].page).toEqual({ version: 1, strokes: [] })
    expect(ruled?.body).toEqual({
      pageId: created?.body.pages[0].id,
      page: { version: 1, strokes: [], template: 'cornell' },
      revision: 1,
    })
    expect(onCreated).toHaveBeenCalledWith(created?.body.id)
  })

  it('saves nothing, and says nothing of saving, when the template chosen is the one the page has', async () => {
    await openEditor()
    await choose(1, 'Grid')
    expect(saveStatus.element().textContent).toBe('')
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(saveStatus.element().textContent).toBe('')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('is a menu of five named choices that a keyboard alone can use, and gives focus back to its button', async () => {
    await openEditor(STORED)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    ;(trigger(1).element() as HTMLElement).focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(menu).toHaveAccessibleName('Template of page 1')
    expect(
      menu
        .getByRole('menuitemradio')
        .elements()
        .map((item) => item.textContent),
    ).toEqual(['Grid', 'Lined', 'Dotted', 'Cornell', 'Blank'])
    await expect.element(choice('Grid')).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    await expect.element(choice('Dotted')).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(menu).not.toBeInTheDocument()
    await expect.element(trigger(1)).toHaveFocus()
    await expectTemplate(1, 'Dotted')
  })

  it('has no accessibility problems with the template menu open', async () => {
    await openEditor(STORED)
    await trigger(1).click()
    await expect.element(choice('Grid')).toBeVisible()
    await expectNoAxeViolations(menu.element())
  })

  it('closes on Escape without clearing the selected ink', async () => {
    await openEditor(STORED)
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.getByRole('button', { name: 'Select all on page 1' }).click()
    await expect.element(page.getByTestId('note-selection-copy')).toBeVisible()
    await expectTemplate(1, 'Grid')
    await expect.element(page.getByTestId('note-selection-copy')).toBeVisible()
  })

  it('is offered in the panel beside the reader too', async () => {
    await mountAt(
      `/account/notes/${NOTE_ID}`,
      <NoteEditor note={STORED} layout="panel" pageColor="auto" onCreated={vi.fn()} onReload={vi.fn()} />,
      { viewer: { username: 'ada' } },
    )
    await expect.element(page.getByTestId('note-page').first()).toBeVisible()
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    await choose(1, 'Lined')
    await expectTemplate(1, 'Lined')
  })
})

describe('a note attached to a book', () => {
  const noteLink = page.getByTestId('note-link')
  const PLACE = {
    chapterIndex: 5,
    chapterTitle: 'Chapter 6',
    chapter: 'chapter-6',
    page: 2,
    pageHref: '/read/pride-and-prejudice/chapter-6/2',
    label: 'Ch. 6 · p. 2',
    position: 40,
  }
  const linkOf = (over: Partial<NoteLinkView> = {}): NoteLinkView => ({
    noteId: NOTE_ID,
    title: 'Ideas',
    revision: 3,
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-29T10:00:00.000Z',
    book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
    kind: 'page',
    highlightId: null,
    passage: 'It is a truth universally acknowledged',
    status: 'ok',
    strip: null,
    place: PLACE,
    ...over,
  })

  it('says which book and page the note is on, and opens the book there', async () => {
    await openEditor({ ...STORED, link: linkOf() })
    await expect
      .element(noteLink.getByTestId('note-link-text'))
      .toHaveTextContent('On Pride and Prejudice, Ch. 6 · p. 2')
    await expect
      .element(noteLink.getByRole('link', { name: 'Open in the book' }))
      .toHaveAttribute('href', '/read/pride-and-prejudice/chapter-6/2')
  })

  it('says when the note is written in the page’s text', async () => {
    await openEditor({ ...STORED, link: linkOf({ strip: { start: 120, height: 600, text: null } }) })
    await expect
      .element(noteLink.getByTestId('note-link-text'))
      .toHaveTextContent('Written in the text of Pride and Prejudice, Ch. 6 · p. 2')
  })

  it('shows a highlight’s passage, cut to its first 80 characters', async () => {
    const passage =
      'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.'
    await openEditor({ ...STORED, link: linkOf({ kind: 'passage', highlightId: NOTE_ID, passage }) })
    await expect
      .element(noteLink.getByTestId('note-link-text'))
      .toHaveTextContent('On a highlight in Pride and Prejudice')
    expect(noteLink.element().textContent).toContain(`${passage.slice(0, 80).trimEnd()}…`)
    expect(noteLink.element().textContent).not.toContain('want of a wife')
  })

  it('says when its page can’t be found in the book any more, and offers no way to open it', async () => {
    await openEditor({ ...STORED, link: linkOf({ status: 'missing', place: null }) })
    await expect
      .element(noteLink.getByTestId('note-link-text'))
      .toHaveTextContent('On Pride and Prejudice. Its page can’t be found in the book any more.')
    expect(noteLink.getByRole('link', { name: 'Open in the book' }).query()).toBeNull()
  })

  it('detaches after asking, keeping the note; cancelling keeps it attached', async () => {
    await openEditor({ ...STORED, link: linkOf() })
    await noteLink.getByRole('button', { name: 'Detach' }).click()
    const dialog = page.getByRole('dialog', { name: 'Detach this note?' })
    await expect.element(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockResolvedValueOnce(json(200, { revision: 3 }))
    await noteLink.getByRole('button', { name: 'Detach' }).click()
    await page.getByRole('dialog', { name: 'Detach this note?' }).getByRole('button', { name: 'Detach' }).click()
    await expect.element(noteLink).not.toBeInTheDocument()
    expect(sent()).toEqual([{ path: `/account/notes/${NOTE_ID}`, body: { link: null } }])
  })

  it('keeps the note attached and says so when a detach doesn’t go through', async () => {
    await openEditor({ ...STORED, link: linkOf() })
    fetchSpy.mockRejectedValueOnce(new TypeError('offline'))
    await noteLink.getByRole('button', { name: 'Detach' }).click()
    const dialog = page.getByRole('dialog', { name: 'Detach this note?' })
    await dialog.getByRole('button', { name: 'Detach' }).click()
    await expect.element(dialog.getByTestId('note-detach-error')).toBeVisible()
    await expect.element(noteLink).toBeInTheDocument()
  })

  it('says which book a new note is for, and sends the link with its create', async () => {
    const link = { book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 2 } }
    await openEditor(null, { link, bookTitle: 'Pride and Prejudice' })
    await expect.element(noteLink).toHaveTextContent('New note on Pride and Prejudice')
    fetchSpy.mockImplementationOnce(answerCreated).mockImplementationOnce(async () => json(200, { revision: 2 }))
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    expect(sent()[0]).toMatchObject({ path: '/account/notes', body: { link } })
    await expect.element(noteLink).toHaveTextContent('On Pride and Prejudice')
  })

  it('stops saving when the highlight already has a note, and links to that note', async () => {
    const first = '6f1c0000-0000-4000-8000-0000000000cc'
    await openEditor(null, {
      link: { book: 'pride-and-prejudice', highlight: first },
      bookTitle: 'Pride and Prejudice',
    })
    fetchSpy.mockImplementation(async () => json(409, { error: 'linked', noteId: first }))
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    const notice = page.getByTestId('note-not-saved')
    await expect
      .element(notice, { timeout: 3000 })
      .toHaveTextContent('This highlight already has a note, so this one wasn’t saved. Open that note')
    await expect
      .element(notice.getByRole('link', { name: 'Open that note' }))
      .toHaveAttribute('href', `/account/notes/${first}`)
    await expect.element(saveStatus).toHaveTextContent('Not saved')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('says the book or highlight can’t be found when a new note’s create is refused as not found', async () => {
    await openEditor(null, {
      link: { book: 'pride-and-prejudice', position: { chapter: 'chapter-6', page: 2 } },
      bookTitle: 'Pride and Prejudice',
    })
    fetchSpy.mockImplementation(async () => json(404, { error: 'not_found' }))
    drawLine('pen', [0.2, 0.2], [0.4, 0.2])
    await expect
      .element(page.getByTestId('note-not-saved'), { timeout: 3000 })
      .toHaveTextContent(
        'The place in the book this note was for can’t be found, so the note wasn’t saved. Start it again from the book.',
      )
  })
})

describe('exporting a note', () => {
  const exportButton = page.getByRole('button', { name: 'Export note' })
  const exportDialog = page.getByRole('dialog', { name: 'Export note' })

  /** Exports the note's first page as an SVG and hands back the file. */
  async function exportSvg() {
    const downloads = catchDownloads()
    await exportButton.click()
    await exportDialog.getByRole('radio', { name: /^SVG/ }).click()
    await exportDialog.getByRole('button', { name: 'Download' }).click()
    /** Making the file can take over a second when the whole component suite shares the machine. */
    await expect.poll(() => downloads.length, { timeout: 10_000 }).toBe(1)
    const [file] = downloads
    return { name: file?.name, svg: await (file?.blob ?? new Blob()).text() }
  }

  it('offers Export on the note’s own page', async () => {
    await openEditor(STORED)
    await expect.element(exportButton).toBeVisible()
  })

  it('offers no Export in the panel beside the reader', async () => {
    await mountAt(
      `/account/notes/${NOTE_ID}`,
      <NoteEditor note={STORED} layout="panel" pageColor="auto" onCreated={vi.fn()} onReload={vi.fn()} />,
      { viewer: { username: 'ada' } },
    )
    await expect.element(page.getByTestId('note-page').first()).toBeVisible()
    expect(exportButton.query()).toBeNull()
  })

  it('exports a stroke drawn a moment ago, before it was saved', async () => {
    await openEditor(STORED)
    drawLine('pen', [0.2, 0.6], [0.4, 0.6])
    await expect.element(notePage).toHaveAttribute('data-strokes', '3')
    const { name, svg } = await exportSvg()
    expect(name).toBe('Ideas - page 1.svg')
    /** The grid's path and one for each of the three strokes. */
    expect(svg.match(/<path/g)).toHaveLength(4)
  })

  it('exports the template chosen a moment ago, before it was saved', async () => {
    await openEditor(STORED)
    await page.getByRole('button', { name: 'Template of page 1' }).click()
    await page.getByRole('menuitemradio', { name: 'Blank' }).click()
    const { svg } = await exportSvg()
    /** One path for each of the two strokes, and none for a ruling. */
    expect(svg.match(/<path/g)).toHaveLength(2)
  })

  it('names the file for the day the note was made when it has no title', async () => {
    await openEditor({ ...STORED, title: null })
    const { name } = await exportSvg()
    expect(name).toBe(`${noteName({ title: null, createdAt: STORED.createdAt }, 'en-GB')} - page 1.svg`)
  })
})

describe('zooming a page', () => {
  const zoomIn = page.getByTestId('note-zoom-in')
  const zoomOut = page.getByTestId('note-zoom-out')
  const zoomLevel = page.getByTestId('note-zoom-level')

  /** Sends a wheel event to the page at a point given as a fraction of its width and height, and returns it. */
  function wheelAt(across: number, down: number, init: WheelEventInit) {
    const target = notePage.element()
    const rect = target.getBoundingClientRect()
    const event = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width * across,
      clientY: rect.top + rect.height * down,
      ...init,
    })
    target.dispatchEvent(event)
    return event
  }

  /** Where an event was on the page, as fractions: Chromium rounds a wheel's point down to whole pixels. */
  function fractionsOf(event: MouseEvent): [number, number] {
    const rect = notePage.element().getBoundingClientRect()
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]
  }

  /** The wheel's deltaY that zooms by `factor` with Ctrl held. */
  const zoomBy = (factor: number) => -300 * Math.log(factor)

  /** Sends one of Safari's gesture events to the page, around a point given as a fraction of it, and returns it. */
  function gestureAt(type: string, scale: number, across = 0.5, down = 0.5) {
    const target = notePage.element()
    const rect = target.getBoundingClientRect()
    const event = new Event(type, { bubbles: true, cancelable: true })
    Object.assign(event, { scale, clientX: rect.left + rect.width * across, clientY: rect.top + rect.height * down })
    target.dispatchEvent(event)
    return event
  }

  /** The points of the stroke the first save added to the stored note's two. */
  async function savedStrokePoints() {
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(1)
    return sent()[0]?.body.page.strokes[2].points as number[]
  }

  it('zooms with the buttons, shows the level, fits the page again, and stops at 100% and 400%', async () => {
    await openEditor()
    await expect.element(page.getByRole('group', { name: 'Zoom page 1' })).toBeVisible()
    await expect.element(zoomLevel).toHaveTextContent('100%')
    await expect.element(zoomLevel).toHaveAccessibleName('100%, fit page 1')
    await expect.element(zoomOut).toHaveAttribute('aria-disabled', 'true')
    await expectNoAxeViolations(page.getByRole('group', { name: 'Zoom page 1' }).element())
    await zoomIn.click()
    await expect.element(zoomLevel).toHaveTextContent('125%')
    await zoomIn.click()
    await expect.element(zoomLevel).toHaveTextContent('156%')
    await zoomOut.click()
    await expect.element(zoomLevel).toHaveTextContent('125%')
    for (let i = 0; i < 6; i++) await zoomIn.click()
    await expect.element(zoomLevel).toHaveTextContent('400%')
    await expect.element(zoomIn).toHaveAttribute('aria-disabled', 'true')
    await zoomLevel.click()
    await expect.element(zoomLevel).toHaveTextContent('100%')
    await expect.element(zoomOut).toHaveAttribute('aria-disabled', 'true')
    await expect.element(zoomIn).toHaveAttribute('aria-disabled', 'false')
  })

  it('keeps focus on Zoom in and Zoom out at their limits, where they do nothing, and says the level', async () => {
    await openEditor()
    const zoomStatus = page.getByTestId('note-zoom-status')
    zoomIn.element().focus()
    for (let i = 0; i < 8; i++) await userEvent.keyboard('{Enter}')
    await expect.element(zoomLevel).toHaveTextContent('400%')
    expect(document.activeElement).toBe(zoomIn.element())
    await expect.element(zoomStatus).toHaveTextContent('Page 1 at 400%')
    await expect.element(zoomStatus).toHaveAttribute('role', 'status')
    zoomOut.element().focus()
    for (let i = 0; i < 8; i++) await userEvent.keyboard('{Enter}')
    await expect.element(zoomLevel).toHaveTextContent('100%')
    expect(document.activeElement).toBe(zoomOut.element())
    await expect.element(zoomStatus).toHaveTextContent('Page 1 at 100%')
  })

  it('zooms around the middle of the page with the buttons', async () => {
    await openEditor(STORED)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    await zoomIn.click()
    await expect.element(zoomLevel).toHaveTextContent('125%')
    drawLine('mouse', [0.5, 0.5], [0.6, 0.5])
    const points = await savedStrokePoints()
    expect(Math.abs((points[0] as number) - 1050)).toBeLessThanOrEqual(1)
    expect(Math.abs((points[1] as number) - 1485)).toBeLessThanOrEqual(1)
    expect(Math.abs((points.at(-3) as number) - (1050 + 210 / 1.25))).toBeLessThanOrEqual(1)
  })

  it('zooms with Ctrl and the wheel around the pointer, and cancels the wheel so the document stays put', async () => {
    await openEditor(STORED)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    const wheel = wheelAt(0.25, 0.25, { deltaY: zoomBy(2), ctrlKey: true })
    expect(wheel.defaultPrevented).toBe(true)
    await expect.element(zoomLevel).toHaveTextContent('200%')
    expect(wheelAt(0.25, 0.25, { deltaY: zoomBy(1.5), metaKey: true }).defaultPrevented).toBe(true)
    await expect.element(zoomLevel).toHaveTextContent('300%')
    /** The page point under the pointer stays under it, about a quarter of the page across and down. */
    const [across, down] = fractionsOf(wheel)
    drawLine('mouse', [across, down], [across + 0.05, down])
    const points = await savedStrokePoints()
    expect(Math.abs((points[0] as number) - across * 2100)).toBeLessThanOrEqual(1)
    expect(Math.abs((points[1] as number) - down * 2970)).toBeLessThanOrEqual(1)
    expect(Math.abs((points.at(-3) as number) - (across * 2100 + 105 / 3))).toBeLessThanOrEqual(1)
  })

  it('leaves a plain wheel to the browser on a page at 100%', async () => {
    await openEditor()
    expect(wheelAt(0.5, 0.5, { deltaY: 120 }).defaultPrevented).toBe(false)
    await expect.element(zoomLevel).toHaveTextContent('100%')
  })

  it('pans a zoomed page with a plain wheel, and leaves the wheel to the browser at its edge', async () => {
    await openEditor(STORED)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    wheelAt(0, 0, { deltaY: zoomBy(2), ctrlKey: true })
    await expect.element(zoomLevel).toHaveTextContent('200%')
    expect(wheelAt(0.5, 0.5, { deltaY: -100 }).defaultPrevented).toBe(false)
    expect(wheelAt(0.5, 0.5, { deltaX: -100 }).defaultPrevented).toBe(false)
    expect(wheelAt(0.5, 0.5, { deltaY: 100, deltaX: 60 }).defaultPrevented).toBe(true)
    const unitsPerPixel = 2100 / (notePage.element().getBoundingClientRect().width * 2)
    drawLine('mouse', [0, 0], [0.1, 0])
    const points = await savedStrokePoints()
    expect(points.slice(0, 2)).toEqual([Math.round(60 * unitsPerPixel), Math.round(100 * unitsPerPixel)])
  })

  it('saves a stroke drawn at 200% at its place on the page', async () => {
    await openEditor(STORED)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    gestureAt('gesturestart', 1)
    gestureAt('gesturechange', 2)
    gestureAt('gestureend', 2)
    await expect.element(zoomLevel).toHaveTextContent('200%')
    /** The middle half of the page is in view, from (525, 742.5) to (1575, 2227.5). */
    drawLine('pen', [0, 0], [0.5, 0.5])
    await expect.element(notePage).toHaveAttribute('data-strokes', '3')
    const points = await savedStrokePoints()
    expect(points.slice(0, 2)).toEqual([525, 743])
    expect(points.slice(-3, -1)).toEqual([1050, 1485])
  })

  it('erases the stroke under the eraser at 200%, and not one that is there at 100%', async () => {
    await openEditor(STORED)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    await page.getByRole('button', { name: 'Eraser', exact: true }).click()
    wheelAt(0, 0, { deltaY: zoomBy(2), ctrlKey: true })
    await expect.element(zoomLevel).toHaveTextContent('200%')
    /** The black stroke runs along y = 300 from x = 300 to 900: at 200% from the top left, 300 / 1485 down. */
    drawLine('mouse', [600 / 1050, 250 / 1485], [600 / 1050, 350 / 1485])
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(1)
    expect(sent()[0]?.body.page.strokes).toEqual([STORED.pages[0]?.page.strokes[1]])
  })

  it("zooms with Safari's gesture events from where the gesture began, and cancels them", async () => {
    await openEditor()
    expect(gestureAt('gesturestart', 1).defaultPrevented).toBe(true)
    expect(gestureAt('gesturechange', 2).defaultPrevented).toBe(true)
    await expect.element(zoomLevel).toHaveTextContent('200%')
    gestureAt('gesturechange', 3)
    await expect.element(zoomLevel).toHaveTextContent('300%')
    expect(gestureAt('gestureend', 3).defaultPrevented).toBe(true)
    gestureAt('gesturestart', 1)
    gestureAt('gesturechange', 0.5)
    await expect.element(zoomLevel).toHaveTextContent('150%')
    gestureAt('gestureend', 0.5)
    /** A change whose start was missed zooms from where the page is. */
    gestureAt('gesturechange', 2)
    await expect.element(zoomLevel).toHaveTextContent('300%')
  })

  it('holds the zoom still while a stroke is drawn, still keeping the browser from zooming the document', async () => {
    await openEditor()
    pointerAt('pointerdown', 'mouse', 0.2, 0.2)
    pointerAt('pointermove', 'mouse', 0.3, 0.2)
    expect(wheelAt(0.5, 0.5, { deltaY: zoomBy(2), ctrlKey: true }).defaultPrevented).toBe(true)
    gestureAt('gesturestart', 1)
    expect(gestureAt('gesturechange', 2).defaultPrevented).toBe(true)
    gestureAt('gestureend', 2)
    pointerAt('pointerup', 'mouse', 0.3, 0.2)
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await expect.element(zoomLevel).toHaveTextContent('100%')
    expect(wheelAt(0.5, 0.5, { deltaY: zoomBy(2), ctrlKey: true }).defaultPrevented).toBe(true)
    await expect.element(zoomLevel).toHaveTextContent('200%')
  })

  it("keeps each page's zoom while the note is open, even when its canvas was put away far from view", async () => {
    await openEditor(noteOfPages(4))
    await page.getByRole('group', { name: 'Zoom page 1' }).getByTestId('note-zoom-in').click()
    await expect
      .element(page.getByRole('group', { name: 'Zoom page 1' }).getByTestId('note-zoom-level'))
      .toHaveTextContent('125%')
    await expect
      .element(page.getByRole('group', { name: 'Zoom page 2' }).getByTestId('note-zoom-level'))
      .toHaveTextContent('100%')
    page.getByRole('region', { name: 'Page 4' }).element().scrollIntoView()
    await expect.poll(() => pageOf(1, 4).query()).toBeNull()
    page.getByRole('region', { name: 'Page 1' }).element().scrollIntoView()
    await expect.element(pageOf(1, 4)).toBeVisible()
    await expect
      .element(page.getByRole('group', { name: 'Zoom page 1' }).getByTestId('note-zoom-level'))
      .toHaveTextContent('125%')
  })

  it('offers the zoom beside the reader too', async () => {
    await mountAt(
      `/account/notes/${NOTE_ID}`,
      <NoteEditor note={STORED} layout="panel" pageColor="auto" onCreated={vi.fn()} onReload={vi.fn()} />,
      { viewer: { username: 'ada' } },
    )
    await zoomIn.click()
    await expect.element(zoomLevel).toHaveTextContent('125%')
  })
})

describe('selecting ink', () => {
  const black: Stroke = { tool: 'pen', color: 'ink', width: 'bold', points: [300, 300, 50, 900, 300, 50] }
  const blue: Stroke = { tool: 'pen', color: 'blue', width: 'bold', points: [300, 900, 50, 900, 900, 50] }
  const red: Stroke = { tool: 'pen', color: 'red', width: 'bold', points: [300, 1500, 50, 900, 1500, 50] }
  const THREE: EditorNote = { ...STORED, pages: [{ id: PAGE_ID, page: { version: 1, strokes: [black, blue, red] } }] }

  const selection = page.getByTestId('note-selection')
  const selectionBar = page.getByRole('toolbar', { name: 'Selection' })
  const selectTool = page.getByRole('button', { name: 'Select', exact: true })

  /** Sends a pen's pointer event at page units (x, y), through a camera at `zoom` from its top left. */
  function penAt(type: string, x: number, y: number, zoom = 1, on = notePage) {
    pointerAt(type, 'pen', (x * zoom) / 2100, (y * zoom) / 2970, {}, on)
  }

  /** Draws a lasso round the page-unit box from (minX, minY) to (maxX, maxY) with the pen. */
  function lassoRound(minX: number, minY: number, maxX: number, maxY: number, zoom = 1, on = notePage) {
    penAt('pointerdown', minX, minY, zoom, on)
    for (const [x, y] of [
      [maxX, minY],
      [maxX, maxY],
      [minX, maxY],
      [minX, minY + 10],
    ] as const)
      penAt('pointermove', x, y, zoom, on)
    penAt('pointerup', minX, minY + 10, zoom, on)
  }

  /** Drags the pen from page units `from` to `to`. */
  function dragPen(from: [number, number], to: [number, number], zoom = 1) {
    penAt('pointerdown', ...from, zoom)
    penAt('pointermove', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, zoom)
    penAt('pointermove', ...to, zoom)
    penAt('pointerup', ...to, zoom)
  }

  /** The strokes of the first page in the latest save, once `count` saves have gone. */
  async function savedStrokes(count: number): Promise<Stroke[]> {
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(count)
    return sent()[count - 1]?.body.page.strokes
  }

  /** Each point's x and y moved by dx and dy, pressures kept. */
  const shifted = (stroke: Stroke, dx: number, dy: number) =>
    stroke.points.map((value, i) => (i % 3 === 0 ? value + dx : i % 3 === 1 ? value + dy : value))

  async function openSelecting(note: EditorNote = THREE) {
    await openEditor(note)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    await selectTool.click()
    await expect.element(selectTool).toHaveAttribute('aria-pressed', 'true')
  }

  it('selects two of three strokes with a lasso, shows them in a box with its bar, and gives the box focus', async () => {
    await openSelecting()
    lassoRound(200, 200, 1000, 1000)
    await expect.element(selection).toHaveAttribute('aria-label', '2 strokes selected')
    await expect.element(selection).toHaveAttribute('role', 'group')
    await expect.element(selection).toHaveFocus()
    await expect
      .element(selection)
      .toHaveAccessibleDescription(
        'Arrow keys move the strokes, Shift with an arrow key moves them further, plus and minus resize them, Delete deletes them, and Escape clears the selection.',
      )
    await expect.element(selectionBar).toBeVisible()
    await expect.element(selectionBar.getByTestId('note-selection-delete')).toBeVisible()
    await expectNoAxeViolations(page.getByRole('region', { name: 'Page 1', exact: true }).element())
  })

  it('moves the selection with a drag inside its box, saves the page with the moved points, and Undo puts them back', async () => {
    await openSelecting()
    lassoRound(200, 200, 1000, 1000)
    await expect.element(selection).toBeVisible()
    dragPen([600, 300], [900, 900])
    const moved = await savedStrokes(1)
    const dx = (moved[0]?.points[0] as number) - 300
    const dy = (moved[0]?.points[1] as number) - 300
    expect(dx).toBeCloseTo(300, -1)
    expect(dy).toBeCloseTo(600, -1)
    expect(moved.map((stroke) => stroke.points)).toEqual([shifted(black, dx, dy), shifted(blue, dx, dy), red.points])
    expect(moved.map((stroke) => stroke.color)).toEqual(['ink', 'blue', 'red'])
    await expect.element(selection).toBeVisible()

    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.element(selection).not.toBeInTheDocument()
    const back = await savedStrokes(2)
    expect(back).toEqual([black, blue, red])
    /** Redo brings the moved strokes back, but not the selection: Undo cleared it. */
    await page.getByRole('button', { name: 'Redo', exact: true }).click()
    await expect.element(notePage).toHaveAttribute('data-strokes', '3')
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect(selection.query()).toBeNull()
  })

  it('deletes the selection with its Delete button, as one step Undo takes back', async () => {
    await openSelecting()
    lassoRound(200, 200, 1000, 1000)
    await selectionBar.getByTestId('note-selection-delete').click()
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
    await expect.element(selection).not.toBeInTheDocument()
    expect(await savedStrokes(1)).toEqual([red])
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.element(notePage).toHaveAttribute('data-strokes', '3')
  })

  it('deletes with the Delete key and with Backspace', async () => {
    await openSelecting()
    lassoRound(200, 200, 1000, 600)
    await expect.element(selection).toHaveFocus()
    await userEvent.keyboard('{Delete}')
    await expect.element(notePage).toHaveAttribute('data-strokes', '2')
    lassoRound(200, 700, 1000, 1000)
    await expect.element(selection).toHaveFocus()
    await userEvent.keyboard('{Backspace}')
    await expect.element(notePage).toHaveAttribute('data-strokes', '1')
  })

  it('keeps focus on the selection when a real mouse presses inside its box, so Delete still works', async () => {
    await openSelecting()
    await page.getByTestId('note-select-all').click()
    await expect.element(selection).toHaveFocus()
    const rect = notePage.element().getBoundingClientRect()
    await userEvent.click(notePage, { position: { x: (600 / 2100) * rect.width, y: (900 / 2970) * rect.height } })
    await expect.element(selection).toHaveFocus()
    await userEvent.keyboard('{Delete}')
    await expect.element(notePage).toHaveAttribute('data-strokes', '0')
  })

  it('clears the selection with a real tap outside its box, moving focus to its page', async () => {
    await openSelecting()
    lassoRound(200, 200, 1000, 600)
    await expect.element(selection).toHaveFocus()
    const rect = notePage.element().getBoundingClientRect()
    await userEvent.click(notePage, { position: { x: (1500 / 2100) * rect.width, y: (2500 / 2970) * rect.height } })
    await expect.element(selection).not.toBeInTheDocument()
    await expect.element(page.getByRole('region', { name: 'Page 1', exact: true })).toHaveFocus()
  })

  it("leaves focus where it is when the selection's page is put away far from view and comes back", async () => {
    await openSelecting(noteOfPages(4, [black, blue]))
    await page.getByTestId('note-select-all').first().click()
    await expect.element(selection).toHaveFocus()
    addPageButton.element().focus()
    const slots = document.querySelectorAll('[data-page-id]')
    slots[3]?.scrollIntoView()
    await expect.element(selection).not.toBeInTheDocument()
    slots[0]?.scrollIntoView()
    await expect.element(selection).toBeInTheDocument()
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await expect.element(addPageButton).toHaveFocus()
  })

  it("moves focus along the selection's bar with the arrow keys, Home and End", async () => {
    await openSelecting()
    lassoRound(200, 1400, 1000, 1600)
    const remove = selectionBar.getByTestId('note-selection-delete')
    await expect.element(remove).toBeVisible()
    remove.element().focus()
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(selectionBar.getByTestId('note-selection-duplicate')).toHaveFocus()
    await userEvent.keyboard('{Home}')
    await expect.element(selectionBar.getByRole('button', { name: 'Ink pen' })).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(remove).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(selectionBar.getByRole('button', { name: 'Ink pen' })).toHaveFocus()
    await userEvent.keyboard('{End}')
    await expect.element(remove).toHaveFocus()
    await expect.element(notePage).toHaveAttribute('data-strokes', '3')
  })

  it('clears the selection with Escape, keeping the ink', async () => {
    await openSelecting()
    lassoRound(200, 200, 1000, 1000)
    await expect.element(selection).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect.element(selection).not.toBeInTheDocument()
    await expect.element(notePage).toHaveAttribute('data-strokes', '3')
  })

  it('moves the selection 1 mm with an arrow key, and 1 cm with Shift', async () => {
    await openSelecting()
    lassoRound(200, 1400, 1000, 1600)
    await expect.element(selection).toHaveAttribute('aria-label', '1 stroke selected')
    await expect.element(selection).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowUp}{Shift>}{ArrowDown}{ArrowLeft}{/Shift}')
    const saved = await savedStrokes(1)
    expect(saved[2]?.points).toEqual(shifted(red, 20 - 100, -10 + 100))
    await expect.element(selection).toHaveFocus()
  })

  it('selects every stroke on a page with Select all, there only while the Select tool is in hand', async () => {
    await openEditor(THREE)
    const selectAll = page.getByTestId('note-select-all')
    expect(selectAll.query()).toBeNull()
    await selectTool.click()
    await expect.element(selectAll).toHaveAccessibleName('Select all on page 1')
    await selectAll.click()
    await expect.element(selection).toHaveAttribute('aria-label', '3 strokes selected')
    await expect.element(selection).toHaveFocus()
  })

  it('lassoes and moves when zoomed in by where the ink is on the page', async () => {
    await openSelecting()
    const zoom = page.getByTestId('note-zoom-in')
    await zoom.click()
    await zoom.click()
    await zoom.click()
    await expect.element(page.getByTestId('note-zoom-level')).toHaveTextContent('195%')
    /** Zoom in steps round the middle: at 1.953125× the frame shows from (1050, 1485) less half its view. */
    const scale = 1.953125
    const left = 1050 - 1050 / scale
    const top = 1485 - 1485 / scale
    const onScreen = (x: number, y: number): [number, number] => [x - left, y - top]
    lassoRound(...onScreen(250, 850), ...onScreen(1000, 1000), scale)
    await expect.element(selection).toHaveAttribute('aria-label', '1 stroke selected')
    dragPen(onScreen(600, 900), onScreen(700, 950), scale)
    const saved = await savedStrokes(1)
    const dx = (saved[1]?.points[0] as number) - 300
    const dy = (saved[1]?.points[1] as number) - 900
    expect(dx).toBeCloseTo(100, -1)
    expect(dy).toBeCloseTo(50, -1)
    expect(saved[0]).toEqual(black)
    expect(saved[2]).toEqual(red)
  })

  it('clears the selection when another tool is chosen', async () => {
    await openSelecting()
    lassoRound(200, 200, 1000, 1000)
    await expect.element(selection).toBeVisible()
    await page.getByRole('button', { name: 'Pen', exact: true }).click()
    await expect.element(selection).not.toBeInTheDocument()
  })

  it('moves the selection to another page with a lasso there, and clears it when its page is deleted', async () => {
    const two = noteOfPages(2, [black, blue])
    await openSelecting(two)
    lassoRound(200, 200, 1000, 1000, 1, pageOf(1, 2))
    await expect.element(selection).toHaveAttribute('aria-label', '2 strokes selected')
    document.querySelectorAll('[data-page-id]')[1]?.scrollIntoView()
    const second = pageOf(2, 2)
    await expect.element(second).toBeVisible()
    lassoRound(200, 200, 1000, 600, 1, second)
    await expect.element(selection).toHaveAttribute('aria-label', '1 stroke selected')
    expect(page.getByTestId('note-selection').elements()).toHaveLength(1)
    await page.getByRole('button', { name: 'Delete page 2', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete page' }).click()
    await expect.element(selection).not.toBeInTheDocument()
  })

  it('clears the selection when saving stops on a conflict', async () => {
    await openEditor(THREE)
    fetchSpy.mockResolvedValue(json(409, { error: 'conflict' }))
    await selectTool.click()
    lassoRound(200, 200, 1000, 600)
    await expect.element(selection).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    await expect.element(page.getByTestId('note-conflict'), { timeout: 3000 }).toBeVisible()
    await expect.element(selection).not.toBeInTheDocument()
    await expect.element(page.getByRole('region', { name: 'Page 1', exact: true })).toHaveFocus()
  })

  /** Sends a pen's pointer event to `element`, at its middle moved by `dx` and `dy` page units at 100%. */
  function penOn(element: Element, type: string, dx = 0, dy = 0) {
    const rect = element.getBoundingClientRect()
    const unit = notePage.element().getBoundingClientRect().width / 2100
    element.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 7,
        pointerType: 'pen',
        isPrimary: true,
        button: type === 'pointermove' ? -1 : 0,
        pressure: 0.5,
        clientX: rect.left + rect.width / 2 + dx * unit,
        clientY: rect.top + rect.height / 2 + dy * unit,
      }),
    )
  }

  /** Whether each number is within `by` of the one expected. */
  const near = (actual: number[] | undefined, expected: number[], by: number) =>
    actual?.length === expected.length && actual.every((value, i) => Math.abs(value - (expected[i] as number)) <= by)

  it("resizes the selection with its handle about the box's top left, keeping its shape and widths", async () => {
    await openSelecting()
    lassoRound(200, 1400, 1000, 1600)
    const handle = page.getByTestId('note-selection-resize')
    await expect.element(handle).toBeInTheDocument()
    /** The red stroke's box runs from (288, 1488) to (912, 1512); moving its corner by half its size scales it 1.5×. */
    penOn(handle.element(), 'pointerdown')
    penOn(handle.element(), 'pointermove', 156, 6)
    penOn(handle.element(), 'pointermove', 312, 12)
    penOn(handle.element(), 'pointerup', 312, 12)
    const saved = await savedStrokes(1)
    expect(near(saved[2]?.points, [306, 1506, 50, 1206, 1506, 50], 3)).toBe(true)
    expect(saved[2]).toMatchObject({ tool: 'pen', color: 'red', width: 'bold' })
    expect(saved.slice(0, 2)).toEqual([black, blue])
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    expect((await savedStrokes(2))[2]).toEqual(red)
  })

  it("resizes by 10% about the box's centre with + and -", async () => {
    await openSelecting()
    lassoRound(200, 1400, 1000, 1600)
    await expect.element(selection).toHaveFocus()
    await userEvent.keyboard('+')
    expect((await savedStrokes(1))[2]?.points).toEqual([270, 1500, 50, 930, 1500, 50])
    await userEvent.keyboard('-')
    expect((await savedStrokes(2))[2]?.points).toEqual(red.points)
  })

  it('recolours a mixed selection, each colour only the strokes of its own tool', async () => {
    const yellow: Stroke = { tool: 'highlighter', color: 'yellow', width: 'bold', points: [300, 600, 50, 900, 600, 50] }
    await openSelecting({ ...STORED, pages: [{ id: PAGE_ID, page: { version: 1, strokes: [black, yellow] } }] })
    await page.getByTestId('note-select-all').click()
    const colours = page.getByTestId('note-selection-color')
    await expect
      .poll(() => colours.elements().map((swatch) => swatch.getAttribute('aria-label')))
      .toEqual([
        'Ink pen',
        'Red pen',
        'Blue pen',
        'Green pen',
        'Yellow highlighter',
        'Green highlighter',
        'Pink highlighter',
      ])
    await selectionBar.getByRole('button', { name: 'Red pen' }).click()
    const redPen = await savedStrokes(1)
    expect(redPen).toEqual([{ ...black, color: 'red' }, yellow])
    await selectionBar.getByRole('button', { name: 'Green highlighter' }).click()
    expect(await savedStrokes(2)).toEqual([
      { ...black, color: 'red' },
      { ...yellow, color: 'green' },
    ])
    await expect.element(selection).toHaveAttribute('aria-label', '2 strokes selected')
  })

  it('offers only the colours of the tools selected', async () => {
    await openSelecting()
    lassoRound(200, 1400, 1000, 1600)
    await expect.element(selectionBar).toBeVisible()
    const tools = page
      .getByTestId('note-selection-color')
      .elements()
      .map((swatch) => swatch.dataset.tool)
    expect(tools).toEqual(['pen', 'pen', 'pen', 'pen'])
  })

  it('duplicates the selection 5 mm right and down, as one step, and selects the copies', async () => {
    await openSelecting()
    lassoRound(200, 1400, 1000, 1600)
    await selectionBar.getByTestId('note-selection-duplicate').click()
    await expect.element(notePage).toHaveAttribute('data-strokes', '4')
    await expect.element(selection).toHaveAttribute('aria-label', '1 stroke selected')
    await expect.element(selection).toHaveFocus()
    expect((await savedStrokes(1)).map((stroke) => stroke.points)).toEqual([
      black.points,
      blue.points,
      red.points,
      shifted(red, 50, 50),
    ])
    await userEvent.keyboard('{ArrowRight}')
    const moved = await savedStrokes(2)
    expect(moved[2]).toEqual(red)
    expect(moved[3]?.points).toEqual(shifted(red, 60, 50))
  })

  it("refuses a paste the page hasn't room for, saying so on that page", async () => {
    const tiny = (i: number): Stroke => ({ tool: 'pen', color: 'ink', width: 'fine', points: [i % 2000, 2900, 50] })
    const crowded = Array.from({ length: MAX_STROKES_PER_PAGE - 1 }, (_, i) => tiny(i))
    const note: EditorNote = {
      ...STORED,
      pages: [
        { id: PAGE_ID, page: { version: 1, strokes: [black, blue, red] } },
        { id: noteOfPages(1).pages[0]?.id ?? '', page: { version: 1, strokes: crowded } },
      ],
    }
    await openSelecting(note)
    lassoRound(200, 200, 1000, 1000, 1, pageOf(1, 2))
    await selectionBar.getByTestId('note-selection-copy').click()
    await page.getByRole('button', { name: 'Paste on page 2', exact: true }).click()
    const refused = page.getByTestId('note-paste-full')
    await expect
      .element(refused)
      .toHaveTextContent('Page 2 hasn’t room for these strokes. Erase something, or paste onto another page.')
    expect(refused.elements()).toHaveLength(1)
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(fetchSpy).not.toHaveBeenCalled()
    await page.getByRole('button', { name: 'Paste on page 1', exact: true }).click()
    await expect.element(refused).not.toBeInTheDocument()
    await expect.element(pageOf(1, 2)).toHaveAttribute('data-strokes', '5')
  })

  it('copies with Ctrl+C and pastes with Ctrl+V where the ink was, selecting the copies', async () => {
    await openSelecting()
    lassoRound(200, 1400, 1000, 1600)
    await expect.element(selection).toHaveFocus()
    await userEvent.keyboard('{Control>}c{/Control}')
    await userEvent.keyboard('{Escape}')
    await expect.element(selection).not.toBeInTheDocument()
    await userEvent.keyboard('{Control>}v{/Control}')
    await expect.element(notePage).toHaveAttribute('data-strokes', '4')
    await expect.element(selection).toHaveAttribute('aria-label', '1 stroke selected')
    await expect.element(selection).toHaveFocus()
    const saved = await savedStrokes(1)
    expect(saved).toEqual([black, blue, red, red])
  })
})

describe('copying ink between notes', () => {
  const OTHER_ID = '6f1c0000-0000-4000-8000-0000000000cc'

  it('pastes ink copied in one note onto page 2 of another open in the same tab, where it was copied from', async () => {
    const copiedFrom: EditorNote = {
      ...STORED,
      pages: [
        {
          id: PAGE_ID,
          page: {
            version: 1,
            strokes: [{ tool: 'pen', color: 'green', width: 'fine', points: [400, 400, 50, 600, 450, 50] }],
          },
        },
      ],
    }
    const pastedInto: EditorNote = { ...noteOfPages(2), id: OTHER_ID }
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    await mountAt(
      `/account/notes/${NOTE_ID}`,
      <>
        <NoteEditor note={copiedFrom} pageColor="auto" onCreated={vi.fn()} onReload={vi.fn()} />
        <NoteEditor note={pastedInto} pageColor="auto" onCreated={vi.fn()} onReload={vi.fn()} />
      </>,
      { viewer: { username: 'ada' } },
    )
    const selectTools = page.getByRole('button', { name: 'Select', exact: true })
    await selectTools.first().click()
    const source = page.getByRole('img', { name: 'Page 1 of 1', exact: true })
    await expect.element(source).toBeVisible()
    pointerAt('pointerdown', 'pen', 300 / 2100, 300 / 2970, {}, source)
    for (const [x, y] of [
      [800, 300],
      [800, 600],
      [300, 600],
    ])
      pointerAt('pointermove', 'pen', (x as number) / 2100, (y as number) / 2970, {}, source)
    pointerAt('pointerup', 'pen', 300 / 2100, 600 / 2970, {}, source)
    await page.getByTestId('note-selection-copy').click()
    expect(page.getByRole('button', { name: 'Paste on page 2', exact: true }).query()).toBeNull()
    await selectTools.nth(1).click()
    await page.getByRole('button', { name: 'Paste on page 2', exact: true }).click()
    await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(1)
    expect(sent()[0]).toMatchObject({
      path: `/account/notes/${OTHER_ID}`,
      body: { pageId: pastedInto.pages[1]?.id, page: { strokes: copiedFrom.pages[0]?.page.strokes } },
    })
  })
})

describe('the text read from a page', () => {
  const READ: EditorNote = {
    ...STORED,
    texts: [
      {
        pageId: PAGE_ID,
        text: 'Supply and demand\n- price rises',
        model: 'claude-haiku-5-5',
        readAt: '2026-12-08T10:00:00.000Z',
        current: true,
        own: null,
      },
    ],
  }
  const panel = page.getByTestId('note-page-text')
  const toggle = page.getByTestId('note-page-text-toggle')

  it('shows under its page with its line breaks, the model and the day, and can be hidden', async () => {
    await openEditor(READ)
    await expect.element(panel).toBeVisible()
    expect(panel.element().querySelector('[data-testid="note-page-text-body"]')?.textContent).toBe(
      'Supply and demand\n- price rises',
    )
    const day = new Date('2026-12-08T10:00:00.000Z').toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    await expect.element(page.getByTestId('note-page-text-by')).toHaveTextContent(`Read by Claude Haiku 5.5 on ${day}`)
    await expect.element(page.getByTestId('note-page-text-stale')).not.toBeInTheDocument()
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'true')
    await expectNoAxeViolations(panel.element())
    await toggle.click()
    await expect.element(panel).not.toBeInTheDocument()
    await expect.element(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('offers no Text on a page that has none', async () => {
    await openEditor(STORED)
    expect(toggle.query()).toBeNull()
  })

  it('says the page changed after it was read once ink is drawn on it, and reads it again', async () => {
    await openEditor(READ)
    const reads: unknown[] = []
    fetchSpy.mockImplementation(async (input, init) => {
      const body = JSON.parse(String(init?.body))
      if (String(input).endsWith('/ai')) {
        reads.push(body)
        return json(200, {
          action: 'read',
          text: { ...READ.texts[0], text: 'Read again', readAt: '2026-12-08T11:00:00.000Z' },
        })
      }
      return json(200, { revision: 4 })
    })
    drawLine('pen', [0.2, 0.6], [0.4, 0.6])
    await expect
      .element(page.getByTestId('note-page-text-stale'))
      .toHaveTextContent('This page changed after it was read.Read again')
    await page.getByTestId('note-page-text-read-again').click()
    await expect.element(page.getByTestId('note-page-text-body')).toHaveTextContent('Read again')
    await expect.element(page.getByTestId('note-page-text-stale')).not.toBeInTheDocument()
    expect(reads).toEqual([{ action: 'read', pageId: PAGE_ID }])
    /** The stroke was saved before the page was read, so the server read what the page shows. */
    expect(sent()[0]).toMatchObject({ path: `/account/notes/${NOTE_ID}`, body: { pageId: PAGE_ID } })
  })

  it('stays current when only the page’s template changes, as the ink it was read from is the same', async () => {
    await openEditor(READ)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    await page.getByRole('button', { name: 'Template of page 1' }).click()
    await page.getByRole('menuitemradio', { name: 'Lined' }).click()
    await expect.element(saveStatus, { timeout: 3000 }).toHaveTextContent('Saved')
    expect(page.getByTestId('note-page-text-stale').query()).toBeNull()
  })

  it('drops a page’s text when the page is deleted, so Undo brings the page back without it', async () => {
    const second = { id: '6f1c0000-0000-4000-8000-0000000000cc', page: STORED.pages[0]?.page as NotePage }
    await openEditor({
      ...READ,
      pages: [...STORED.pages, second],
      texts: [{ ...(READ.texts[0] as PageText), pageId: second.id }],
    })
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    await expect.element(panel).toBeVisible()
    await page.getByRole('button', { name: 'Delete page 2', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete page' }).click()
    await expect.element(panel).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.element(pageOf(2, 2)).toBeInTheDocument()
    expect(panel.query()).toBeNull()
  })

  it('is out of date when the server says the page changed since', async () => {
    await openEditor({ ...READ, texts: [{ ...(READ.texts[0] as PageText), current: false }] })
    await expect.element(page.getByTestId('note-page-text-stale')).toBeVisible()
  })

  it('offers AI on the note’s own page', async () => {
    await mountAt(
      `/account/notes/${NOTE_ID}`,
      <NoteEditor note={STORED} aiProvider="openai" pageColor="auto" onCreated={vi.fn()} onReload={vi.fn()} />,
      { viewer: { username: 'ada' } },
    )
    await expect.element(page.getByTestId('note-ai')).toHaveAccessibleName('Read with AI')
  })

  it('offers no AI, and no page texts, in the panel beside the reader', async () => {
    await mountAt(
      `/account/notes/${NOTE_ID}`,
      <NoteEditor
        note={READ}
        aiProvider="openai"
        layout="panel"
        pageColor="auto"
        onCreated={vi.fn()}
        onReload={vi.fn()}
      />,
      { viewer: { username: 'ada' } },
    )
    await expect.element(page.getByTestId('note-page').first()).toBeVisible()
    expect(page.getByTestId('note-ai').query()).toBeNull()
    expect(panel.query()).toBeNull()
  })
})

describe('the note editor’s text', () => {
  /** The first page, whatever the locale calls it. */
  const firstPage = page.getByTestId('note-page').first()
  const ink: Stroke = { tool: 'pen', color: 'ink', width: 'bold', points: [300, 300, 50, 900, 300, 50] }
  /** The reader's own words are accented, as data stays as it is in every language. */
  const BOOK = { slug: 'war', title: 'Ŵàŕ àńđ Ƥéàçé' }
  const TITLED: EditorNote = {
    ...STORED,
    title: 'Ŧĥé Ŵàŕ',
    pages: [{ id: PAGE_ID, page: { version: 1, strokes: [ink] } }],
  }
  const LINKED: EditorNote = {
    ...TITLED,
    link: {
      noteId: NOTE_ID,
      title: 'Ŧĥé Ŵàŕ',
      revision: 3,
      createdAt: STORED.createdAt,
      updatedAt: STORED.updatedAt,
      book: BOOK,
      kind: 'page',
      highlightId: null,
      passage: 'Ŵéłł, ƥŕîńçé',
      status: 'ok',
      strip: null,
      place: {
        chapterIndex: 5,
        chapterTitle: 'Çĥàƥţéŕ 6',
        chapter: 'chapter-6',
        page: 2,
        pageHref: '/read/war/chapter-6/2',
        label: 'Çĥ. 6 · ƥ. 2',
        position: 40,
      },
    },
  }
  const READ: EditorNote = {
    ...TITLED,
    texts: [
      {
        pageId: PAGE_ID,
        text: 'Ŝûƥƥłý àńđ đéɱàńđ',
        model: 'claude-haiku-5-5',
        readAt: '2026-12-08T10:00:00.000Z',
        current: true,
        own: null,
      },
    ],
  }
  const ATTACH: NoteAttachment = {
    link: { book: 'war', position: { chapter: 'chapter-6', page: 2 } },
    bookTitle: BOOK.title,
  }

  async function openText(locale: TestLocale, note: EditorNote | null, attach: NoteAttachment | null = null) {
    const router = await mountAt(
      note ? `/account/notes/${note.id}` : '/account/notes/new',
      <NoteEditor
        note={note}
        attach={attach}
        pageColor="auto"
        aiProvider="anthropic"
        onCreated={() => {}}
        onReload={() => {}}
      />,
      { viewer: { username: 'ŵŕîţéŕ' }, locale },
    )
    await expect.element(firstPage).toBeVisible()
    return router
  }

  /** Presses Rename, the button beside the title, whatever the locale calls it. */
  const startRenaming = () => (page.getByTestId('note-title').element().nextElementSibling as HTMLElement).click()

  /** Draws a stroke on the first page, then waits for `testId` to show what the save came to. */
  async function drawUntil(testId: string) {
    drawLine('pen', [0.2, 0.5], [0.4, 0.5], firstPage)
    await expect.element(page.getByTestId(testId), { timeout: 4000 }).toBeVisible()
  }

  /** A save refused with `body`, for good. */
  const refused = (status: number, body: unknown) => async (locale: TestLocale) => {
    await openText(locale, TITLED)
    fetchSpy.mockImplementation(async () => json(status, body))
    await drawUntil('note-not-saved')
  }

  /** A new note's create refused with `body`, for good. */
  const createRefused =
    (status: number, body: unknown, attach: NoteAttachment | null) => async (locale: TestLocale) => {
      await openText(locale, null, attach)
      fetchSpy.mockImplementation(async () => json(status, body))
      await drawUntil('note-not-saved')
    }

  const EDITOR_STATES: [string, (locale: TestLocale) => Promise<void>][] = [
    [
      'a new note',
      async (locale) => {
        await openText(locale, null)
      },
    ],
    [
      'a new note for a book',
      async (locale) => {
        await openText(locale, null, ATTACH)
      },
    ],
    [
      'renaming',
      async (locale) => {
        await openText(locale, TITLED)
        startRenaming()
        await expect.element(page.getByTestId('note-title-input')).toBeVisible()
      },
    ],
    [
      'a rename refused',
      async (locale) => {
        await openText(locale, TITLED)
        fetchSpy.mockImplementation(async () => json(500, { error: 'failed' }))
        startRenaming()
        await expect.element(page.getByTestId('note-title-input')).toBeVisible()
        await userEvent.keyboard('{Enter}')
        await expect.element(page.getByTestId('note-title-error')).toBeVisible()
      },
    ],
    [
      'asking before a delete',
      async (locale) => {
        await openText(locale, TITLED)
        await page.getByTestId('note-delete').click()
        await expect.element(page.getByRole('dialog')).toBeVisible()
      },
    ],
    [
      'asking before a detach',
      async (locale) => {
        await openText(locale, LINKED)
        await page.getByTestId('note-link-detach').click()
        await expect.element(page.getByRole('dialog')).toBeVisible()
      },
    ],
    [
      'a detach refused',
      async (locale) => {
        await openText(locale, LINKED)
        fetchSpy.mockImplementation(async () => json(500, { error: 'failed' }))
        await page.getByTestId('note-link-detach').click()
        await page.getByTestId('note-detach-confirm').click()
        await expect.element(page.getByTestId('note-detach-error')).toBeVisible()
      },
    ],
    [
      'asking before deleting a page with ink',
      async (locale) => {
        await openText(locale, noteOfPages(2, [ink]))
        await page.getByTestId('note-page-delete').first().click()
        await expect.element(page.getByRole('dialog')).toBeVisible()
      },
    ],
    [
      'choosing a page’s template',
      async (locale) => {
        await openText(locale, TITLED)
        await page.getByTestId('note-page-template').click()
        await expect.element(page.getByRole('menu')).toBeVisible()
      },
    ],
    [
      'with ink selected and copied',
      async (locale) => {
        await openText(locale, TITLED)
        await page.getByTestId('note-tool').nth(3).click()
        await page.getByTestId('note-select-all').click()
        await page.getByTestId('note-selection-copy').click()
        await expect.element(page.getByTestId('note-page-paste')).toBeVisible()
      },
    ],
    [
      'with a highlighter stroke selected',
      async (locale) => {
        await openText(locale, {
          ...TITLED,
          pages: [{ id: PAGE_ID, page: { version: 1, strokes: [{ ...ink, tool: 'highlighter', color: 'yellow' }] } }],
        })
        await page.getByTestId('note-tool').nth(3).click()
        await page.getByTestId('note-select-all').click()
        await expect.element(page.getByTestId('note-selection')).toBeVisible()
      },
    ],
    [
      'with the highlighter in hand',
      async (locale) => {
        await openText(locale, TITLED)
        await page.getByTestId('note-tool').nth(1).click()
        await expect.element(page.getByTestId('note-tool').nth(1)).toHaveAttribute('aria-pressed', 'true')
      },
    ],
    [
      'a paste refused for want of room',
      async (locale) => {
        const tiny = (i: number): Stroke => ({ tool: 'pen', color: 'ink', width: 'fine', points: [i % 2000, 2900, 50] })
        const crowded = Array.from({ length: MAX_STROKES_PER_PAGE - 1 }, (_, i) => tiny(i))
        const second = noteOfPages(2).pages[1]?.id ?? ''
        await openText(locale, {
          ...TITLED,
          pages: [
            { id: PAGE_ID, page: { version: 1, strokes: [ink, ink] } },
            { id: second, page: { version: 1, strokes: crowded } },
          ],
        })
        await page.getByTestId('note-tool').nth(3).click()
        await page.getByTestId('note-select-all').first().click()
        await page.getByTestId('note-selection-copy').click()
        await page.getByTestId('note-page-paste').nth(1).click()
        await expect.element(page.getByTestId('note-paste-full')).toBeVisible()
      },
    ],
    [
      'with a full page',
      async (locale) => {
        await openText(locale, { ...TITLED, pages: [{ id: PAGE_ID, page: FULL_PAGE }] })
        await expect.element(page.getByTestId('note-full')).toBeVisible()
      },
    ],
    [
      'at the page limit',
      async (locale) => {
        await openText(locale, noteOfPages(50))
        await expect.element(page.getByTestId('note-page-limit')).toBeVisible()
      },
    ],
    [
      'saving',
      async (locale) => {
        await openText(locale, TITLED)
        fetchSpy.mockImplementation(() => new Promise(() => {}))
        drawLine('pen', [0.2, 0.5], [0.4, 0.5], firstPage)
        await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(1)
      },
    ],
    [
      'saved',
      async (locale) => {
        await openText(locale, TITLED)
        fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
        drawLine('pen', [0.2, 0.5], [0.4, 0.5], firstPage)
        await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(1)
        await expect.poll(() => page.getByTestId('note-save-status').element().textContent).not.toMatch(/…/)
      },
    ],
    [
      'retrying a save',
      async (locale) => {
        await openText(locale, TITLED)
        fetchSpy.mockResolvedValueOnce(json(500, { error: 'failed' })).mockImplementation(() => new Promise(() => {}))
        drawLine('pen', [0.2, 0.5], [0.4, 0.5], firstPage)
        await expect.poll(() => fetchSpy.mock.calls.length, { timeout: 3000 }).toBe(1)
        await expect.poll(() => page.getByTestId('note-save-status').element().textContent).toMatch(/,/)
      },
    ],
    [
      'after a conflict',
      async (locale) => {
        await openText(locale, TITLED)
        fetchSpy.mockImplementation(async () => json(409, { error: 'conflict' }))
        await drawUntil('note-conflict')
      },
    ],
    ['refused past the notes an account keeps', createRefused(409, { error: 'quota', scope: 'notes' }, null)],
    ['refused past the pages an account keeps', refused(409, { error: 'quota', scope: 'pages' })],
    ['refused as too large', refused(413, { error: 'too_large' })],
    ['refused as not understood', refused(400, { error: 'invalid' })],
    ['refused as deleted', refused(404, { error: 'not_found' })],
    ['refused as signed out', refused(401, { error: 'signed_out' })],
    [
      'refused as the highlight has a note',
      createRefused(409, { error: 'linked', noteId: '6f1c0000-0000-4000-8000-0000000000cc' }, ATTACH),
    ],
    ['refused as its place is gone', createRefused(404, { error: 'not_found' }, ATTACH)],
    [
      'with the text read from a page',
      async (locale) => {
        await openText(locale, READ)
        await expect.element(page.getByTestId('note-page-text')).toBeVisible()
      },
    ],
    [
      'with a page changed since it was read, read again in vain',
      async (locale) => {
        await openText(locale, READ)
        fetchSpy.mockImplementation(async (input) =>
          String(input).endsWith('/ai') ? json(422, { error: 'empty' }) : json(200, { revision: 4 }),
        )
        drawLine('pen', [0.2, 0.6], [0.4, 0.6], firstPage)
        await expect.element(page.getByTestId('note-page-text-stale')).toBeVisible()
        await page.getByTestId('note-page-text-read-again').click()
        await expect.element(page.getByTestId('note-page-text-problem')).toBeVisible()
      },
    ],
  ]

  it.each(EDITOR_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    await show('en')
    expect(withoutDays(visibleText(document.body))).toMatchSnapshot()
  })

  it.each(EDITOR_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    await show('en-XA')
    timesAsIso()
    /** The model's name, and the title of the notes of several pages, Ideas, which is the reader's own. */
    expect(untranslatedWords(visibleText(document.body), ['Claude', 'Haiku', 'Ideas'])).toEqual([])
  })

  it('says why saving stopped in the pseudo-locale, for every refusal, with its limits in the page’s locale', () => {
    const pseudo = testI18n('en-XA')
    const texts = NOTE_PROBLEMS.map((problem) => pseudo._(stoppedText(problem, 'en-XA')))
    expect(untranslatedWords(texts)).toEqual([])
    expect(testI18n('en')._(stoppedText('quota', 'de'))).toMatch(/^You already have 1\.000 notes/)
  })

  it('names an untitled note by the day it was made, in the page’s locale', async () => {
    await openText('en-XA', { ...TITLED, title: null })
    const day = new Date(TITLED.createdAt).toLocaleDateString('en-XA', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    await expect.element(page.getByTestId('note-title')).toHaveTextContent(day)
  })

  it('asks in the pseudo-locale before leaving with a change not yet saved', async () => {
    const router = await openText('en-XA', TITLED)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    drawLine('pen', [0.2, 0.5], [0.4, 0.5], firstPage)
    void router.navigate({ to: '/library' })
    await expect.poll(() => confirm.mock.calls.length).toBe(1)
    expect(untranslatedWords([String(confirm.mock.calls[0]?.[0])])).toEqual([])
  })

  it('asks in English, as it did before translation, before leaving with a change not yet saved', async () => {
    const { router } = await openEditor(STORED)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    drawLine('pen', [0.2, 0.5], [0.4, 0.5])
    void router.navigate({ to: '/library' })
    await expect.poll(() => confirm.mock.calls.length).toBe(1)
    expect(confirm.mock.calls[0]?.[0]).toBe('This note has changes that aren’t saved yet. Leave anyway?')
  })
})

/** Every refusal that stops saving for good, as the editor says it; a conflict has its own notice. */
const NOTE_PROBLEMS: Exclude<NoteProblem, 'conflict'>[] = [
  'signed_out',
  'not_found',
  'invalid',
  'too_large',
  'quota',
  'page_quota',
  'limited',
  'linked',
  'offline',
  'failed',
]

/** A day written out, which Intl words in the page's locale and the device's zone: kept out of the snapshots. */
const DAY = /\b(\d{1,2} \p{L}+ \d{4}|\p{L}+ \d{1,2}, \d{4})\b/gu
const withoutDays = (texts: string[]) => texts.map((text) => text.replace(DAY, '‹day›'))

describe('NoteEditor in a book’s text', () => {
  const paper = page.getByRole('img', { name: 'Note page' })
  const ATTACH: NoteAttachment = {
    link: {
      book: 'essays',
      position: { chapter: 'history', page: 1 },
      from: { offset: 20, opening: 'There is one mind' },
    },
    bookTitle: 'Essays',
  }

  /** The editor in its strip layout, 525 px wide, so a page unit is a quarter of a pixel. */
  async function openStrip(
    note: EditorNote | null,
    options: Partial<Pick<StripOptions, 'fingers' | 'staysOpen'>> = {},
  ) {
    const handle = createRef<NoteEditorHandle>()
    const strip = {
      fingers: false,
      onPen: vi.fn(),
      onGrown: vi.fn(),
      staysOpen: () => false,
      onStayed: vi.fn(),
      onOpenNote: vi.fn(),
      controls: <button type="button">Done</button>,
      ...options,
    }
    const router = await mountAt(
      '/read/essays/history',
      <div style={{ width: 525 }}>
        <NoteEditor
          layout="strip"
          note={note}
          attach={note ? null : ATTACH}
          pageColor="light"
          onCreated={() => {}}
          onReload={() => {}}
          strip={strip}
          handle={handle}
        />
      </div>,
      { viewer: { username: 'ada' } },
    )
    await expect.element(paper).toBeVisible()
    const editor = () => {
      if (!handle.current) throw new Error('No editor')
      return handle.current
    }
    return { strip, router, editor }
  }
  const heightInUnits = () => {
    const box = paper.element().getBoundingClientRect()
    return Math.round((box.height / box.width) * 2100)
  }

  it('shows the first page alone, cropped with room below its ink, without what its own page is for', async () => {
    const stored = { ...noteOfPages(3), pages: [STORED.pages[0], ...noteOfPages(2).pages].flatMap((p) => p ?? []) }
    await openStrip(stored)
    /** The ink reaches 900 and 12 for its width; 60 is the margin, and 300 the room to go on. */
    expect(heightInUnits()).toBe(1272)
    await expect.element(page.getByRole('group', { name: 'Drawing tools' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Done' })).toBeVisible()
    for (const id of ['note-page-caption', 'note-page-menu', 'note-add-page', 'note-title', 'note-back', 'note-delete'])
      expect([id, page.getByTestId(id).query()]).toEqual([id, null])
    expect(page.getByRole('group', { name: 'Page colour' }).query()).toBeNull()
  })

  it('saves the first page alone, leaving the note’s other pages as they are', async () => {
    const stored = noteOfPages(3)
    const { editor } = await openStrip(stored)
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    drawLine('pen', [0.1, 0.1], [0.5, 0.1], paper)
    expect(await editor().settle()).toMatchObject({ saved: true, changed: true })
    expect(await editor().settle()).toMatchObject({ saved: true, changed: false })
    expect(sent()).toEqual([
      {
        path: `/account/notes/${NOTE_ID}`,
        body: { pageId: stored.pages[0]?.id, page: { version: 1, strokes: [expect.any(Object)] }, revision: 3 },
      },
    ])
    expect(editor().page().strokes).toHaveLength(1)
  })

  it('starts on a blank page, which isn’t stored until it is drawn on, then is, attached to its paragraph', async () => {
    const { editor } = await openStrip(null)
    expect(heightInUnits()).toBe(700)
    expect(await editor().settle()).toMatchObject({ saved: true, changed: false })
    expect(sent()).toEqual([])
    fetchSpy.mockImplementationOnce(answerCreated).mockImplementation(async () => json(200, { revision: 2 }))
    drawLine('pen', [0.1, 0.1], [0.5, 0.1], paper)
    expect(await editor().settle()).toMatchObject({ saved: true, changed: true })
    const [created, saved] = sent()
    expect(created).toMatchObject({ path: '/account/notes', body: { link: ATTACH.link } })
    expect(saved?.body.page).toMatchObject({ template: 'blank', strokes: [expect.any(Object)] })
  })

  it('grows as a stroke ends, never during it, and doesn’t shrink when the ink goes', async () => {
    const { strip } = await openStrip({ ...STORED, pages: noteOfPages(1).pages })
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    expect(strip.onGrown).toHaveBeenCalledTimes(1)
    pointerAt('pointerdown', 'pen', 0.2, 0.1, {}, paper)
    pointerAt('pointermove', 'pen', 0.2, 0.9, {}, paper)
    expect(heightInUnits()).toBe(700)
    pointerAt('pointerup', 'pen', 0.2, 0.9, {}, paper)
    /** The stroke reached 630, and 7 for its width. */
    await expect.poll(heightInUnits).toBe(997)
    expect(strip.onGrown).toHaveBeenCalledTimes(2)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.element(paper).toHaveAttribute('data-strokes', '0')
    expect(heightInUnits()).toBe(997)
  })

  it('says where more pages are at the end of the page', async () => {
    const low: Stroke = { tool: 'pen', color: 'ink', width: 'medium', points: [10, 2800, 50] }
    const { strip } = await openStrip({ ...STORED, pages: noteOfPages(1, [low]).pages })
    expect(heightInUnits()).toBe(2970)
    await expect
      .element(page.getByRole('link', { name: 'Open the note to add pages' }))
      .toHaveAttribute('href', `/account/notes/${NOTE_ID}`)
    await page.getByRole('link', { name: 'Open the note to add pages' }).click()
    expect(strip.onOpenNote).toHaveBeenCalledTimes(1)
  })

  it('draws with a finger when it may, says when a pen is used, and offers Select all', async () => {
    const { strip } = await openStrip(STORED, { fingers: true })
    fetchSpy.mockImplementation(async () => json(200, { revision: 4 }))
    drawLine('touch', [0.1, 0.1], [0.5, 0.1], paper)
    await expect.element(paper).toHaveAttribute('data-strokes', '3')
    expect(strip.onPen).not.toHaveBeenCalled()
    drawLine('pen', [0.1, 0.1], [0.5, 0.1], paper)
    expect(strip.onPen).toHaveBeenCalled()
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.getByRole('button', { name: 'Select all on page 1' }).click()
    await expect.element(page.getByRole('group', { name: '4 strokes selected' })).toHaveFocus()
  })

  it('asks before leaving only once a save has failed, and only for an address that closes it', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { strip, router, editor } = await openStrip(STORED, { staysOpen: (path) => path.endsWith('/2') })
    const slow = Promise.withResolvers<Response>()
    fetchSpy.mockImplementationOnce(() => slow.promise)
    drawLine('pen', [0.1, 0.1], [0.5, 0.1], paper)
    const settled = editor().settle()
    await router.navigate({ href: '/read/essays/history' })
    expect(confirm).not.toHaveBeenCalled()
    slow.reject(new TypeError('Network connection lost'))
    expect(await settled).toMatchObject({ saved: false, changed: true })
    await router.navigate({ href: '/read/essays/history/2' })
    expect(confirm).not.toHaveBeenCalled()
    void router.navigate({ href: '/read/essays/self-reliance' })
    await expect.poll(() => strip.onStayed.mock.calls.length).toBe(1)
    expect(confirm).toHaveBeenCalledWith('This note has changes that aren’t saved yet. Leave anyway?')
    expect(router.state.location.pathname).toBe('/read/essays/history/2')
  })

  it('answers that a conflict isn’t saved, and ends without saving once discarded', async () => {
    const { editor } = await openStrip(STORED)
    fetchSpy.mockImplementation(async () => json(409, { error: 'conflict' }))
    drawLine('pen', [0.1, 0.1], [0.5, 0.1], paper)
    expect(await editor().settle()).toMatchObject({ saved: false, changed: true })
    expect(await editor().settle()).toMatchObject({ saved: false, changed: true })
    await expect.element(page.getByTestId('note-conflict')).toBeVisible()
    editor().discard()
    expect(await editor().settle()).toMatchObject({ changed: false })
    expect(sent()).toHaveLength(1)
  })
})

/** The editor, taken away and opened afresh, as a panel beside the reader does. */
function Closable({ controls, onSettled }: { controls: VisibilityControls; onSettled: () => void }) {
  const [open, setOpen] = useState(true)
  controls.show = setOpen
  if (!open) return <p>Closed</p>
  return <NoteEditor note={STORED} pageColor="auto" onCreated={() => {}} onReload={() => {}} onSettled={onSettled} />
}

describe('NoteEditor as it closes', () => {
  it('says once the last change is saved, and nothing when there was none', async () => {
    const onSettled = vi.fn()
    const controls: VisibilityControls = {}
    await mountAt('/read/essays/history', <Closable controls={controls} onSettled={onSettled} />)
    await expect.element(notePage).toBeVisible()
    controls.show?.(false)
    await expect.element(page.getByText('Closed')).toBeVisible()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(onSettled).not.toHaveBeenCalled()

    const answer = Promise.withResolvers<Response>()
    fetchSpy.mockImplementation(() => answer.promise)
    controls.show?.(true)
    await expect.element(notePage).toBeVisible()
    drawLine('pen', [0.1, 0.1], [0.5, 0.1])
    controls.show?.(false)
    await expect.poll(() => sent().length).toBe(1)
    expect(onSettled).not.toHaveBeenCalled()
    answer.resolve(json(200, { revision: 4 }))
    await expect.poll(() => onSettled.mock.calls.length).toBe(1)
  })
})
