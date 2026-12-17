import { beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { claimThread } from '~/client/features/ask/thread-claims'
import { clearUnsavedThreads, loadThread, saveThread, threadKey } from '~/client/features/ask/thread-store'
import { useAsk } from '~/client/features/ask/use-ask'
import type { AskSetup } from '~/server/ask/setup'
import { type ChoiceQuestion, citationMarker, type QuizQuestion } from '~/shared/ask/events'
import type { Thread } from '~/shared/ask/thread'
import type { PagePosition } from '~/shared/content/position'
import { mountHook } from '../../../../support/client/mount'

/** Whether the reader keeps conversations in their account, as the server function reports it. */
const setupMock = vi.hoisted(() => ({ getAskSetup: vi.fn<() => Promise<AskSetup>>() }))

vi.mock('~/server/account-functions', () => ({ getAskSetup: setupMock.getAskSetup }))

const BOOK = 'use-ask-book'
const OTHER_BOOK = 'use-ask-other-book'
const KEPT = '00000000-0000-4000-8000-000000000001'
const PAGE_ONE: PagePosition = { chapter: 'ch1', page: 1 }
const PAGE_TWO: PagePosition = { chapter: 'ch1', page: 2 }

/**
 * One question as the fake server got it, and a way to stream its answer back, line by line as the server does. Events
 * are `unknown` so a test can send one the client doesn't know.
 */
interface AskCall {
  url: string
  request: unknown
  signal: AbortSignal
  send: (...events: unknown[]) => void
  end: () => void
}

let calls: AskCall[]
let fetchSpy: MockInstance<typeof fetch>

/** Answers each question with a stream the test writes to, which errors when the hook aborts the request. */
function streamedAnswer(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const signal = init.signal ?? new AbortController().signal
  const encoder = new TextEncoder()
  let open = true
  let writer: ReadableStreamDefaultController<Uint8Array> | null = null
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      writer = controller
    },
  })
  signal.addEventListener('abort', () => {
    if (open) writer?.error(signal.reason)
    open = false
  })
  calls.push({
    url: String(input),
    request: JSON.parse(String(init.body)),
    signal,
    send: (...events) => {
      for (const event of events) writer?.enqueue(encoder.encode(`${JSON.stringify(event)}\n`))
    },
    end: () => {
      if (open) writer?.close()
      open = false
    },
  })
  return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/x-ndjson' } }))
}

const refusal = (status: number, body: unknown) => Response.json(body, { status })

function lastCall(): AskCall {
  const call = calls.at(-1)
  if (!call) throw new Error('No question was sent')
  return call
}

const savedThread = (): Thread => ({
  v: 1,
  wholeBook: false,
  turns: [
    { role: 'user', text: 'Who is Ishmael?', citations: [], at: 1 },
    { role: 'assistant', text: 'The narrator.', citations: [], at: 2 },
  ],
})

const question: QuizQuestion = {
  question: 'Where does the voyage start?',
  choices: ['Nantucket', 'Boston', 'London', 'Lima'],
  answer: 0,
  why: 'It sails from Nantucket.',
  citations: [],
  source: { position: PAGE_ONE, label: 'Chapter 1' },
}

interface Props {
  book: string
  position: PagePosition
}

const useAskOn = ({ book, position }: Props) => useAsk(book, position)

/** Mounts the hook on `book` and waits for the thread saved for it to load. */
async function mountOn(book: string, position: PagePosition = PAGE_ONE) {
  const hook = mountHook(useAskOn, { book, position })
  const saved = loadThread(localStorage, book)
  await vi.waitFor(() => expect(hook.current.thread).toEqual(saved))
  return hook
}

beforeEach(() => {
  localStorage.removeItem(threadKey(BOOK))
  localStorage.removeItem(threadKey(OTHER_BOOK))
  clearUnsavedThreads(localStorage)
  calls = []
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(streamedAnswer)
})

