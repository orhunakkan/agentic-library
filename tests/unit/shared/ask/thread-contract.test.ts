import { describe, expect, it } from 'vitest'
import { THREAD_TURNS_MAX } from '~/shared/ask/thread'
import {
  ASK_HISTORY_PATH,
  askHistoryEndpoint,
  askThreadsEndpoint,
  parseAskHistoryBody,
  parseAskThreadsBody,
} from '~/shared/ask/thread-contract'

const ID = '0b7f4c1e-5d3a-4f1b-9c2d-8e6a7b5c4d3e'
const turn = (i: number) => ({ role: i % 2 ? 'assistant' : 'user', text: `turn ${i}`, citations: [], at: i })
const thread = (turns = [turn(0), turn(1)]) => ({ v: 1, wholeBook: false, turns })

describe('parseAskThreadsBody', () => {
  it('takes each action with what it needs', () => {
    expect(parseAskThreadsBody({ action: 'list' })).toEqual({ action: 'list' })
    expect(parseAskThreadsBody({ action: 'open', id: ID })).toEqual({ action: 'open', id: ID })
    expect(parseAskThreadsBody({ action: 'delete', id: ID })).toEqual({ action: 'delete', id: ID })
    expect(parseAskThreadsBody({ action: 'delete_book' })).toEqual({ action: 'delete_book' })
    expect(parseAskThreadsBody({ action: 'save', id: ID, thread: thread() })).toEqual({
      action: 'save',
      id: ID,
      thread: thread(),
    })
  })

  it('refuses an unknown action, an id that is not a UUID, and fields an action doesn’t take', () => {
    for (const body of [
      null,
      [],
      { action: 'rename', id: ID },
      { action: 'open' },
      { action: 'open', id: 'not-a-uuid' },
      { action: 'delete', id: 5 },
      { action: 'list', id: ID },
      { action: 'delete_book', id: ID },
      { action: 'open', id: ID, thread: thread() },
      { action: 'list', extra: true },
    ]) {
      expect(parseAskThreadsBody(body), JSON.stringify(body)).toBeNull()
    }
  })

  it('refuses a save whose thread is not a thread, or has no turns left once checked', () => {
    for (const value of [
      undefined,
      'thread',
      { v: 2, turns: [turn(0)] },
      thread([]),
      thread([{ role: 'system', text: 'x', citations: [], at: 0 }]),
    ]) {
      expect(parseAskThreadsBody({ action: 'save', id: ID, thread: value }), JSON.stringify(value)).toBeNull()
    }
  })

  it('keeps the last THREAD_TURNS_MAX turns of a longer thread', () => {
    const long = thread(Array.from({ length: THREAD_TURNS_MAX + 3 }, (_, i) => turn(i)))
    const parsed = parseAskThreadsBody({ action: 'save', id: ID, thread: long })
    expect(parsed?.action === 'save' && parsed.thread.turns).toHaveLength(THREAD_TURNS_MAX)
    expect(parsed?.action === 'save' && parsed.thread.turns[0]?.text).toBe('turn 3')
  })

  it('takes the id in any case, lower-cased, so one conversation has one id', () => {
    expect(parseAskThreadsBody({ action: 'open', id: ID.toUpperCase() })).toEqual({ action: 'open', id: ID })
  })
})

describe('parseAskHistoryBody', () => {
  it('takes keeping on or off, and deleting what was kept only with off', () => {
    expect(parseAskHistoryBody({ keep: true })).toEqual({ keep: true })
    expect(parseAskHistoryBody({ keep: false })).toEqual({ keep: false })
    expect(parseAskHistoryBody({ keep: false, deleteKept: true })).toEqual({ keep: false, deleteKept: true })
  })

  it('refuses anything else', () => {
    for (const body of [
      null,
      {},
      { keep: 'yes' },
      { keep: true, deleteKept: true },
      { keep: false, deleteKept: false },
      { keep: false, other: 1 },
    ]) {
      expect(parseAskHistoryBody(body), JSON.stringify(body)).toBeNull()
    }
  })
})

describe('the paths', () => {
  it('put a book’s conversations under the account, with the slug encoded', () => {
    expect(askThreadsEndpoint('the-prophet').path).toBe('/account/ask-threads/the-prophet')
    expect(askThreadsEndpoint('a/b').path).toBe('/account/ask-threads/a%2Fb')
    expect(askHistoryEndpoint.path).toBe(ASK_HISTORY_PATH)
    expect(ASK_HISTORY_PATH).toBe('/account/ask-history')
  })
})
