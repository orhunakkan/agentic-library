import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { NOTE_TEXT } from '~/client/features/notes/NoteAi'
import { NoteEditor } from '~/client/features/notes/NoteEditor'
import { SAVING_TEXT } from '~/client/features/notes/PageTextPanel'
import type { AiProvider } from '~/shared/lib/ai-models'
import type { PageText } from '~/shared/notes/ai-contract'
import type { EditorNote, NoteLinkView } from '~/shared/notes/contract'
import type { NotePage } from '~/shared/notes/format'
import { reportSentBy, takingReports } from '../../../../support/client/ai-reports'
import { json } from '../../../../support/client/answers'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, testI18n, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mountAt } from '../../../../support/client/router'

const NOTE_ID = '6f1c0000-0000-4000-8000-0000000000aa'
const pageId = (n: number) => `6f1c0000-0000-4000-8000-${String(n).padStart(12, '0')}`
const AI_PATH = `/account/notes/${NOTE_ID}/ai`

const INKED: NotePage = {
  version: 1,
  strokes: [{ tool: 'pen', color: 'ink', width: 'bold', points: [300, 300, 50, 900, 300, 50] }],
}
const EMPTY: NotePage = { version: 1, strokes: [] }

const textOf = (id: string, text = `Text of ${id.slice(-2)}`): PageText => ({
  pageId: id,
  text,
  model: 'claude-haiku-5-5',
  readAt: '2026-12-08T10:00:00.000Z',
  current: true,
  own: null,
})

/** A stored note of these pages, numbered from 1, with `texts` already read. */
function noteOf(pages: NotePage[], texts: PageText[] = [], link: NoteLinkView | null = null): EditorNote {
  return {
    id: NOTE_ID,
    title: 'Lecture',
    pages: pages.map((notePage, i) => ({ id: pageId(i + 1), page: notePage })),
    revision: 2,
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-12-08T09:00:00.000Z',
    link,
    texts,
  }
}

const LINK: NoteLinkView = {
  noteId: NOTE_ID,
  title: 'Lecture',
  revision: 2,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-12-08T09:00:00.000Z',
  book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
  kind: 'page',
  highlightId: null,
  passage: 'It is a truth universally acknowledged',
  status: 'ok',
  strip: null,
  place: {
    chapterIndex: 0,
    chapterTitle: 'Chapter 1',
    chapter: 'chapter-1',
    page: 1,
    pageHref: 'chapter-1.xhtml',
    label: 'Chapter 1, page 1',
    position: 0,
  },
}

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('No answer was set up'))
})

type Body = {
  action: string
  pageId?: string
  origin?: string
  position?: unknown
  book?: string
  text?: string
  basedOn?: string | null
  revision?: number
  question?: string
  turns?: { question: string; answer: string }[]
}

/** Answers the note's AI requests with `answer`, and a saved card to each card save; keeps what was sent. */
function serve(answer: (body: Body, signal?: AbortSignal | null) => Promise<Response> | Response) {
  const sent: { path: string; body: Body }[] = []
  fetchSpy.mockImplementation(async (input, init) => {
    const path = String(input)
    const body = JSON.parse(String(init?.body ?? 'null')) as Body
    sent.push({ path, body })
    if (path === AI_PATH) return answer(body, init?.signal)
    if (path === '/account/flashcards/new') return json(201, { card: { id: 'card' }, existed: false })
    throw new TypeError(`Unexpected request to ${path}`)
  })
  return { sent, reads: () => sent.filter((s) => s.body.action === 'read').map((s) => s.body.pageId) }
}

async function openEditor(note: EditorNote, aiProvider: AiProvider = 'anthropic') {
  const router = await mountAt(
    `/account/notes/${note.id}`,
    <NoteEditor note={note} pageColor="light" aiProvider={aiProvider} onCreated={vi.fn()} onReload={vi.fn()} />,
    { viewer: { username: 'ada' } },
  )
  await expect.element(page.getByTestId('note-page').first()).toBeVisible()
  return router
}

const openDialog = async () => {
  await page.getByTestId('note-ai').click()
  await expect.element(page.getByRole('dialog')).toBeVisible()
}