describe('useAsk', () => {
  it('starts with the thread saved for the book, and nothing being asked', async () => {
    saveThread(localStorage, BOOK, savedThread())
    const hook = await mountOn(BOOK)
    expect(hook.current.thread).toEqual(savedThread())
    expect(hook.current).toMatchObject({ pending: null, failure: null, busy: false })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('shows the answer as it streams in, then keeps it in the thread and in storage', async () => {
    const hook = await mountOn(BOOK)

    void hook.current.ask('  What happens first?  ', 'Call me Ishmael.')
    await vi.waitFor(() => expect(hook.current.busy).toBe(true))
    expect(hook.current.pending).toMatchObject({ question: 'What happens first?', quote: 'Call me Ishmael.', text: '' })

    lastCall().send({ type: 'text', text: 'A man goes ' })
    await vi.waitFor(() => expect(hook.current.pending?.text).toBe('A man goes '))
    lastCall().send(
      { type: 'text', text: 'to sea.' },
      { type: 'citation', pageHref: '/read/x/ch1/1', label: 'p. 1', citedText: 'Call me Ishmael.' },
      { type: 'done', stop: 'end_turn' },
    )

    await vi.waitFor(() => expect(hook.current.busy).toBe(false))
    expect(hook.current.pending).toBeNull()
    expect(hook.current.failure).toBeNull()
    expect(hook.current.thread.turns).toMatchObject([
      { role: 'user', text: '“Call me Ishmael.”\n\nWhat happens first?' },
      {
        role: 'assistant',
        text: `A man goes to sea.${citationMarker(0)}`,
        citations: [{ pageHref: '/read/x/ch1/1', label: 'p. 1', citedText: 'Call me Ishmael.' }],
      },
    ])
    expect(loadThread(localStorage, BOOK)).toEqual(hook.current.thread)
  })

  it('sends the page the reader is on now and the conversation so far', async () => {
    saveThread(localStorage, BOOK, { ...savedThread(), wholeBook: true })
    const hook = await mountOn(BOOK, PAGE_ONE)
    hook.rerender({ book: BOOK, position: PAGE_TWO })

    void hook.current.ask('And then?')

    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(lastCall().url).toBe(`/read/${BOOK}/ask`)
    expect(lastCall().request).toEqual({
      position: PAGE_TWO,
      wholeBook: true,
      question: 'And then?',
      quote: null,
      history: [
        { role: 'user', text: 'Who is Ishmael?' },
        { role: 'assistant', text: 'The narrator.' },
      ],
    })
  })

  it('sends nothing for a blank question, or for a second one while the first is answered', async () => {
    const hook = await mountOn(BOOK)

    await hook.current.ask('   ')
    expect(fetchSpy).not.toHaveBeenCalled()

    void hook.current.ask('First?')
    await vi.waitFor(() => expect(hook.current.busy).toBe(true))
    await hook.current.ask('Second?')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(hook.current.pending?.question).toBe('First?')
  })

  it('keeps what was said so far, marked stopped, when the reader stops it', async () => {
    const hook = await mountOn(BOOK)
    void hook.current.ask('What happens?')
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    lastCall().send({ type: 'text', text: 'He goes' })
    await vi.waitFor(() => expect(hook.current.pending?.text).toBe('He goes'))

    hook.current.stop()

    await vi.waitFor(() => expect(hook.current.busy).toBe(false))
    expect(lastCall().signal.aborted).toBe(true)
    expect(hook.current.failure).toBeNull()
    expect(hook.current.thread.turns).toMatchObject([
      { role: 'user', text: 'What happens?' },
      { role: 'assistant', text: 'He goes', stopped: true },
    ])
    expect(loadThread(localStorage, BOOK)).toEqual(hook.current.thread)
  })

  it('keeps the thread as it was when the server refuses, and asks again the same way on retry', async () => {
    saveThread(localStorage, BOOK, savedThread())
    fetchSpy.mockResolvedValueOnce(refusal(429, { error: 'limit', retryAt: '2026-11-26T14:00:00.000Z' }))
    const hook = await mountOn(BOOK)

    await hook.current.ask('Explain this.', 'a quote', { highlights: true, action: 'explain', prompt: 'p1' })

    await vi.waitFor(() =>
      expect(hook.current.failure).toEqual({
        problem: 'limit',
        retryAt: '2026-11-26T14:00:00.000Z',
        question: 'Explain this.',
        quote: 'a quote',
        highlights: true,
        action: 'explain',
        prompt: 'p1',
      }),
    )
    await vi.waitFor(() => expect(hook.current.busy).toBe(false))
    expect(hook.current.thread).toEqual(savedThread())
    expect(loadThread(localStorage, BOOK)).toEqual(savedThread())

    hook.current.retry()

    await vi.waitFor(() => expect(calls).toHaveLength(1))
    await vi.waitFor(() => expect(hook.current.failure).toBeNull())
    expect(lastCall().request).toMatchObject({
      question: 'Explain this.',
      quote: 'a quote',
      highlights: true,
      action: 'explain',
      prompt: 'p1',
    })
  })

  it('sends only the pages up to the reader’s place when asked to, though the whole book is on, and again on retry', async () => {
    saveThread(localStorage, BOOK, { ...savedThread(), wholeBook: true })
    fetchSpy.mockResolvedValueOnce(refusal(429, { error: 'limit', retryAt: '2026-11-26T14:00:00.000Z' }))
    const hook = await mountOn(BOOK)

    await hook.current.ask('Recap the book so far.', null, { action: 'recap', upToPage: true })

    await vi.waitFor(() => expect(hook.current.failure).toMatchObject({ problem: 'limit', upToPage: true }))
    /** The refused request skips the stub that records calls, so its body is read from the spy. */
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toMatchObject({ wholeBook: false, action: 'recap' })
    await vi.waitFor(() => expect(hook.current.busy).toBe(false))

    hook.current.retry()

    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(lastCall().request).toMatchObject({ wholeBook: false, action: 'recap' })
    expect(hook.current.thread.wholeBook).toBe(true)
  })

  it('says the request failed when the server cannot be reached', async () => {
    fetchSpy.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const hook = await mountOn(BOOK)

    await hook.current.ask('Anyone there?')

    await vi.waitFor(() => expect(hook.current.failure?.problem).toBe('failed'))
    expect(hook.current.thread.turns).toEqual([])
    await vi.waitFor(() => expect(hook.current.busy).toBe(false))
  })

  it.each<{ name: string; events: unknown[]; problem: string }>([
    { name: 'an error in the stream', events: [{ type: 'error', code: 'busy' }], problem: 'busy' },
    { name: 'an unknown error code', events: [{ type: 'error', code: 'other' }], problem: 'failed' },
    { name: 'a refusal', events: [{ type: 'done', stop: 'refusal' }], problem: 'refusal' },
    { name: 'a stream that ends early', events: [], problem: 'failed' },
  ])('fails, and keeps no turns, on $name', async ({ events, problem }) => {
    const hook = await mountOn(BOOK)
    void hook.current.ask('What now?')
    await vi.waitFor(() => expect(calls).toHaveLength(1))

    lastCall().send({ type: 'text', text: 'Partly ' }, ...events)
    lastCall().end()

    await vi.waitFor(() => expect(hook.current.failure?.problem).toBe(problem))
    await vi.waitFor(() => expect(hook.current.busy).toBe(false))
    expect(hook.current.thread.turns).toEqual([])
    expect(localStorage.getItem(threadKey(BOOK))).toBeNull()
  })

  it('keeps a quiz as a turn of its own, and saves the reader’s picks', async () => {
    const hook = await mountOn(BOOK)
    void hook.current.ask('Quiz me', null, { action: 'quiz' })
    await vi.waitFor(() => expect(calls).toHaveLength(1))

    lastCall().send({ type: 'quiz', span: 'chapter', questions: [question] }, { type: 'done', stop: 'end_turn' })

    await vi.waitFor(() => expect(hook.current.thread.turns).toHaveLength(2))
    expect(hook.current.thread.turns[1]?.study).toMatchObject({ kind: 'quiz', questions: [{ picked: null }] })

    hook.current.pick(1, 0, 2)

    await vi.waitFor(() =>
      expect(hook.current.thread.turns[1]?.study).toMatchObject({ kind: 'quiz', questions: [{ picked: 2 }] }),
    )
    expect(loadThread(localStorage, BOOK)).toEqual(hook.current.thread)
  })

  it('fails a quiz whose answer brings no questions', async () => {
    const hook = await mountOn(BOOK)
    void hook.current.ask('Quiz me', null, { action: 'quiz' })
    await vi.waitFor(() => expect(calls).toHaveLength(1))

    lastCall().send({ type: 'done', stop: 'end_turn' })

    await vi.waitFor(() => expect(hook.current.failure?.problem).toBe('failed'))
    expect(hook.current.thread.turns).toEqual([])
  })

  it('drops an answer still coming for a book the reader has left', async () => {
    saveThread(localStorage, OTHER_BOOK, savedThread())
    const hook = await mountOn(BOOK)
    void hook.current.ask('What happens?')
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    const left = lastCall()
    left.send({ type: 'text', text: 'He goes' })
    await vi.waitFor(() => expect(hook.current.pending?.text).toBe('He goes'))

    hook.rerender({ book: OTHER_BOOK, position: PAGE_ONE })

    expect(left.signal.aborted).toBe(true)
    await vi.waitFor(() => expect(hook.current.thread).toEqual(savedThread()))
    await vi.waitFor(() => expect(hook.current.busy).toBe(false))
    expect(hook.current.failure).toBeNull()
    expect(localStorage.getItem(threadKey(BOOK))).toBeNull()
    expect(loadThread(localStorage, OTHER_BOOK)).toEqual(savedThread())
  })

  it('clears the thread, keeping the whole-book choice, and drops an answer still coming', async () => {
    saveThread(localStorage, BOOK, { ...savedThread(), wholeBook: true })
    const hook = await mountOn(BOOK)
    void hook.current.ask('What happens?')
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    lastCall().send({ type: 'text', text: 'He goes' })
    await vi.waitFor(() => expect(hook.current.pending?.text).toBe('He goes'))

    hook.current.clear()

    expect(lastCall().signal.aborted).toBe(true)
    await vi.waitFor(() => expect(hook.current.busy).toBe(false))
    expect(hook.current.thread).toEqual({ v: 1, wholeBook: true, turns: [] })
    expect(loadThread(localStorage, BOOK)).toEqual({ v: 1, wholeBook: true, turns: [] })
  })

  it('forgets the conversation on Clear when neither switch is on', async () => {
    saveThread(localStorage, BOOK, savedThread())
    const hook = await mountOn(BOOK)
    hook.current.clear()
    await vi.waitFor(() => expect(hook.current.thread.turns).toEqual([]))
    expect(localStorage.getItem(threadKey(BOOK))).toBeNull()
  })

  it('saves the whole-book choice', async () => {
    const hook = await mountOn(BOOK)
    hook.current.setWholeBook(true)
    await vi.waitFor(() => expect(hook.current.thread.wholeBook).toBe(true))
    expect(loadThread(localStorage, BOOK).wholeBook).toBe(true)
  })

  it('saves the tutor mode choice, and turns it off again', async () => {
    const hook = await mountOn(BOOK)
    hook.current.setTutor(true)
    await vi.waitFor(() => expect(hook.current.thread.tutor).toBe(true))
    expect(loadThread(localStorage, BOOK).tutor).toBe(true)
    hook.current.setTutor(false)
    await vi.waitFor(() => expect(hook.current.thread).not.toHaveProperty('tutor'))
    expect(loadThread(localStorage, BOOK)).not.toHaveProperty('tutor')
  })

  it('says when a spoken question is part of a conversation', async () => {
    const hook = await mountOn(BOOK)
    void hook.current.ask('Why the whale?', null, { spoken: true, conversation: true })
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(lastCall().request).toMatchObject({ spoken: true, conversation: true })
  })

  it('sends tutor: true with a typed, spoken or saved-prompt question while tutor mode is on, never with an action', async () => {
    saveThread(localStorage, BOOK, { ...savedThread(), tutor: true })
    const hook = await mountOn(BOOK)
    /** Answers the nth question and waits until it is saved, a question and its answer more in the thread. */
    const answered = async (n: number) => {
      await vi.waitFor(() => expect(calls).toHaveLength(n))
      lastCall().send({ type: 'text', text: `Answer ${n}` }, { type: 'done', stop: 'end_turn' })
      lastCall().end()
      await vi.waitFor(() => expect(hook.current.thread.turns).toHaveLength(2 + 2 * n))
      await vi.waitFor(() => expect(hook.current.busy).toBe(false))
    }

    void hook.current.ask('Why does he go to sea?')
    await answered(1)
    expect(lastCall().request).toMatchObject({ question: 'Why does he go to sea?', tutor: true })
    void hook.current.ask('Why the whale?', null, { spoken: true })
    await answered(2)
    expect(lastCall().request).toMatchObject({ spoken: true, tutor: true })
    expect(lastCall().request).not.toHaveProperty('conversation')
    void hook.current.ask('Who is who', null, { prompt: '0193a6f0-7c2e-7000-8000-000000000001' })
    await answered(3)
    expect(lastCall().request).toMatchObject({ prompt: '0193a6f0-7c2e-7000-8000-000000000001', tutor: true })
    void hook.current.ask('Summarise this chapter so far.', null, { action: 'summary' })
    await answered(4)
    expect(lastCall().request).toMatchObject({ action: 'summary' })
    expect(lastCall().request).not.toHaveProperty('tutor')

    hook.current.setTutor(false)
    await vi.waitFor(() => expect(hook.current.thread).not.toHaveProperty('tutor'))
    void hook.current.ask('And then?')
    await answered(5)
    expect(lastCall().request).not.toHaveProperty('tutor')
  })

  it('clears the thread, keeping tutor mode, also after a reload', async () => {
    saveThread(localStorage, BOOK, { ...savedThread(), tutor: true })
    const hook = await mountOn(BOOK)
    hook.current.clear()
    await vi.waitFor(() => expect(hook.current.thread.turns).toEqual([]))
    expect(hook.current.thread).toEqual({ v: 1, wholeBook: false, tutor: true, turns: [] })
    hook.unmount()
    const reloaded = await mountOn(BOOK)
    expect(reloaded.current.thread).toEqual({ v: 1, wholeBook: false, tutor: true, turns: [] })
  })

  it('aborts the answer when it unmounts, saving what was said as stopped', async () => {
    const hook = await mountOn(BOOK)
    void hook.current.ask('What happens?')
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    lastCall().send({ type: 'text', text: 'He goes' })
    await vi.waitFor(() => expect(hook.current.pending?.text).toBe('He goes'))

    hook.unmount()

    expect(lastCall().signal.aborted).toBe(true)
    await vi.waitFor(() => expect(localStorage.getItem(threadKey(BOOK))).not.toBeNull())
    expect(loadThread(localStorage, BOOK).turns).toMatchObject([
      { role: 'user', text: 'What happens?' },
      { role: 'assistant', text: 'He goes', stopped: true },
    ])
  })
})

interface KeptProps {
  book: string
  signedIn: boolean
  active: boolean
}

const useKept = ({ book, signedIn, active }: KeptProps) => useAsk(book, PAGE_ONE, { signedIn, active })

/** A signed-in reader with a Claude key, who keeps their conversations in the account. */
const SETUP: AskSetup = {
  signedIn: true,
  hasKey: true,
  keys: { anthropic: true, openai: false, compatible: false },
  model: 'claude-opus-5-5',
  endpointModel: null,
  provider: 'anthropic',
  prompts: [],
  saveWords: true,
  keepAskHistory: true,
}

describe('useAsk with conversations kept in the account', () => {
  const AT = '2026-12-08T10:00:00.000Z'

  /** The fake account: kept conversations by id, newest last, and every request to the two endpoints. */
  let kept: Map<string, Thread>
  let accountCalls: { url: string; body: Record<string, unknown> }[]
  let failSaves: number

  const json = (body: unknown, status = 200) => Response.json(body, { status })

  function account(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const url = String(input)
    if (!url.startsWith('/account/')) return streamedAnswer(input, init)
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    accountCalls.push({ url, body })
    if (url === '/account/ask-history') return Promise.resolve(json({ keep: body.keep, deleted: 0 }))
    const id = String(body.id)
    switch (body.action) {
      case 'list':
        return Promise.resolve(
          json({
            keep: true,
            threads: [...kept]
              .reverse()
              .map(([key, t]) => ({ id: key, title: 't', turns: t.turns.length, updatedAt: AT })),
          }),
        )
      case 'open': {
        const thread = kept.get(id)
        return Promise.resolve(thread ? json({ id, thread, updatedAt: AT }) : json({ error: 'not_found' }, 404))
      }
      case 'save':
        if (failSaves > 0) {
          failSaves--
          return Promise.resolve(json({ error: 'failed' }, 500))
        }
        kept.delete(id)
        kept.set(id, body.thread as Thread)
        return Promise.resolve(json({ updatedAt: AT }))
      default:
        return Promise.resolve(json({ deleted: kept.delete(id) ? 1 : 0 }))
    }
  }

  const saves = () => accountCalls.filter((c) => c.body.action === 'save')
  const threadCalls = () => accountCalls.filter((c) => c.url.startsWith('/account/ask-threads/'))

  async function answerWith(hook: { current: ReturnType<typeof useAsk> }, question: string, text: string) {
    const before = calls.length
    const turns = hook.current.thread.turns.length
    void hook.current.ask(question)
    await vi.waitFor(() => expect(calls).toHaveLength(before + 1))
    lastCall().send({ type: 'text', text }, { type: 'done', stop: 'end_turn' })
    await vi.waitFor(() => expect(hook.current.thread.turns).toHaveLength(turns + 2))
  }

  beforeEach(() => {
    kept = new Map()
    accountCalls = []
    failSaves = 0
    fetchSpy.mockImplementation(account)
    setupMock.getAskSetup.mockResolvedValue(SETUP)
  })

  it('sends nothing to the account with keeping off, the default, and keeps the conversation here as before', async () => {
    setupMock.getAskSetup.mockResolvedValue({ ...SETUP, keepAskHistory: false })
    saveThread(localStorage, BOOK, savedThread())
    const hook = mountHook(useKept, { book: BOOK, signedIn: true, active: true })
    await vi.waitFor(() => expect(hook.current.setup).toMatchObject({ keepAskHistory: false }))
    expect(hook.current).toMatchObject({ keptIn: 'browser', threadId: null, thread: savedThread() })
    await answerWith(hook, 'And then?', 'He sails.')
    expect(loadThread(localStorage, BOOK).turns).toHaveLength(4)
    hook.current.clear()
    await vi.waitFor(() => expect(hook.current.thread.turns).toEqual([]))
    expect(localStorage.getItem(threadKey(BOOK))).toBeNull()
    expect(threadCalls()).toEqual([])
  })

  it('asks for the setup once the panel opens, and never while signed out', async () => {
    const hook = mountHook(useKept, { book: BOOK, signedIn: true, active: false })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(setupMock.getAskSetup).not.toHaveBeenCalled()
    hook.rerender({ book: BOOK, signedIn: true, active: true })
    await vi.waitFor(() => expect(setupMock.getAskSetup).toHaveBeenCalledTimes(1))
    const signedOut = mountHook(useKept, { book: OTHER_BOOK, signedIn: false, active: true })
    await vi.waitFor(() => expect(signedOut.current.setup).toEqual({ signedIn: false }))
    expect(setupMock.getAskSetup).toHaveBeenCalledTimes(1)
  })

  it('brings this browser’s conversation into the account once, and removes the local copy', async () => {
    saveThread(localStorage, BOOK, savedThread())
    const hook = mountHook(useKept, { book: BOOK, signedIn: true, active: true })
    await vi.waitFor(() => expect(hook.current.keptIn).toBe('account'))
    await vi.waitFor(() => expect(kept.size).toBe(1))
    const [id, thread] = [...kept][0] ?? []
    expect(thread).toEqual(savedThread())
    expect(hook.current).toMatchObject({ threadId: id, thread: savedThread() })
    expect(localStorage.getItem(threadKey(BOOK))).toBeNull()
    hook.unmount()
    const again = mountHook(useKept, { book: BOOK, signedIn: true, active: true })
    await vi.waitFor(() => expect(again.current.threadId).toBe(id))
    expect(saves()).toHaveLength(1)
  })

  it('opens the newest conversation kept for the book', async () => {
    kept.set('00000000-0000-4000-8000-000000000001', { ...savedThread(), turns: savedThread().turns.slice(0, 1) })
    kept.set('00000000-0000-4000-8000-000000000002', savedThread())
    const hook = mountHook(useKept, { book: BOOK, signedIn: true, active: true })
    await vi.waitFor(() => expect(hook.current.threadId).toBe('00000000-0000-4000-8000-000000000002'))
    expect(hook.current.thread).toEqual(savedThread())
    expect(saves()).toEqual([])
  })

  it('saves the whole conversation after a finished answer, and tries a failed save again', async () => {
    const hook = mountHook(useKept, { book: BOOK, signedIn: true, active: true })
    await vi.waitFor(() => expect(hook.current.keptIn).toBe('account'))
    failSaves = 1
    await answerWith(hook, 'Who is Ishmael?', 'The narrator.')
    await vi.waitFor(() => expect(saves()).toHaveLength(1))
    expect(kept.size).toBe(0)
    hook.rerender({ book: BOOK, signedIn: true, active: false })
    hook.rerender({ book: BOOK, signedIn: true, active: true })
    await vi.waitFor(() => expect(kept.size).toBe(1))
    expect(kept.get(hook.current.threadId ?? '')?.turns).toMatchObject([
      { role: 'user', text: 'Who is Ishmael?' },
      { role: 'assistant', text: 'The narrator.' },
    ])
    expect(localStorage.getItem(threadKey(BOOK))).toBeNull()
  })

  it('starts a new conversation under a new id with New, keeping the last one', async () => {
    const hook = mountHook(useKept, { book: BOOK, signedIn: true, active: true })
    await vi.waitFor(() => expect(hook.current.keptIn).toBe('account'))
    await answerWith(hook, 'First?', 'One.')
    const first = hook.current.threadId
    await hook.current.startNew()
    await vi.waitFor(() => expect(hook.current.threadId).not.toBe(first))
    expect(hook.current.thread.turns).toEqual([])
    await answerWith(hook, 'Second?', 'Two.')
    await vi.waitFor(() => expect(kept.size).toBe(2))
    expect(kept.get(first ?? '')?.turns[0]?.text).toBe('First?')
    expect(kept.get(hook.current.threadId ?? '')?.turns[0]?.text).toBe('Second?')
  })

  it('turns keeping on and brings the conversation in, then off, keeping the open one in this browser', async () => {
    setupMock.getAskSetup.mockResolvedValue({ ...SETUP, keepAskHistory: false })
    saveThread(localStorage, BOOK, savedThread())
    const hook = mountHook(useKept, { book: BOOK, signedIn: true, active: true })
    await vi.waitFor(() => expect(hook.current.setup).toMatchObject({ keepAskHistory: false }))
    expect(await hook.current.setKeep(true)).toBe(true)
    await vi.waitFor(() => expect(kept.size).toBe(1))
    await vi.waitFor(() => expect(hook.current).toMatchObject({ keptIn: 'account', setup: { keepAskHistory: true } }))
    expect(localStorage.getItem(threadKey(BOOK))).toBeNull()

    await answerWith(hook, 'And then?', 'He sails.')
    expect(await hook.current.setKeep(false)).toBe(true)
    await vi.waitFor(() => expect(hook.current.keptIn).toBe('browser'))
    expect(loadThread(localStorage, BOOK).turns).toHaveLength(4)
    expect(hook.current.thread.turns).toHaveLength(4)
    expect(accountCalls.filter((c) => c.url === '/account/ask-history').map((c) => c.body)).toEqual([
      { keep: true },
      { keep: false },
    ])
  })
})

interface PlaceProps extends KeptProps {
  position: PagePosition
}

const useAt = ({ book, signedIn, active, position }: PlaceProps) => useAsk(book, position, { signedIn, active })

describe('useAsk keeping quiz results', () => {
  /** Every save the fake account got, and how many more it should refuse. */
  let resultSaves: Record<string, unknown>[]
  let failResults: number
  /** The refusal the fake account answers a failing save with. */
  let refusedWith: { status: number; error: string }

  function quizzes(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
    const url = String(input)
    if (!url.startsWith('/account/quizzes/')) return streamedAnswer(input, init)
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    resultSaves.push(body)
    if (failResults > 0) {
      failResults--
      return Promise.resolve(refusal(refusedWith.status, { error: refusedWith.error }))
    }
    return Promise.resolve(refusal(200, { id: body.id }))
  }

  const second: QuizQuestion = { ...question, question: 'Who is the captain?', answer: 1 }

  /** Asks for a quiz of two questions and waits for it to arrive. */
  async function quizOn(hook: { current: ReturnType<typeof useAsk> }) {
    const before = calls.length
    const turns = hook.current.thread.turns.length
    void hook.current.ask('Quiz me', null, { action: 'quiz' })
    await vi.waitFor(() => expect(calls).toHaveLength(before + 1))
    lastCall().send({ type: 'quiz', span: 'two', questions: [question, second] }, { type: 'done', stop: 'end_turn' })
    await vi.waitFor(() => expect(hook.current.thread.turns).toHaveLength(turns + 2))
    return turns + 1
  }

  const quizAt = (hook: { current: ReturnType<typeof useAsk> }, index: number) => {
    const study = hook.current.thread.turns[index]?.study
    if (study?.kind !== 'quiz') throw new Error('not a quiz')
    return study
  }

  beforeEach(() => {
    resultSaves = []
    failResults = 0
    refusedWith = { status: 500, error: 'failed' }
    fetchSpy.mockImplementation(quizzes)
    setupMock.getAskSetup.mockResolvedValue({ ...SETUP, keepAskHistory: false })
  })

  it('saves a finished quiz once, with the place it was asked from, and says it is saved', async () => {
    const hook = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_TWO })
    await vi.waitFor(() => expect(hook.current.setup).toMatchObject({ signedIn: true }))
    const before = calls.length
    void hook.current.ask('Quiz me', null, { action: 'quiz' })
    await vi.waitFor(() => expect(calls).toHaveLength(before + 1))
    hook.rerender({ book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    lastCall().send({ type: 'quiz', span: 'two', questions: [question, second] }, { type: 'done', stop: 'end_turn' })
    await vi.waitFor(() => expect(hook.current.thread.turns).toHaveLength(2))
    const resultId = quizAt(hook, 1).resultId
    expect(quizAt(hook, 1)).toMatchObject({ upTo: PAGE_TWO, resultId: expect.any(String) })

    hook.current.pick(1, 0, 0)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(resultSaves).toEqual([])
    hook.current.pick(1, 1, 3)

    await vi.waitFor(() => expect(quizAt(hook, 1).saved).toBe(true))
    expect(resultSaves).toEqual([
      {
        action: 'save',
        id: resultId,
        upTo: PAGE_TWO,
        span: 'two',
        followUpOf: null,
        questions: [
          { question: question.question, choices: question.choices, answer: 0, picked: 0, why: question.why },
          { question: second.question, choices: second.choices, answer: 1, picked: 3, why: second.why },
        ],
      },
    ])
    expect(hook.current.savedResults).toBe(1)
    expect(loadThread(localStorage, BOOK).turns[1]?.study).toMatchObject({ saved: true })
    hook.unmount()
    const again = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    await vi.waitFor(() => expect(again.current.thread.turns).toHaveLength(2))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(resultSaves).toHaveLength(1)
  })

  it('tries a failed save again on the next pick, and on a reload, under the same id', async () => {
    const hook = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    const first = await quizOn(hook)
    failResults = 2
    hook.current.pick(first, 0, 1)
    hook.current.pick(first, 1, 1)
    await vi.waitFor(() => expect(resultSaves).toHaveLength(1))
    expect(quizAt(hook, first).saved).toBeUndefined()

    const next = await quizOn(hook)
    hook.current.pick(next, 0, 1)
    await vi.waitFor(() => expect(resultSaves).toHaveLength(2))
    expect(quizAt(hook, first).saved).toBeUndefined()

    hook.unmount()
    const again = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    await vi.waitFor(() => expect(quizAt(again, first).saved).toBe(true))
    expect(resultSaves.map((body) => body.id)).toEqual([
      quizAt(again, first).resultId,
      quizAt(again, first).resultId,
      quizAt(again, first).resultId,
    ])
    expect(quizAt(again, next).saved).toBeUndefined()
  })

  it('sends a follow-up with the first quiz’s result, and links the new result to it, also on retry', async () => {
    const hook = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_TWO })
    const first = '00000000-0000-4000-8000-0000000000aa'
    fetchSpy.mockImplementationOnce(() => Promise.resolve(refusal(500, { error: 'failed' })))
    void hook.current.ask('Quiz me again on what I missed.', null, { action: 'quiz', followUp: first })
    await vi.waitFor(() => expect(hook.current.failure?.problem).toBe('failed'))
    hook.current.retry()
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(lastCall().request).toMatchObject({ action: 'quiz', followUp: first, position: PAGE_TWO })
    lastCall().send({ type: 'quiz', span: 'two', questions: [question, second] }, { type: 'done', stop: 'end_turn' })
    await vi.waitFor(() => expect(hook.current.thread.turns).toHaveLength(2))
    expect(quizAt(hook, 1).followUpOf).toBe(first)
    hook.current.pick(1, 0, 1)
    hook.current.pick(1, 1, 1)
    await vi.waitFor(() => expect(resultSaves).toHaveLength(1))
    expect(resultSaves[0]).toMatchObject({ followUpOf: first })
  })

  it('stops sending a save the account refused for good, as for a book that is gone', async () => {
    const hook = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    const first = await quizOn(hook)
    failResults = 99
    refusedWith = { status: 404, error: 'not_found' }
    hook.current.pick(first, 0, 1)
    hook.current.pick(first, 1, 1)
    await vi.waitFor(() => expect(resultSaves).toHaveLength(1))
    const next = await quizOn(hook)
    hook.current.pick(next, 0, 1)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(resultSaves).toHaveLength(1)
    expect(quizAt(hook, first).saved).toBeUndefined()
  })

  it('saves nothing while signed out, and nothing for a quiz from before results were kept', async () => {
    const signedOut = mountHook(useAt, { book: BOOK, signedIn: false, active: true, position: PAGE_ONE })
    const index = await quizOn(signedOut)
    signedOut.current.pick(index, 0, 0)
    signedOut.current.pick(index, 1, 0)
    await vi.waitFor(() => expect(loadThread(localStorage, BOOK).turns[index]?.study).toMatchObject({ kind: 'quiz' }))
    signedOut.unmount()

    const thread = loadThread(localStorage, BOOK)
    const { upTo: _, ...old } = (thread.turns[index]?.study ?? {}) as Record<string, unknown>
    saveThread(localStorage, OTHER_BOOK, {
      ...thread,
      turns: thread.turns.map((t, i) => (i === index ? { ...t, study: old as never } : t)),
    })
    mountHook(useAt, { book: OTHER_BOOK, signedIn: true, active: true, position: PAGE_ONE })
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(resultSaves).toEqual([])
  })

  const { choices: _choices, answer: _answer, ...common } = question as ChoiceQuestion
  const blank: QuizQuestion = { ...common, kind: 'blank', question: 'It sails from ____.', accepted: ['Nantucket'] }
  const short: QuizQuestion = { ...common, kind: 'short', expected: 'To hunt.', points: ['To hunt'] }

  /** Asks for a quiz of these questions and waits for it to arrive; answers its result's id. */
  async function writtenQuiz(hook: { current: ReturnType<typeof useAsk> }, ...questions: QuizQuestion[]) {
    void hook.current.ask('Quiz me', null, { action: 'quiz' })
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    expect(lastCall().request).toMatchObject({ action: 'quiz', mixed: true })
    lastCall().send({ type: 'quiz', span: 'two', questions }, { type: 'done', stop: 'end_turn' })
    await vi.waitFor(() => expect(hook.current.thread.turns).toHaveLength(2))
    return quizAt(hook, 1).resultId ?? ''
  }

  it('saves the quiz again under its id when a mark is overruled, before or after it was saved', async () => {
    const hook = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    const id = await writtenQuiz(hook, blank)
    hook.current.quizMarks.check(id, 0, 'Boston')
    await vi.waitFor(() => expect(quizAt(hook, 1).saved).toBe(true))
    hook.current.quizMarks.markAs(id, 0, true)
    await vi.waitFor(() => expect(resultSaves).toHaveLength(2))
    await vi.waitFor(() => expect(quizAt(hook, 1).saved).toBe(true))
    expect(resultSaves).toMatchObject([
      { id, questions: [{ given: 'Boston', right: false, markedBy: 'match' }] },
      { id, questions: [{ given: 'Boston', right: true, markedBy: 'reader' }] },
    ])
  })

  it('sends a quiz changed while its save was on the way once more, and then no more', async () => {
    const hook = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    const id = await writtenQuiz(hook, blank)
    let land = () => {}
    fetchSpy.mockImplementationOnce((_url, init) => {
      resultSaves.push(JSON.parse(String(init?.body)))
      return new Promise((resolve) => {
        land = () => resolve(refusal(200, { id }))
      })
    })
    hook.current.quizMarks.check(id, 0, 'Boston')
    await vi.waitFor(() => expect(resultSaves).toHaveLength(1))
    hook.current.quizMarks.markAs(id, 0, true)
    land()
    await vi.waitFor(() => expect(quizAt(hook, 1).saved).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(resultSaves).toHaveLength(2)
    expect(resultSaves[1]).toMatchObject({ questions: [{ right: true, markedBy: 'reader' }] })
  })

  it('saves a quiz finished offline once the connection is back', async () => {
    const hook = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    const id = await writtenQuiz(hook, blank)
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
    hook.current.quizMarks.check(id, 0, 'Nantucket')
    await vi.waitFor(() => expect(fetchSpy.mock.calls.at(-1)?.[0]).toContain('/account/quizzes/'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(quizAt(hook, 1).saved).toBeUndefined()
    fetchSpy.mockImplementation(quizzes)
    online.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await vi.waitFor(() => expect(quizAt(hook, 1).saved).toBe(true))
  })

  it('sends nothing over and over while the player has the conversation', async () => {
    const hook = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    const id = await writtenQuiz(hook, blank)
    let land = () => {}
    fetchSpy.mockImplementationOnce((_url, init) => {
      resultSaves.push(JSON.parse(String(init?.body)))
      return new Promise((resolve) => {
        land = () => resolve(refusal(200, { id }))
      })
    })
    hook.current.quizMarks.check(id, 0, 'Nantucket')
    await vi.waitFor(() => expect(resultSaves).toHaveLength(1))
    const { release } = await claimThread(BOOK)
    await vi.waitFor(() => expect(hook.current.lent).toBe(true))
    land()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(resultSaves).toHaveLength(1)
    await release()
    await vi.waitFor(() => expect(hook.current.lent).toBe(false))
    await vi.waitFor(() => expect(quizAt(hook, 1).saved).toBe(true))
    expect(resultSaves).toHaveLength(2)
  })

  it('takes a mark that came while the player had the conversation once it is back', async () => {
    const hook = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    const id = await writtenQuiz(hook, short)
    let land = () => {}
    fetchSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          land = () => resolve(refusal(200, { right: true, feedback: 'Yes.' }))
        }),
    )
    hook.current.quizMarks.check(id, 0, 'To hunt')
    await vi.waitFor(() => expect(hook.current.quizMarks.markingOf(id, 0)).toBe('marking'))
    const { release } = await claimThread(BOOK)
    land()
    await vi.waitFor(() => expect(hook.current.quizMarks.markingOf(id, 0)).toBeNull())
    await release()
    await vi.waitFor(() =>
      expect(quizAt(hook, 1)).toMatchObject({ questions: [{ right: true, markedBy: 'model' }], saved: true }),
    )
  })

  it('drops a mark that comes after the reader opened another conversation', async () => {
    const hook = mountHook(useAt, { book: BOOK, signedIn: true, active: true, position: PAGE_ONE })
    const id = await writtenQuiz(hook, short)
    let land = () => {}
    fetchSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          land = () => resolve(refusal(200, { right: true, feedback: 'Yes.' }))
        }),
    )
    hook.current.quizMarks.check(id, 0, 'To hunt')
    await vi.waitFor(() => expect(hook.current.quizMarks.markingOf(id, 0)).toBe('marking'))
    hook.current.clear()
    land()
    await vi.waitFor(() => expect(hook.current.quizMarks.markingOf(id, 0)).toBeNull())
    expect(hook.current.thread.turns).toEqual([])
    expect(resultSaves).toEqual([])
  })
})

