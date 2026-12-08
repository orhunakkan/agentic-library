import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { NoteEditor } from '~/client/features/notes/NoteEditor'
import type { AiProvider } from '~/shared/lib/ai-models'
import type { PageText } from '~/shared/notes/ai-contract'
import type { EditorNote, NoteLinkView } from '~/shared/notes/contract'
import type { NotePage } from '~/shared/notes/format'
import { expectNoAxeViolations } from '../../../../support/client/axe'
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

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('No answer was set up'))
})

type Body = { action: string; pageId?: string; origin?: string; position?: unknown; book?: string }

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
  await mountAt(
    `/account/notes/${note.id}`,
    <NoteEditor note={note} pageColor="light" aiProvider={aiProvider} onCreated={vi.fn()} onReload={vi.fn()} />,
    { viewer: { username: 'ada' } },
  )
  await expect.element(page.getByTestId('note-page').first()).toBeVisible()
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
        'Folio draws each page as an image and sends it to Anthropic on your key. The text that comes back is kept with the note.',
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
        'Folio draws each page as an image and sends it to your own endpoint. The text that comes back is kept with the note.',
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