describe('Read with AI', () => {
  it('reads each inked page without current text, in order, showing progress, and shows each text', async () => {
    const note = noteOf([INKED, INKED, EMPTY, INKED, INKED], [textOf(pageId(2))])
    const waiting: (() => void)[] = []
    const server = serve(async (body) => {
      await new Promise<void>((resolve) => waiting.push(resolve))
      return json(200, { action: 'read', text: textOf(body.pageId ?? '') })
    })
    await openEditor(note)
    await openDialog()
    await expect
      .element(page.getByTestId('note-ai-sent'))
      .toHaveTextContent(
        'Folio draws each page as an image and sends it to Anthropic on your key. If the page changed after you corrected its text, your text goes with the image. The text that comes back is kept with the note. A question goes there too, with the text of the pages and your earlier questions and their answers.',
      )
    await expectNoAxeViolations(page.getByRole('dialog').element())
    await page.getByTestId('note-ai-read').click()
    for (const [n, total] of [
      [1, 3],
      [2, 3],
      [3, 3],
    ]) {
      await expect.element(page.getByTestId('note-ai-progress')).toHaveTextContent(`Reading page ${n} of ${total}…`)
      await vi.waitFor(() => expect(waiting).toHaveLength(1))
      waiting.shift()?.()
    }
    await expect.element(page.getByTestId('note-ai-done')).toBeVisible()
    expect(server.reads()).toEqual([pageId(1), pageId(4), pageId(5)])
    await page.getByRole('button', { name: 'Close' }).click()
    await expect.element(page.getByTestId('note-page-text-body').nth(2)).toHaveTextContent('Text of 04')
  })

  it('stops between pages when the reader presses Stop, keeping what it read', async () => {
    const note = noteOf([INKED, INKED, INKED])
    const waiting: (() => void)[] = []
    const server = serve(async (body, signal) => {
      await new Promise<void>((resolve, reject) => {
        waiting.push(resolve)
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
      return json(200, { action: 'read', text: textOf(body.pageId ?? '') })
    })
    await openEditor(note)
    await openDialog()
    await page.getByTestId('note-ai-read').click()
    await vi.waitFor(() => expect(waiting).toHaveLength(1))
    waiting.shift()?.()
    await expect.element(page.getByTestId('note-ai-progress')).toHaveTextContent('Reading page 2 of 3…')
    await page.getByTestId('note-ai-stop').click()
    await expect.element(page.getByTestId('note-ai-progress')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('note-ai-problem')).not.toBeInTheDocument()
    expect(server.reads()).toEqual([pageId(1), pageId(2)])
    await expect.element(page.getByTestId('note-ai-read')).toBeEnabled()
  })

  it('stops while the note is still saving, before any page is sent', async () => {
    /** The page list's save never arrives, so it is retried and the note stays unsaved. */
    const server = serve(() => json(200, { action: 'read', text: textOf(pageId(1)) }))
    await openEditor(noteOf([INKED]))
    await page.getByTestId('note-add-page').click()
    await openDialog()
    await page.getByTestId('note-ai-read').click()
    await expect.element(page.getByTestId('note-ai-progress')).toHaveTextContent('Saving the note…')
    await page.getByTestId('note-ai-stop').click()
    await expect.element(page.getByTestId('note-ai-progress')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('note-ai-read')).toBeEnabled()
    await expect.element(page.getByTestId('note-ai-problem')).not.toBeInTheDocument()
    expect(server.reads()).toEqual([])
  })

  it('sends a reader with no key to API keys', async () => {
    serve(() => json(409, { error: 'no_key' }))
    await openEditor(noteOf([INKED]))
    await openDialog()
    await page.getByTestId('note-ai-read').click()
    await expect
      .element(page.getByTestId('note-ai-problem'))
      .toHaveTextContent('AI needs your own key or endpoint. Add a key or endpoint')
    await expect
      .element(page.getByRole('link', { name: 'Add a key or endpoint' }))
      .toHaveAttribute('href', '/account/api-keys')
  })

  it('says when the model didn’t read the page, stopping at that page', async () => {
    const server = serve(() => json(502, { error: 'no_vision' }))
    await openEditor(noteOf([INKED, INKED]), 'compatible')
    await openDialog()
    await expect
      .element(page.getByTestId('note-ai-sent'))
      .toHaveTextContent(
        'Folio draws each page as an image and sends it to your own endpoint. If the page changed after you corrected its text, your text goes with the image. The text that comes back is kept with the note. A question goes there too, with the text of the pages and your earlier questions and their answers.',
      )
    await page.getByTestId('note-ai-read').click()
    await expect
      .element(page.getByTestId('note-ai-problem'))
      .toHaveTextContent(
        'Your model didn’t read the page. If you use your own endpoint, choose a model that reads images.',
      )
    expect(server.reads()).toEqual([pageId(1)])
  })

  it('says when the hour’s limit is reached, and when to try again', async () => {
    serve(() => json(429, { error: 'rate', retryAt: '2026-12-08T11:30:00.000Z' }))
    await openEditor(noteOf([INKED]))
    await openDialog()
    await page.getByTestId('note-ai-read').click()
    await expect
      .poll(() => page.getByTestId('note-ai-problem').query()?.textContent)
      .toMatch(/^You’ve used AI on notes a lot this hour\. Try again at .+\.$/)
  })

  it('reads the pages that need it, then shows the note’s summary, which can be copied', async () => {
    const server = serve((body) =>
      body.action === 'read'
        ? json(200, { action: 'read', text: textOf(body.pageId ?? '') })
        : json(200, { action: 'summary', summary: 'A lecture on prices.\n\n- Supply\n- Demand', model: 'm' }),
    )
    await openEditor(noteOf([INKED, INKED], [textOf(pageId(1))]))
    await openDialog()
    await page.getByTestId('note-ai-summary').click()
    await expect.element(page.getByTestId('note-ai-summary-text')).toBeVisible()
    expect(page.getByTestId('note-ai-summary-text').element().textContent).toBe(
      'A lecture on prices.\n\n- Supply\n- Demand',
    )
    expect(server.sent.map((s) => s.body.action)).toEqual(['read', 'summary'])
    expect(server.reads()).toEqual([pageId(2)])
    await page.getByTestId('note-ai-copy').click()
    await expect.poll(() => page.getByTestId('note-ai-copied').query()?.textContent).toMatch(/^(Copied|Couldn’t copy)/)
  })

  it('reads again the pages the server says are unread, then summarises', async () => {
    let summaries = 0
    const server = serve((body) => {
      if (body.action === 'read') return json(200, { action: 'read', text: textOf(body.pageId ?? '') })
      summaries++
      return summaries === 1
        ? json(409, { error: 'unread', pageIds: [pageId(1)] })
        : json(200, { action: 'summary', summary: 'Read again, then summarised.', model: 'm' })
    })
    await openEditor(noteOf([INKED], [textOf(pageId(1))]))
    await openDialog()
    await page.getByTestId('note-ai-summary').click()
    await expect.element(page.getByTestId('note-ai-summary-text')).toHaveTextContent('Read again, then summarised.')
    expect(server.sent.map((s) => s.body.action)).toEqual(['summary', 'read', 'summary'])
  })

  it('offers flashcards only for a note attached to a book, saying why', async () => {
    serve(() => json(500, { error: 'failed' }))
    await openEditor(noteOf([INKED]))
    await openDialog()
    await expect.element(page.getByTestId('note-ai-cards')).toBeDisabled()
    await expect
      .element(page.getByTestId('note-ai-cards-why'))
      .toHaveTextContent('Flashcards belong to a book. This works for notes started from a book’s page or a highlight.')
  })

  it('makes flashcards for an attached note and saves them to its book, from the note', async () => {
    const position = { chapter: 'chapter-1', page: 1 }
    const server = serve((body) =>
      body.action === 'read'
        ? json(200, { action: 'read', text: textOf(body.pageId ?? '') })
        : json(200, {
            action: 'cards',
            cards: [
              { front: 'What is supply?', back: 'What sellers offer.' },
              { front: 'What is demand?', back: 'What buyers want.' },
            ],
            book: { slug: 'pride-and-prejudice', title: 'Pride and Prejudice' },
            position,
            model: 'm',
          }),
    )
    await openEditor(noteOf([INKED], [], LINK))
    await openDialog()
    await page.getByTestId('note-ai-cards').click()
    await expect
      .element(page.getByTestId('note-ai-card').first())
      .toHaveTextContent('What is supply?What sellers offer.Save')
    await page.getByTestId('ask-save-card').first().click()
    await expect.element(page.getByTestId('ask-save-card').first()).toHaveTextContent('Saved')
    await page.getByTestId('cards-save-all').click()
    await expect.element(page.getByTestId('cards-saved')).toHaveTextContent('Saved 2')
    const saves = server.sent.filter((s) => s.path === '/account/flashcards/new').map((s) => s.body)
    expect(saves).toEqual([
      { book: 'pride-and-prejudice', front: 'What is supply?', back: 'What sellers offer.', position, origin: 'note' },
      { book: 'pride-and-prejudice', front: 'What is demand?', back: 'What buyers want.', position, origin: 'note' },
    ])
  })

  it('reads nothing when every inked page has current text', async () => {
    const server = serve(() => json(500, { error: 'failed' }))
    await openEditor(noteOf([INKED, EMPTY], [textOf(pageId(1))]))
    await openDialog()
    await userEvent.click(page.getByTestId('note-ai-read'))
    await expect.element(page.getByTestId('note-ai-done')).toBeVisible()
    expect(server.sent).toEqual([])
  })
})

describe('a report of what AI wrote about a note', () => {
  const open = async (link: NoteLinkView | null = null) => {
    await mountAt(
      `/account/notes/${NOTE_ID}`,
      takingReports(
        <NoteEditor
          note={noteOf([INKED], [textOf(pageId(1))], link)}
          pageColor="light"
          aiProvider="anthropic"
          onCreated={vi.fn()}
          onReload={vi.fn()}
        />,
      ),
      { viewer: { username: 'ada' } },
    )
    await openDialog()
  }

  it('sends the summary, from a dialog above the note’s own', async () => {
    serve(() => json(200, { action: 'summary', summary: 'A summary.', model: 'm' }))
    await open()
    await page.getByTestId('note-ai-summary').click()
    expect(await reportSentBy(page.getByTestId('ai-report'))).toEqual({
      surface: 'note',
      reason: 'other',
      answer: 'A summary.',
    })
    /** The note's dialog is still open beneath, with the focus back on the button in it. */
    await expect.element(page.getByTestId('note-ai-summary-text')).toBeVisible()
    await expect.element(page.getByTestId('ai-report')).toHaveFocus()
  })

  it('closes alone with Escape, leaving the summary', async () => {
    serve(() => json(200, { action: 'summary', summary: 'A summary.', model: 'm' }))
    await open()
    await page.getByTestId('note-ai-summary').click()
    await page.getByTestId('ai-report').click()
    await expect.element(page.getByTestId('ai-report-send')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(page.getByTestId('ai-report-send')).not.toBeInTheDocument()
    await expect.element(page.getByTestId('note-ai-summary-text')).toBeVisible()
  })

  it('sends the flashcards', async () => {
    const cards = [
      { front: 'Who?', back: 'Ada.' },
      { front: 'Why?', back: 'To count.' },
    ]
    const position = { chapter: 'chapter-1', page: 1 }
    serve(() => json(200, { action: 'cards', cards, book: LINK.book, position, model: 'm' }))
    await open(LINK)
    await page.getByTestId('note-ai-cards').click()
    expect(await reportSentBy(page.getByTestId('ai-report'))).toEqual({
      surface: 'note',
      reason: 'other',
      answer: 'Who?\nAda.\n\nWhy?\nTo count.',
    })
  })

  it('sends an answer without the question', async () => {
    serve(() => json(200, { action: 'ask', answer: 'On page 1.', pages: [1], model: 'm' }))
    await open()
    await page.getByTestId('note-ai-question').fill('Where is it?')
    await page.getByTestId('note-ai-ask').click()
    expect(await reportSentBy(page.getByTestId('ai-report'))).toEqual({
      surface: 'note',
      reason: 'other',
      answer: 'On page 1.',
    })
  })
})

describe('a question about the note', () => {
  const box = page.getByTestId('note-ai-question')
  const send = page.getByTestId('note-ai-ask')
  const turn = page.getByTestId('note-ai-turn')
  const answering = (body: Body, pages = [1]) =>
    body.action === 'read'
      ? json(200, { action: 'read', text: textOf(body.pageId ?? '') })
      : json(200, { action: 'ask', answer: `Answer to ${body.question}`, pages, model: 'm' })

  it('reads the pages that need it, then shows the answer with Copy, and sends the turns before a follow-up', async () => {
    const server = serve((body) => answering(body))
    await openEditor(noteOf([INKED, INKED], [textOf(pageId(1))]))
    await openDialog()
    await expect.element(box).toHaveAccessibleName('Ask about this note')
    await expect.element(send).toBeDisabled()
    await box.fill('  ')
    await expect.element(send).toBeDisabled()
    expect(server.sent).toEqual([])
    await box.fill(' Why? ')
    await send.click()
    await expect.element(turn).toBeVisible()
    await expect.element(turn.getByTestId('note-ai-answer')).toHaveTextContent('Answer to Why?')
    await expect.element(box).toHaveValue('')
    await expect.element(box).toHaveFocus()
    await expect
      .element(page.getByTestId('note-ai-turns-kept'))
      .toHaveTextContent('Answers aren’t saved. Copy what you want to keep.')
    await expectNoAxeViolations(page.getByRole('dialog').element())
    await turn.getByTestId('note-ai-turn-copy').click()
    await expect
      .poll(() => page.getByTestId('note-ai-turn-copied').query()?.textContent)
      .toMatch(/^(Copied|Couldn’t copy)/)

    await box.fill('And then?')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect.element(turn.nth(1)).toBeVisible()
    expect(server.sent.map((request) => request.body)).toEqual([
      { action: 'read', pageId: pageId(2) },
      { action: 'ask', question: 'Why?', turns: [] },
      { action: 'ask', question: 'And then?', turns: [{ question: 'Why?', answer: 'Answer to Why?' }] },
    ])
  })

  it('sends only the last six turns, and keeps them all through closing the dialog', async () => {
    const server = serve((body) => answering(body))
    await openEditor(noteOf([INKED], [textOf(pageId(1))]))
    await openDialog()
    for (let n = 1; n <= 8; n++) {
      await box.fill(`Q${n}`)
      await send.click()
      await expect.element(turn.nth(n - 1)).toBeVisible()
    }
    expect(server.sent.at(-1)?.body.turns?.map(({ question }) => question)).toEqual([
      'Q2',
      'Q3',
      'Q4',
      'Q5',
      'Q6',
      'Q7',
    ])
    await page.getByTestId('note-ai-close').click()
    await openDialog()
    expect(turn.elements()).toHaveLength(8)
  })

  it('goes to a page the answer came from, by its place now, closing the dialog', async () => {
    serve((body) => answering(body, [1, 3]))
    await openEditor(noteOf([INKED, EMPTY, INKED], [textOf(pageId(1)), textOf(pageId(3))]))
    await openDialog()
    await box.fill('Where?')
    await send.click()
    const pages = page.getByTestId('note-ai-turn-page')
    await expect.element(pages.nth(1)).toHaveTextContent('Page 3')
    expect(pages.elements()).toHaveLength(2)
    await pages.nth(1).click()
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
    const third = document.querySelector(`[data-page-id="${pageId(3)}"]`)
    await expect.poll(() => document.activeElement).toBe(third)

    /** The page moves up one place, and the first is deleted, so its button goes. */
    fetchSpy.mockImplementation(async () => json(200, { revision: 3 }))
    await page.getByRole('button', { name: 'Delete page 1', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete page' }).click()
    await openDialog()
    expect(pages.elements().map((button) => button.textContent)).toEqual(['Page 2'])
  })

  it('keeps the question when the reader presses Stop, or when it fails', async () => {
    const hang = (_body: Body, signal?: AbortSignal | null) =>
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
    serve(hang)
    await openEditor(noteOf([INKED], [textOf(pageId(1))]))
    await openDialog()
    await box.fill('Why?')
    await send.click()
    await expect.element(page.getByTestId('note-ai-progress')).toHaveTextContent('Writing the answer…')
    await page.getByTestId('note-ai-stop').click()
    await expect.element(page.getByTestId('note-ai-progress')).not.toBeInTheDocument()
    await expect.element(box).toHaveValue('Why?')
    expect(page.getByTestId('note-ai-problem').query()).toBeNull()

    serve(() => json(502, { error: 'bad_format' }))
    await send.click()
    await expect
      .element(page.getByTestId('note-ai-problem'))
      .toHaveTextContent('The answer didn’t come back in a form Folio can read. Try again.')
    await expect.element(box).toHaveValue('Why?')
    expect(turn.query()).toBeNull()
  })

  it('keeps what was typed while the answer was on its way', async () => {
    let finish: () => void = () => {}
    serve(async (body) => {
      await new Promise<void>((resolve) => (finish = resolve))
      return answering(body)
    })
    await openEditor(noteOf([INKED], [textOf(pageId(1))]))
    await openDialog()
    await box.fill('Why?')
    await send.click()
    await expect.element(page.getByTestId('note-ai-progress')).toBeVisible()
    await box.fill('And when?')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    finish()
    await expect.element(turn).toBeVisible()
    await expect.element(box).toHaveValue('And when?')
    expect(turn.elements()).toHaveLength(1)
  })
})

/** A page's text as the reader typed it, over one a model read unless `model` is null. */
const ownText = (id: string, text: string, model: string | null = 'claude-haiku-5-5'): PageText => ({
  ...textOf(id, text),
  model,
  own: { text, at: '2026-12-16T10:00:00.000Z' },
})

/** A page's text read after the reader had typed another for it. */
const readOver = (id: string, text: string, own: string): PageText => ({ ...ownText(id, own), text })

/** Keeps each correction as the server does. */
const keeping = (body: Body) =>
  json(200, { action: 'correct', text: body.text ? ownText(body.pageId ?? '', body.text) : null })

describe('a page’s text, corrected by hand', () => {
  const edit = page.getByTestId('note-page-text-edit')
  const box = page.getByTestId('note-page-text-input')
  const save = page.getByTestId('note-page-text-save')
  const shown = page.getByTestId('note-page-text-body')
  const said = page.getByTestId('note-page-text-status')
  const type = page.getByTestId('note-page-text-type')

  it('is edited in a labelled box and saved on the text and revision it was based on', async () => {
    const server = serve(keeping)
    await openEditor(noteOf([INKED], [textOf(pageId(1), 'Suply\nand demand')]))
    await expect.element(edit).toHaveAccessibleName('Edit the text of page 1')
    await edit.click()
    await expect.element(box).toHaveFocus()
    await expect.element(box).toHaveAccessibleName('Your text for page 1')
    await expect.element(box).toHaveValue('Suply\nand demand')
    expect(page.getByTestId('note-page-text-hint').query()).toBeNull()
    expect(page.getByTestId('note-page-text-count').query()).toBeNull()
    await expectNoAxeViolations(page.getByTestId('note-page-text').element())
    await box.fill('Supply\nand demand')
    await save.click()
    await expect.element(shown).toHaveTextContent('Supply and demand')
    const day = new Date('2026-12-16T10:00:00.000Z').toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
    await expect.element(page.getByTestId('note-page-text-by')).toHaveTextContent(`Corrected by you on ${day}`)
    await expect.element(said).toHaveTextContent('Text saved')
    expect(server.sent.map((request) => request.body)).toEqual([
      {
        action: 'correct',
        pageId: pageId(1),
        text: 'Supply\nand demand',
        basedOn: 'Suply\nand demand',
        revision: 2,
      },
    ])
  })

  it('is left as it was by Cancel, and works by keyboard alone', async () => {
    const server = serve(keeping)
    await openEditor(noteOf([INKED], [textOf(pageId(1), 'As read')]))
    ;(edit.element() as HTMLElement).focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(box).toHaveFocus()
    await userEvent.keyboard(' and more')
    await userEvent.tab()
    await userEvent.tab()
    await expect.element(page.getByTestId('note-page-text-cancel')).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(shown).toHaveTextContent('As read')
    await expect.element(edit).toHaveFocus()
    expect(server.sent).toEqual([])

    await userEvent.keyboard('{Enter}')
    await expect.element(box).toHaveFocus()
    await userEvent.keyboard('!')
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    await expect.element(shown).toHaveTextContent('As read!')
    await expect.element(edit).toHaveFocus()
  })

  it('is removed when it is saved empty, then typed for the page with no AI', async () => {
    const server = serve((body) =>
      json(200, { action: 'correct', text: body.text?.trim() ? ownText(pageId(1), body.text, null) : null }),
    )
    await openEditor(noteOf([INKED, EMPTY], [textOf(pageId(1), 'As read')]))
    expect(type.query()).toBeNull()
    await edit.click()
    await box.fill('  ')
    await expect
      .element(page.getByTestId('note-page-text-removes'))
      .toHaveTextContent('Saving an empty text removes it.')
    await save.click()
    await expect.element(said).toHaveTextContent('Text removed')
    await expect.element(type).toHaveFocus()
    expect(page.getByTestId('note-page-text').query()).toBeNull()
    expect(page.getByTestId('note-page-text-toggle').query()).toBeNull()
    /** The page with no ink offers nothing. */
    expect(type.elements()).toHaveLength(1)

    await type.click()
    await expect.element(box).toHaveValue('')
    await expect.element(save).toBeDisabled()
    await box.fill('By hand')
    await save.click()
    await expect.element(shown).toHaveTextContent('By hand')
    expect(server.sent.map(({ body }) => [body.text, body.basedOn])).toEqual([
      ['  ', 'As read'],
      ['By hand', null],
    ])
  })

  it('marks an out-of-date text as matching the page once saved, saying so first', async () => {
    serve(keeping)
    await openEditor(noteOf([INKED], [{ ...ownText(pageId(1), 'Before'), current: false }]))
    await expect
      .element(page.getByTestId('note-page-text-stale'))
      .toHaveTextContent('This page changed after you corrected its text.Read again')
    await edit.click()
    await expect.element(box).toHaveAccessibleDescription('Saving marks the text as matching the page as it is now.')
    await save.click()
    await expect.element(shown).toHaveTextContent('Before')
    await expect.element(page.getByTestId('note-page-text-stale')).not.toBeInTheDocument()
  })

  it('counts past 4,500 characters, and won’t save or cut more than 5,000', async () => {
    const server = serve(keeping)
    await openEditor(noteOf([INKED], [textOf(pageId(1))]))
    const count = page.getByTestId('note-page-text-count')
    await edit.click()
    await box.fill('x'.repeat(4_500))
    expect(count.query()).toBeNull()
    await box.fill('x'.repeat(4_501))
    await expect.element(count).toHaveTextContent('4,501 of 5,000 characters')
    await box.fill('x'.repeat(5_001))
    await expect.element(count).toHaveTextContent('5,001 of 5,000 characters. Shorten the text to save it.')
    await expect.element(save).toBeDisabled()
    await expect.element(box).toHaveValue('x'.repeat(5_001))
    expect(server.sent).toEqual([])
  })

  it('shows a text saved elsewhere above what was typed, which Save then replaces', async () => {
    const answers = [
      () => json(409, { error: 'changed', text: ownText(pageId(1), 'From my tablet') }),
      () => json(409, { error: 'changed', text: null }),
    ]
    const server = serve((body) => answers.shift()?.() ?? keeping(body))
    await openEditor(noteOf([INKED], [textOf(pageId(1), 'As read')]))
    await edit.click()
    await box.fill('Mine')
    await save.click()
    const newer = page.getByTestId('note-page-text-newer')
    await expect
      .element(newer)
      .toHaveTextContent('This page’s text changed after you began. Saving replaces it with yours:From my tablet')
    await expect.element(box).toHaveValue('Mine')
    await save.click()
    await expect.element(newer).toHaveTextContent('This page’s text was removed after you began. Saving keeps yours.')
    await expect.element(box).toHaveValue('Mine')
    await save.click()
    await expect.element(shown).toHaveTextContent('Mine')
    expect(server.sent.map(({ body }) => body.basedOn)).toEqual(['As read', 'From my tablet', null])
  })

  it('offers the reader’s text back after a read replaced it, to take up or to drop', async () => {
    const server = serve((body) =>
      body.action === 'drop-own'
        ? json(200, { action: 'drop-own', text: textOf(pageId(2), 'New reading') })
        : keeping(body),
    )
    const replaced = [1, 2].map((n) => readOver(pageId(n), 'New reading', 'My wording'))
    await openEditor(noteOf([INKED, INKED], replaced))
    const offer = page.getByTestId('note-page-text-own')
    await expect.element(shown.first()).toHaveTextContent('New reading')
    await expect
      .element(offer.first())
      .toHaveTextContent(
        'Read again after the page changed, starting from your text.Your textMy wordingUse my textKeep the new text',
      )
    await expectNoAxeViolations(page.getByTestId('note-page-text').first().element())
    await page.getByTestId('note-page-text-use-own').first().click()
    await expect.element(shown.first()).toHaveTextContent('My wording')
    await expect.element(said.first()).toHaveTextContent('Text saved')
    await expect.element(edit.first()).toHaveFocus()
    await page.getByTestId('note-page-text-drop-own').click()
    await expect.element(offer).not.toBeInTheDocument()
    await expect.element(shown.nth(1)).toHaveTextContent('New reading')
    expect(server.sent.map((request) => request.body)).toEqual([
      { action: 'correct', pageId: pageId(1), text: 'My wording', basedOn: 'New reading', revision: 2 },
      { action: 'drop-own', pageId: pageId(2) },
    ])
  })

  it('says no more that a text was saved once another save, or a read, is under way', async () => {
    serve(keeping)
    await openEditor(noteOf([INKED], [readOver(pageId(1), 'New reading', 'My wording')]))
    await page.getByTestId('note-page-text-use-own').click()
    await expect.element(said).toHaveTextContent('Text saved')
    fetchSpy.mockImplementation(async (input) =>
      String(input) === AI_PATH ? new Promise<Response>(() => {}) : json(200, { revision: 3 }),
    )
    drawLine()
    await page.getByTestId('note-page-text-read-again').click()
    await expect.element(said).toHaveTextContent('')
  })

  it('says the text changed elsewhere when a press on it was refused, and shows the one there now', async () => {
    serve(() => json(409, { error: 'changed', text: readOver(pageId(1), 'Newer reading', 'My wording') }))
    await openEditor(noteOf([INKED], [readOver(pageId(1), 'New reading', 'My wording')]))
    await page.getByTestId('note-page-text-use-own').click()
    await expect
      .element(page.getByTestId('note-page-text-problem'))
      .toHaveTextContent('This page’s text was changed in another tab or on another device. Check it, then try again.')
    await expect.element(shown).toHaveTextContent('Newer reading')
  })

  it('keeps what was typed when the note changed elsewhere, and offers to reload it', async () => {
    serve(() => json(409, { error: 'conflict' }))
    const onReload = vi.fn()
    await mountAt(
      `/account/notes/${NOTE_ID}`,
      <NoteEditor
        note={noteOf([INKED], [textOf(pageId(1))])}
        pageColor="light"
        aiProvider="anthropic"
        onCreated={vi.fn()}
        onReload={onReload}
      />,
      { viewer: { username: 'ada' } },
    )
    await edit.click()
    await box.fill('Mine')
    await save.click()
    await expect
      .element(page.getByTestId('note-page-text-problem'))
      .toHaveTextContent(
        'This note was changed in another tab or on another device, so the text wasn’t saved. Copy what you want to keep, then reload the note. Reload the note',
      )
    await expect.element(box).toHaveValue('Mine')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await page.getByTestId('note-page-text-reload').click()
    expect(confirm).toHaveBeenCalledWith(
      'The text you typed for a page isn’t saved, and reloading the note loses it. Reload anyway?',
    )
    expect(onReload).not.toHaveBeenCalled()
    await expect.element(box).toHaveValue('Mine')
    confirm.mockReturnValue(true)
    await page.getByTestId('note-page-text-reload').click()
    expect(onReload).toHaveBeenCalledWith(NOTE_ID)
  })

  /** Answers the first correction only when told to, as a slow connection does, and ink saves at once. */
  function slowly() {
    const sent: Body[] = []
    let answerFirst: (response: Response) => void = () => {}
    fetchSpy.mockImplementation(async (input, init) => {
      const body = JSON.parse(String(init?.body ?? 'null')) as Body
      if (String(input) !== AI_PATH) return json(200, { revision: 3 })
      sent.push(body)
      return sent.length === 1 ? new Promise<Response>((resolve) => (answerFirst = resolve)) : keeping(body)
    })
    return { sent, answer: (response: Response) => answerFirst(response) }
  }

  it('is sent again on the newer revision when ink on another page was saved meanwhile', async () => {
    const { sent, answer } = slowly()
    await openEditor(noteOf([INKED, INKED], [textOf(pageId(1)), textOf(pageId(2))]))
    await edit.first().click()
    await box.fill('Mine')
    await save.click()
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    const second = page.getByRole('img', { name: 'Page 2 of 2' })
    await expect.element(second).toBeInTheDocument()
    drawLine(second)
    answer(json(409, { error: 'conflict' }))
    await expect.element(shown.first()).toHaveTextContent('Mine')
    expect(sent.map((body) => body.revision)).toEqual([2, 3])
    expect(page.getByTestId('note-page-text-problem').query()).toBeNull()
  })

  it('isn’t sent again for ink drawn on its own page meanwhile, which it was never said to match', async () => {
    const { sent, answer } = slowly()
    await openEditor(noteOf([INKED], [textOf(pageId(1))]))
    await edit.click()
    await box.fill('Mine')
    await save.click()
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    drawLine()
    answer(json(409, { error: 'conflict' }))
    await expect
      .element(page.getByTestId('note-page-text-problem'))
      .toHaveTextContent(
        'You wrote on this page while its text was being saved, so the text wasn’t saved. Check that it still matches, then save it again.',
      )
    await expect.element(box).toHaveValue('Mine')
    expect(sent).toHaveLength(1)
    await save.click()
    await expect.element(shown).toHaveTextContent('Mine')
    expect(sent.map((body) => body.revision)).toEqual([2, 3])
  })

  it.each([
    [400, { error: 'empty' }, 'There’s no handwriting on this page, so it can’t keep a text.'],
    [500, { error: 'failed' }, 'The text couldn’t be saved. Try again.'],
    [
      429,
      { error: 'limited', retryAt: '2026-12-16T10:01:00.000Z' },
      'You’ve saved a lot in the last minute. Wait a moment, then try again.',
    ],
  ])('says in its own words why it wasn’t saved, keeping what was typed: %s %j', async (status, body, words) => {
    serve(() => json(status, body))
    await openEditor(noteOf([INKED], [textOf(pageId(1))]))
    await edit.click()
    await box.fill('Mine')
    await save.click()
    await expect.element(page.getByTestId('note-page-text-problem')).toHaveTextContent(words)
    await expect.element(box).toHaveValue('Mine')
  })

  it('can be cancelled while the note is still saving, and then sends nothing', async () => {
    const sent: string[] = []
    fetchSpy.mockImplementation(async (input) => {
      sent.push(String(input))
      throw new TypeError('offline')
    })
    await openEditor(noteOf([INKED], [textOf(pageId(1), 'As read')]))
    drawLine()
    await edit.click()
    await box.fill('Mine')
    await save.click()
    await expect.element(save).toHaveTextContent('Saving…')
    await page.getByTestId('note-page-text-cancel').click()
    await expect.element(shown).toHaveTextContent('As read')
    await expect.element(edit).toBeEnabled()
    expect(sent).not.toContain(AI_PATH)
    expect(page.getByTestId('note-page-text-problem').query()).toBeNull()
  })

  it('can’t be cancelled once it is sent, as the server may have it, and ends as the answer says', async () => {
    const { sent, answer } = slowly()
    await openEditor(noteOf([INKED], [textOf(pageId(1), 'As read')]))
    await edit.click()
    await box.fill('Mine')
    await save.click()
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    await expect.element(page.getByTestId('note-page-text-cancel')).toBeDisabled()
    answer(json(200, { action: 'correct', text: ownText(pageId(1), 'Mine') }))
    await expect.element(shown).toHaveTextContent('Mine')
  })

  it('comes back in the box, unsaved, when the deletion of its page is undone', async () => {
    const sent: Body[] = []
    fetchSpy.mockImplementation(async (input, init) => {
      const body = JSON.parse(String(init?.body ?? 'null')) as Body
      sent.push(body)
      return String(input) === AI_PATH ? keeping(body) : json(200, { revision: 2 + sent.length })
    })
    await openEditor(noteOf([INKED, INKED], [textOf(pageId(1), 'As read'), ownText(pageId(2), 'By hand', null)]))
    await page.getByRole('button', { name: 'Delete page 2', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete page' }).click()
    await expect.element(page.getByTestId('note-save-status'), { timeout: 4000 }).toHaveTextContent('Saved')
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.element(box).toHaveValue('By hand')
    await expect.element(box).toHaveAccessibleName('Your text for page 2')
    await save.click()
    await expect.element(shown.nth(1)).toHaveTextContent('By hand')
    expect(sent.at(-1)).toMatchObject({ action: 'correct', text: 'By hand', basedOn: null })
  })

  it('says it was removed, and moves focus to the page, when the page has no ink to type one for', async () => {
    serve(keeping)
    await openEditor(noteOf([EMPTY], [{ ...textOf(pageId(1), 'Erased'), current: false }]))
    await edit.click()
    await box.fill('')
    await save.click()
    await expect.element(said).toHaveTextContent('Text removed')
    expect(type.query()).toBeNull()
    await expect.element(page.getByRole('region', { name: 'Page 1', exact: true })).toHaveFocus()
  })

  it('asks before leaving while what was typed isn’t saved, and keeps it when the text is hidden', async () => {
    serve(keeping)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const router = await openEditor(noteOf([INKED], [textOf(pageId(1))]))
    await edit.click()
    await box.fill('Mine')
    const toggle = page.getByTestId('note-page-text-toggle')
    await toggle.click()
    await expect.element(box).not.toBeInTheDocument()
    await toggle.click()
    await expect.element(box).toHaveValue('Mine')
    await expect.element(toggle).toHaveFocus()
    void router.navigate({ to: '/library' })
    await expect.poll(() => confirm.mock.calls.length).toBe(1)
    await save.click()
    await expect.element(said).toHaveTextContent('Text saved')
    await router.navigate({ to: '/library' })
    expect(router.state.location.pathname).toBe('/library')
    expect(confirm).toHaveBeenCalledTimes(1)
  })
})

describe('a page’s text in an exported PDF', () => {
  it('goes in while it is current, and is left out once the page has changed', async () => {
    serve(() => json(200, { revision: 3 }))
    await openEditor(
      noteOf([INKED, INKED, INKED], [textOf(pageId(1)), { ...textOf(pageId(2)), current: false }, textOf(pageId(3))]),
    )
    const withText = page.getByTestId('note-export-text')
    await page.getByTestId('note-export').click()
    await expect.element(withText).toHaveAccessibleName('Include the text of 2 of 3 pages, so the PDF can be searched')
    await page.getByTestId('note-export-cancel').click()
    drawLine()
    await page.getByTestId('note-export').click()
    await expect.element(withText).toHaveAccessibleName('Include the text of 1 of 3 pages, so the PDF can be searched')
  })
})

describe('a page’s text in another language', () => {
  const panel = page.getByTestId('note-page-text')
  async function openText(locale: TestLocale, texts: PageText[]) {
    await mountAt(
      `/account/notes/${NOTE_ID}`,
      <NoteEditor
        note={noteOf([INKED], texts)}
        pageColor="light"
        aiProvider="anthropic"
        onCreated={vi.fn()}
        onReload={vi.fn()}
      />,
      { viewer: { username: 'ŵŕîţéŕ' }, locale },
    )
    await expect.element(page.getByTestId('note-page').first()).toBeVisible()
  }
  /** Saves `typed`, refused or kept as `answer` says. */
  async function saveTyped(typed: string, answer: (body: Body) => Response) {
    serve(answer)
    await page.getByTestId('note-page-text-edit').click()
    await page.getByTestId('note-page-text-input').fill(typed)
    await page.getByTestId('note-page-text-save').click()
  }
  const READ = textOf(pageId(1), 'Ŝûƥƥłý')

  const TEXT_STATES: [string, (locale: TestLocale) => Promise<void>][] = [
    ['corrected', (locale) => openText(locale, [ownText(pageId(1), 'Ŝûƥƥłý')])],
    [
      'corrected, then out of date',
      (locale) => openText(locale, [{ ...ownText(pageId(1), 'Ŝûƥƥłý'), current: false }]),
    ],
    ['read over', (locale) => openText(locale, [readOver(pageId(1), 'Ŝûƥƥłý', 'Ɱîńé')])],
    [
      'being emptied, out of date',
      async (locale) => {
        await openText(locale, [{ ...READ, current: false }])
        await page.getByTestId('note-page-text-edit').click()
        await page.getByTestId('note-page-text-input').fill('')
      },
    ],
    [
      'too long',
      async (locale) => {
        await openText(locale, [READ])
        await page.getByTestId('note-page-text-edit').click()
        await page.getByTestId('note-page-text-input').fill('é'.repeat(5_001))
      },
    ],
    [
      'changed elsewhere',
      async (locale) => {
        await openText(locale, [READ])
        await saveTyped('Ɱîńé', () => json(409, { error: 'changed', text: ownText(pageId(1), 'Ŧĥéîŕŝ') }))
        await expect.element(page.getByTestId('note-page-text-newer')).toBeVisible()
      },
    ],
    [
      'removed elsewhere',
      async (locale) => {
        await openText(locale, [READ])
        await saveTyped('Ɱîńé', () => json(409, { error: 'changed', text: null }))
        await expect.element(page.getByTestId('note-page-text-newer')).toBeVisible()
      },
    ],
    [
      'refused on a note changed elsewhere',
      async (locale) => {
        await openText(locale, [READ])
        await saveTyped('Ɱîńé', () => json(409, { error: 'conflict' }))
        await expect.element(page.getByTestId('note-page-text-problem')).toBeVisible()
      },
    ],
  ]

  it.each(TEXT_STATES)('reads as written in English: %s', async (_state, show) => {
    await show('en')
    expect(visibleText(panel.element() as HTMLElement)).toMatchSnapshot()
  })

  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    await show('en-XA')
    /** The model's name, and the month, which this locale writes in English. */
    const kept = ['Claude', 'Haiku', 'December']
    expect(untranslatedWords(visibleText(panel.element() as HTMLElement), kept)).toEqual([])
  })

  it('offers to type a text, and says it was saved, in the pseudo-locale', async () => {
    await openText('en-XA', [])
    const offer = page.getByTestId('note-page-text-type')
    const pseudo = testI18n('en-XA')
    expect(untranslatedWords([offer.element().textContent ?? '', offer.element().ariaLabel ?? ''])).toEqual([])
    serve(keeping)
    await offer.click()
    await page.getByTestId('note-page-text-input').fill('Ɱîńé')
    await page.getByTestId('note-page-text-save').click()
    await expect.poll(() => page.getByTestId('note-page-text-status').element().textContent).not.toBe('')
    expect(untranslatedWords([page.getByTestId('note-page-text-status').element().textContent ?? ''])).toEqual([])
    expect(untranslatedWords(Object.values(SAVING_TEXT).map((text) => pseudo._(text)))).toEqual([])
  })
})

/** Names that stay as they are in every language. */
const BRANDS = ['Folio', 'Anthropic', 'OpenAI', 'AI']
/** A saved card's button says Saved in SaveCardButton's own words, which belong to Ask's translation, not the notes'. */
const SAVE_CARD_WORD = 'Saved'

describe('Read with AI’s text', () => {
  const dialog = page.getByRole('dialog')
  /** The book's title and the read text are accented, as data stays as it is in every language. */
  const BOOK = { slug: 'war', title: 'Ŵàŕ àńđ Ƥéàçé' }
  const LINKED = { ...LINK, title: 'Ŀéçţûŕé', book: BOOK }
  const read = (body: Body) => json(200, { action: 'read', text: textOf(body.pageId ?? '', 'Ŝûƥƥłý') })
  const never = () => new Promise<Response>(() => {})

  async function openText(locale: TestLocale, note: EditorNote, provider: AiProvider = 'anthropic') {
    await mountAt(
      `/account/notes/${note.id}`,
      <NoteEditor note={note} pageColor="light" aiProvider={provider} onCreated={vi.fn()} onReload={vi.fn()} />,
      { viewer: { username: 'ŵŕîţéŕ' }, locale },
    )
    await expect.element(page.getByTestId('note-page').first()).toBeVisible()
    await openDialog()
  }

  /** Presses `button` in the dialog once `answer` serves its requests, and waits for `testId`. */
  async function press(button: string, answer: (body: Body) => Promise<Response> | Response, testId: string) {
    serve(answer)
    await page.getByTestId(button).click()
    await expect.element(page.getByTestId(testId)).toBeVisible()
  }

  /** The dialog stopped on the server's `error`, after the first page's read. */
  const stoppedOn = (status: number, body: unknown) => async (locale: TestLocale) => {
    await openText(locale, noteOf([INKED]))
    await press('note-ai-read', () => json(status, body), 'note-ai-problem')
  }

  const AI_STATES: [string, (locale: TestLocale) => Promise<void>][] = [
    ['for Anthropic, on a loose note', (locale) => openText(locale, noteOf([INKED]))],
    ['for OpenAI', (locale) => openText(locale, noteOf([INKED]), 'openai')],
    ['for your own endpoint', (locale) => openText(locale, noteOf([INKED]), 'compatible')],
    ['on a note attached to a book', (locale) => openText(locale, noteOf([INKED], [], LINKED))],
    [
      'reading a page',
      async (locale) => {
        await openText(locale, noteOf([INKED, INKED]))
        await press('note-ai-read', never, 'note-ai-progress')
      },
    ],
    [
      'writing a summary',
      async (locale) => {
        await openText(locale, noteOf([INKED], [textOf(pageId(1))]))
        await press('note-ai-summary', never, 'note-ai-progress')
      },
    ],
    [
      'making flashcards',
      async (locale) => {
        await openText(locale, noteOf([INKED], [textOf(pageId(1))], LINKED))
        await press('note-ai-cards', never, 'note-ai-progress')
      },
    ],
    [
      'answering a question',
      async (locale) => {
        await openText(locale, noteOf([INKED], [textOf(pageId(1))]))
        await page.getByTestId('note-ai-question').fill('Ŵĥý?')
        await press('note-ai-ask', never, 'note-ai-progress')
      },
    ],
    [
      'with a question answered',
      async (locale) => {
        await openText(locale, noteOf([INKED], [textOf(pageId(1))]))
        await page.getByTestId('note-ai-question').fill('Ŵĥý?')
        await press(
          'note-ai-ask',
          () => json(200, { action: 'ask', answer: 'Ɓéçàûšé.', pages: [1], model: 'm' }),
          'note-ai-turn',
        )
      },
    ],
    [
      'done reading',
      async (locale) => {
        await openText(locale, noteOf([INKED]))
        await press('note-ai-read', read, 'note-ai-done')
      },
    ],
    [
      'with a summary, copied',
      async (locale) => {
        await openText(locale, noteOf([INKED], [textOf(pageId(1))]))
        await press(
          'note-ai-summary',
          () => json(200, { action: 'summary', summary: 'Ŝûɱɱàŕý', model: 'm' }),
          'note-ai-copy',
        )
        vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
        await page.getByTestId('note-ai-copy').click()
        await expect.poll(() => page.getByTestId('note-ai-copied').element().textContent).not.toBe('')
      },
    ],
    [
      'with a summary that couldn’t be copied',
      async (locale) => {
        await openText(locale, noteOf([INKED], [textOf(pageId(1))]))
        await press(
          'note-ai-summary',
          () => json(200, { action: 'summary', summary: 'Ŝûɱɱàŕý', model: 'm' }),
          'note-ai-copy',
        )
        vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Denied'))
        await page.getByTestId('note-ai-copy').click()
        await expect.poll(() => page.getByTestId('note-ai-copied').element().textContent).not.toBe('')
      },
    ],
    [
      'with flashcards, all saved',
      async (locale) => {
        await openText(locale, noteOf([INKED], [textOf(pageId(1))], LINKED))
        const cards = [{ front: 'Ŵĥàţ?', back: 'Ŧĥîš.' }]
        const position = { chapter: 'chapter-1', page: 1 }
        await press(
          'note-ai-cards',
          () => json(200, { action: 'cards', cards, book: BOOK, position, model: 'm' }),
          'cards-save-all',
        )
        await page.getByTestId('cards-save-all').click()
        await expect.element(page.getByTestId('cards-saved')).toBeVisible()
      },
    ],
    ['stopped with no key', stoppedOn(409, { error: 'no_key' })],
    ['stopped at the hour’s limit', stoppedOn(429, { error: 'rate', retryAt: '2026-12-08T11:30:00.000Z' })],
    ['stopped when the model can’t read images', stoppedOn(502, { error: 'no_vision' })],
    ['stopped on a page changed while read', stoppedOn(409, { error: 'unread', pageIds: [pageId(1)] })],
    ['stopped with no handwriting', stoppedOn(422, { error: 'empty' })],
    ['stopped with no book', stoppedOn(422, { error: 'no_book' })],
    ['stopped on a note that’s gone', stoppedOn(404, { error: 'not_found' })],
    ['stopped when signed out', stoppedOn(401, { error: 'signed_out' })],
    ['stopped on a note too long', stoppedOn(422, { error: 'too_long' })],
    [
      'stopped offline',
      async (locale) => {
        await openText(locale, noteOf([INKED]))
        fetchSpy.mockRejectedValue(new TypeError('offline'))
        await page.getByTestId('note-ai-read').click()
        await expect.element(page.getByTestId('note-ai-problem')).toBeVisible()
      },
    ],
    [
      'saving the note first',
      async (locale) => {
        await openText(locale, noteOf([INKED]))
        await page.getByTestId('note-ai-close').click()
        fetchSpy.mockImplementation(never)
        drawLine()
        await openDialog()
        await page.getByTestId('note-ai-read').click()
        await expect.element(page.getByTestId('note-ai-progress')).toBeVisible()
      },
    ],
    [
      'stopped as the note couldn’t be saved',
      async (locale) => {
        await openText(locale, noteOf([INKED]))
        await page.getByTestId('note-ai-close').click()
        fetchSpy.mockImplementation(async () => json(400, { error: 'invalid' }))
        drawLine()
        await openDialog()
        await page.getByTestId('note-ai-read').click()
        await expect.element(page.getByTestId('note-ai-problem')).toBeVisible()
      },
    ],
  ]

  it.each(AI_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    await show('en')
    expect(withoutClock(visibleText(dialog.element() as HTMLElement))).toMatchSnapshot()
  })

  it.each(AI_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    await show('en-XA')
    expect(untranslatedWords(visibleText(dialog.element() as HTMLElement), [...BRANDS, SAVE_CARD_WORD])).toEqual([])
  })

  it('says each of the note’s own problems in the pseudo-locale, a stopped request too', () => {
    const pseudo = testI18n('en-XA')
    expect(
      untranslatedWords(
        Object.values(NOTE_TEXT).map((text) => pseudo._(text)),
        ['Folio'],
      ),
    ).toEqual([])
  })

  it('writes the time to try again at in the page’s locale', async () => {
    await stoppedOn(429, { error: 'rate', retryAt: '2026-12-08T11:30:00.000Z' })('en-XA')
    const time = new Date('2026-12-08T11:30:00.000Z').toLocaleTimeString('en-XA', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    expect(page.getByTestId('note-ai-problem').element().textContent).toContain(time)
  })
})

/** Draws a short pen stroke on a page, the first on screen unless told, as a change the note must save first. */
function drawLine(on = page.getByTestId('note-page').first()) {
  const target = on.element()
  const rect = target.getBoundingClientRect()
  for (const [type, across] of [
    ['pointerdown', 0.2],
    ['pointermove', 0.3],
    ['pointerup', 0.4],
  ] as const)
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 7,
        pointerType: 'pen',
        isPrimary: true,
        button: type === 'pointermove' ? -1 : 0,
        pressure: 0.6,
        clientX: rect.left + rect.width * across,
        clientY: rect.top + rect.height * 0.5,
      }),
    )
}

/** A time of day, which depends on the device's zone: kept out of the snapshots. */
const withoutClock = (texts: string[]) => texts.map((text) => text.replace(/\b\d{2}:\d{2}\b/g, '‹time›'))