it('says the list of results has changed once a study guide has ended', async () => {
  const hook = await mountOn(BOOK)
  void hook.current.ask('Write a study guide from what I missed.', null, { action: 'guide', upToPage: true })
  await vi.waitFor(() => expect(calls).toHaveLength(1))
  expect(hook.current.savedResults).toBe(0)
  lastCall().send({ type: 'text', text: 'Look again.' }, { type: 'done', stop: 'end_turn' })
  await vi.waitFor(() => expect(hook.current.thread.turns).toHaveLength(2))
  await vi.waitFor(() => expect(hook.current.savedResults).toBe(1))
})

describe('a conversation claimed by the player', () => {
  const asked = (question: string, answer: string, stopped = false) => [
    { role: 'user', text: question },
    { role: 'assistant', text: answer, ...(stopped ? { stopped: true } : {}) },
  ]

  it('stops the answer on its way and keeps it, then opens again with what was asked meanwhile', async () => {
    const hook = await mountOn(BOOK)
    void hook.current.ask('What happens?')
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    lastCall().send({ type: 'text', text: 'He goes' })
    await vi.waitFor(() => expect(hook.current.pending?.text).toBe('He goes'))

    const { release } = await claimThread(BOOK)
    const kept = loadThread(localStorage, BOOK)
    expect(kept.turns).toMatchObject(asked('What happens?', 'He goes', true))

    /** The reader's own hook asks and writes nothing while the player has the conversation. */
    await hook.current.ask('Again?')
    expect(calls).toHaveLength(1)
    hook.current.setTutor(true)
    expect(loadThread(localStorage, BOOK)).toEqual(kept)

    const added = { ...kept, turns: [...kept.turns, ...savedThread().turns] }
    saveThread(localStorage, BOOK, added)
    await release()
    await vi.waitFor(() => expect(hook.current.thread).toEqual(added))
    void hook.current.ask('And now?')
    await vi.waitFor(() => expect(calls).toHaveLength(2))
  })

  it('is given back only once an answer the claimant was still reading is kept', async () => {
    const reader = await mountOn(BOOK)
    const { release } = await claimThread(BOOK)
    const player = mountHook(useAskOn, { book: BOOK, position: PAGE_ONE })
    void player.current.ask('Who is that?')
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    lastCall().send({ type: 'text', text: 'Ishm' })
    await vi.waitFor(() => expect(player.current.pending?.text).toBe('Ishm'))
    player.unmount()
    await release()
    await vi.waitFor(() => expect(reader.current.thread.turns).toMatchObject(asked('Who is that?', 'Ishm', true)))
  })
})

