import { describe, expect, it, vi } from 'vitest'
import {
  isCurrentText,
  type KnownText,
  pagesToRead,
  runReads,
  untilStopped,
} from '~/client/features/notes/note-ai-loop'
import type { NoteAiResult } from '~/client/features/notes/notes-ai-client'
import type { PageText } from '~/shared/notes/ai-contract'
import type { Stroke } from '~/shared/notes/format'

const stroke = (x: number): Stroke => ({ tool: 'pen', color: 'ink', width: 'fine', points: [x, 1, 50] })

const textOf = (pageId: string, current = true): PageText => ({
  pageId,
  text: `Text of ${pageId}`,
  model: 'claude-haiku-5-5',
  readAt: '2026-12-08T10:00:00.000Z',
  current,
  own: null,
})

describe('isCurrentText', () => {
  const strokes = [stroke(1)]

  it('is current while the server says so and the page holds the strokes it was read with', () => {
    expect(isCurrentText({ text: textOf('a'), strokes }, strokes)).toBe(true)
  })

  it('is out of date when the server says so, or the page’s strokes changed, even to equal ones', () => {
    expect(isCurrentText({ text: textOf('a', false), strokes }, strokes)).toBe(false)
    expect(isCurrentText({ text: textOf('a'), strokes }, [...strokes])).toBe(false)
    expect(isCurrentText(undefined, strokes)).toBe(false)
  })
})

describe('pagesToRead', () => {
  it('lists the inked pages without current text, in order', () => {
    const one = [stroke(1)]
    const two = [stroke(2)]
    const pages = [
      { id: 'a', strokes: one },
      { id: 'b', strokes: [] },
      { id: 'c', strokes: two },
      { id: 'd', strokes: [stroke(4)] },
    ]
    const texts = new Map<string, KnownText>([
      ['a', { text: textOf('a'), strokes: one }],
      ['c', { text: textOf('c'), strokes: [stroke(2)] }],
    ])
    expect(pagesToRead(pages, texts)).toEqual(['c', 'd'])
  })

  it('also lists the pages the server says are unread, whatever the editor knows, in page order', () => {
    const one = [stroke(1)]
    const pages = [
      { id: 'a', strokes: one },
      { id: 'b', strokes: [] },
      { id: 'c', strokes: [stroke(3)] },
    ]
    const texts = new Map<string, KnownText>([['a', { text: textOf('a'), strokes: one }]])
    expect(pagesToRead(pages, texts, new Set(['c', 'a', 'b']))).toEqual(['a', 'c'])
  })
})

/** A read that answers each page's text, or the failure given for it. */
function reader(failures: Record<string, NoteAiResult<PageText>> = {}) {
  return vi.fn(
    async (pageId: string): Promise<NoteAiResult<PageText>> => failures[pageId] ?? { ok: true, value: textOf(pageId) },
  )
}

describe('runReads', () => {
  it('reads each page in turn, saying how far it has got before each, and keeps each text', async () => {
    const read = reader()
    const progress: [number, number][] = []
    const texts: PageText[] = []
    const end = await runReads({
      pageIds: ['a', 'b', 'c'],
      read,
      signal: new AbortController().signal,
      onProgress: (done, total) => progress.push([done, total]),
      onText: (text) => texts.push(text),
    })
    expect(end).toBeNull()
    expect(read.mock.calls.map(([pageId]) => pageId)).toEqual(['a', 'b', 'c'])
    expect(progress).toEqual([
      [0, 3],
      [1, 3],
      [2, 3],
    ])
    expect(texts.map((t) => t.pageId)).toEqual(['a', 'b', 'c'])
  })

  it('stops at the first refusal and answers it, keeping the texts read before', async () => {
    const read = reader({ b: { ok: false, problem: 'no_vision' } })
    const texts: PageText[] = []
    const end = await runReads({
      pageIds: ['a', 'b', 'c'],
      read,
      signal: new AbortController().signal,
      onProgress: () => {},
      onText: (text) => texts.push(text),
    })
    expect(end).toEqual({ ok: false, problem: 'no_vision' })
    expect(read).toHaveBeenCalledTimes(2)
    expect(texts.map((t) => t.pageId)).toEqual(['a'])
  })

  it('ends with nothing to say when the reader stops it, before or during a read', async () => {
    const controller = new AbortController()
    const read = vi.fn(async (pageId: string): Promise<NoteAiResult<PageText>> => {
      if (pageId === 'b') {
        controller.abort()
        return { ok: false, problem: 'stopped' }
      }
      return { ok: true, value: textOf(pageId) }
    })
    const end = await runReads({
      pageIds: ['a', 'b', 'c'],
      read,
      signal: controller.signal,
      onProgress: () => {},
      onText: () => {},
    })
    expect(end).toBeNull()
    expect(read).toHaveBeenCalledTimes(2)

    const stopped = new AbortController()
    const after = vi.fn(async (pageId: string): Promise<NoteAiResult<PageText>> => {
      stopped.abort()
      return { ok: true, value: textOf(pageId) }
    })
    const texts: PageText[] = []
    expect(
      await runReads({
        pageIds: ['a', 'b'],
        read: after,
        signal: stopped.signal,
        onProgress: () => {},
        onText: (text) => texts.push(text),
      }),
    ).toBeNull()
    expect(after).toHaveBeenCalledTimes(1)
    expect(texts).toHaveLength(1)
  })
})

describe('untilStopped', () => {
  it('answers what the promise answers', async () => {
    expect(await untilStopped(Promise.resolve(true), new AbortController().signal)).toEqual({ value: true })
  })

  it('answers stopped as soon as the signal aborts, without waiting for the promise', async () => {
    const controller = new AbortController()
    const waiting = untilStopped(new Promise<boolean>(() => {}), controller.signal)
    controller.abort()
    expect(await waiting).toBe('stopped')
  })

  it('answers stopped at once for a signal already aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    expect(await untilStopped(Promise.resolve(true), controller.signal)).toBe('stopped')
  })
})