const useSignedInAsk = () => useAsk(BOOK, PAGE_ONE, { signedIn: true, active: true })

describe('a setting changed in the player while it has the conversation', () => {
  const setupWith = (keepAskHistory: boolean): AskSetup => ({
    signedIn: true,
    hasKey: true,
    keys: { anthropic: true, openai: false, compatible: false },
    model: 'claude-opus-5-5',
    endpointModel: null,
    provider: 'anthropic',
    prompts: [],
    saveWords: true,
    keepAskHistory,
  })
  const AT = '2026-12-16T10:00:00.000Z'

  it.each([true, false])('is asked for again before the conversation opens: keeping goes from %s', async (before) => {
    const saves: unknown[] = []
    fetchSpy.mockImplementation(async (_url, init) => {
      const { action } = JSON.parse(String(init?.body)) as { action: string }
      if (action === 'list')
        return Response.json({ keep: true, threads: [{ id: KEPT, title: 't', turns: 2, updatedAt: AT }] })
      if (action === 'open') return Response.json({ id: KEPT, thread: savedThread(), updatedAt: AT })
      saves.push(action)
      return Response.json({ updatedAt: AT })
    })
    setupMock.getAskSetup.mockResolvedValue(setupWith(before))
    const hook = mountHook(useSignedInAsk, {})
    await vi.waitFor(() => expect(hook.current.keptIn).toBe(before ? 'account' : 'browser'))
    const { release } = await claimThread(BOOK)
    setupMock.getAskSetup.mockResolvedValue(setupWith(!before))
    /** What the player leaves: in the account once keeping is on, and in this browser once it is off. */
    if (before) saveThread(localStorage, BOOK, savedThread())
    await release()
    await vi.waitFor(() => expect(hook.current.keptIn).toBe(before ? 'browser' : 'account'))
    await vi.waitFor(() => expect(hook.current.thread.turns).toHaveLength(2))
    expect(saves).toEqual([])
    expect(loadThread(localStorage, BOOK).turns).toHaveLength(before ? 2 : 0)
  })
})

it('keeps the setup it had when the connection is gone as the conversation comes back', async () => {
  fetchSpy.mockRejectedValue(new TypeError('Failed to fetch'))
  const signedIn: AskSetup = {
    signedIn: true,
    hasKey: true,
    keys: { anthropic: true, openai: false, compatible: false },
    model: 'claude-opus-5-5',
    endpointModel: null,
    provider: 'anthropic',
    prompts: [],
    saveWords: true,
    keepAskHistory: false,
  }
  setupMock.getAskSetup.mockResolvedValue(signedIn)
  const hook = mountHook(useSignedInAsk, {})
  await vi.waitFor(() => expect(hook.current.setup).toEqual(signedIn))
  const { release } = await claimThread(BOOK)
  setupMock.getAskSetup.mockRejectedValue(new TypeError('Failed to fetch'))
  const asked = setupMock.getAskSetup.mock.calls.length
  await release()
  await vi.waitFor(() => expect(setupMock.getAskSetup.mock.calls.length).toBeGreaterThan(asked))
  await vi.waitFor(() => expect(hook.current.setup).toEqual(signedIn))
})

describe('asking where there is no page', () => {
  it('sends through the function it is given, with no position', async () => {
    const send = vi.fn(async () => ({ ok: false as const, problem: 'too_early' as const }))
    const hook = mountHook(() => useAsk(BOOK, null, { send }), {})
    await vi.waitFor(() => expect(hook.current.thread.turns).toEqual([]))
    await hook.current.ask('What was just said?', null, { action: 'explain' })
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ position: null, question: 'What was just said?', action: 'explain' }),
      expect.any(AbortSignal),
    )
    expect(fetchSpy).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(hook.current.failure).toMatchObject({ problem: 'too_early' }))
  })
})
