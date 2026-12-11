import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createPendingChanges,
  type DrainAnswer,
  type PendingChange,
  type PendingSenders,
  type Refusal,
} from '~/client/features/offline/pending-changes'
import {
  afterDrain,
  browserPendingSender,
  createPendingSender,
  refusalText,
} from '~/client/features/offline/pending-sender'
import { ACCOUNT_KEY } from '~/client/features/sync/local'
import { RETRY_MS } from '~/client/features/sync/outbox'
import { memoryStorage } from '../../../../fixtures/cache-storage'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
/** The toast's line for `refused`, in English, as the page shows it. */
const said = (refused: readonly Refusal[], locale?: string) =>
  refusalText(refused, locale)
    .map((sentence) => english._(sentence))
    .join(' ')

/** The lists a drain loads again for a downloaded book; none is downloaded here, so neither is called. */
vi.mock('~/server/account-functions', () => ({ getBookHighlights: vi.fn(), getBookBookmarks: vi.fn() }))

const BOOK = 'essays'

const remove = (id: string, at = 1, book = BOOK): PendingChange => ({ kind: 'highlight-delete', id, book, at })

function senders(over: Partial<PendingSenders> = {}): PendingSenders {
  const fail = async () => ({ ok: false, problem: 'failed' }) as const
  return {
    createHighlight: vi.fn(fail),
    updateHighlight: vi.fn(fail),
    deleteHighlight: vi.fn(async () => ({ ok: true, value: true }) as const),
    createBookmark: vi.fn(fail),
    deleteBookmark: vi.fn(fail),
    ...over,
  }
}

let storage: Storage
let timers: { run: () => void; ms: number }[]

beforeEach(() => {
  storage = memoryStorage()
  timers = []
})

function sender(send: PendingSenders = senders(), after = vi.fn(async () => {})) {
  const queue = createPendingChanges(() => storage)
  const it = createPendingSender({
    queue,
    senders: send,
    storage: () => storage,
    afterDrain: after,
    setTimer: (run, ms) => {
      timers.push({ run, ms })
      return timers.length
    },
    clearTimer: (timer) => {
      timers.splice(Number(timer) - 1, 1, { run: () => {}, ms: -1 })
    },
  })
  return { queue, sender: it, send, after }
}

describe('createPendingSender', () => {
  it('drains when a page loads with the queue’s account signed in, and says what came of it', async () => {
    const { queue, sender: pending, after } = sender()
    queue.add('ada', remove('h1'))
    await pending.signedIn('ada')
    expect(queue.count()).toBe(0)
    expect(after).toHaveBeenCalledExactlyOnceWith('ada', expect.objectContaining({ sent: 1, books: [BOOK] }))
  })

  it('forgets the queue, sending nothing, when another account is signed in', async () => {
    const { queue, sender: pending, send } = sender()
    queue.add('ada', remove('h1'))
    await pending.signedIn('bea')
    expect(queue.count()).toBe(0)
    expect(send.deleteHighlight).not.toHaveBeenCalled()
  })

  it('does nothing with no one signed in, or nothing queued', async () => {
    const { queue, sender: pending, send, after } = sender()
    await pending.signedIn('ada')
    queue.add('ada', remove('h1'))
    await pending.signedIn(null)
    expect(queue.count()).toBe(1)
    expect(send.deleteHighlight).not.toHaveBeenCalled()
    expect(after).not.toHaveBeenCalled()
  })

  it('drains when the connection comes back, if the last account here is the queue’s', async () => {
    const { queue, sender: pending, send } = sender()
    queue.add('ada', remove('h1'))
    await pending.online()
    storage.setItem(ACCOUNT_KEY, 'bea')
    await pending.online()
    expect(send.deleteHighlight).not.toHaveBeenCalled()
    storage.setItem(ACCOUNT_KEY, 'ada')
    await pending.online()
    expect(queue.count()).toBe(0)
  })

  it('keeps one retry waiting when two drains fail at once', async () => {
    const failing = vi.fn<PendingSenders['deleteHighlight']>(async () => ({ ok: false, problem: 'failed' }))
    const { queue, sender: pending } = sender(senders({ deleteHighlight: failing }))
    queue.add('ada', remove('h1'))
    storage.setItem(ACCOUNT_KEY, 'ada')
    await Promise.all([pending.signedIn('ada'), pending.online()])
    expect(timers.filter((t) => t.ms >= 0)).toHaveLength(1)
  })

  it('tries again on the outbox’s back-off after a failure, until it is stopped', async () => {
    const failing = vi.fn<PendingSenders['deleteHighlight']>(async () => ({ ok: false, problem: 'failed' }))
    const { queue, sender: pending, after } = sender(senders({ deleteHighlight: failing }))
    queue.add('ada', remove('h1'))
    await pending.signedIn('ada')
    expect(timers.map((t) => t.ms)).toEqual([RETRY_MS[0]])
    expect(after).not.toHaveBeenCalled()
    failing.mockResolvedValueOnce({ ok: true, value: true })
    timers[0]?.run()
    await vi.waitFor(() => expect(queue.count()).toBe(0))
    expect(timers).toHaveLength(1)

    queue.add('ada', remove('h2'))
    await pending.signedIn('ada')
    expect(timers.at(-1)?.ms).toBe(RETRY_MS[0])
    pending.stop()
    expect(timers.at(-1)?.ms).toBe(-1)
  })
})

const refusal = (kind: PendingChange['kind'], problem: Refusal['problem']): Refusal => {
  const change = (
    {
      'highlight-create': { kind, id: 'h', book: BOOK, at: 1 },
      'highlight-update': { kind, id: 'h', book: BOOK, change: {}, at: 1 },
      'highlight-delete': { kind, id: 'h', book: BOOK, at: 1 },
      'bookmark-create': { kind, key: 'k', book: BOOK, at: 1 },
      'bookmark-delete': { kind, id: 'b', book: BOOK, page: null, at: 1 },
    } as unknown as Record<PendingChange['kind'], PendingChange>
  )[kind]
  return { change, problem }
}

describe('refusalText', () => {
  const KINDS = [
    'highlight-create',
    'highlight-update',
    'highlight-delete',
    'bookmark-create',
    'bookmark-delete',
  ] as const
  const PROBLEMS = ['not_found', 'quota-book', 'quota-user', 'invalid'] as const

  it('has a sentence for every kind of change and reason, one or more of them', () => {
    const one = KINDS.flatMap((kind) => PROBLEMS.map((problem) => said([refusal(kind, problem)])))
    expect(one).toContain('1 bookmark change made offline couldn’t be saved: the page is no longer in the book.')
    expect(one).toContain('1 highlight change made offline couldn’t be saved: you’ve reached 10,000 highlights.')
    expect(one).toContain(
      '1 bookmark change made offline couldn’t be saved: you’ve reached 1,000 bookmarks in this book.',
    )
    expect(said([refusal('bookmark-delete', 'quota-user'), refusal('bookmark-delete', 'quota-user')])).toBe(
      '2 bookmark changes made offline couldn’t be saved: you’ve reached 10,000 bookmarks.',
    )
    expect(new Set(one).size).toBe(16)
    for (const sentence of one) expect(sentence).toMatch(/^1 (highlight|bookmark)( change)? made offline .*\.$/)
  })

  it('writes the limit as the page’s locale writes numbers', () => {
    expect(said([refusal('highlight-create', 'quota-user')], 'de')).toBe(
      '1 highlight made offline couldn’t be saved: you’ve reached 10.000 highlights.',
    )
  })

  it('is translated in the pseudo-locale', () => {
    const pseudo = testI18n('en-XA')
    const texts = KINDS.flatMap((kind) =>
      PROBLEMS.flatMap((problem) => [
        ...refusalText([refusal(kind, problem)], 'en-XA'),
        ...refusalText([refusal(kind, problem), refusal(kind, problem)], 'en-XA'),
      ]),
    )
    expect(untranslatedWords(texts.map((sentence) => pseudo._(sentence)))).toEqual([])
  })

  it('says how many highlights couldn’t be saved and why, in one line', () => {
    expect(said([refusal('highlight-create', 'stale')])).toBe(
      '1 highlight made offline couldn’t be saved: the page has changed since it was downloaded.',
    )
    expect(said([refusal('highlight-create', 'quota-book'), refusal('highlight-create', 'quota-book')])).toBe(
      '2 highlights made offline couldn’t be saved: you’ve reached 1,000 highlights in this book.',
    )
  })

  it('gives each reason its own sentence, bookmarks with the bookmark texts', () => {
    expect(
      said([
        refusal('highlight-create', 'quota-user'),
        refusal('bookmark-create', 'quota-book'),
        refusal('bookmark-create', 'invalid'),
        refusal('highlight-update', 'invalid'),
        refusal('highlight-create', 'not_found'),
      ]),
    ).toBe(
      [
        '1 highlight made offline couldn’t be saved: you’ve reached 10,000 highlights.',
        '1 bookmark made offline couldn’t be saved: you’ve reached 1,000 bookmarks in this book.',
        '1 bookmark made offline couldn’t be saved: the page is no longer in the book.',
        '1 highlight change made offline couldn’t be saved: the page has changed since it was downloaded.',
        '1 highlight made offline couldn’t be saved: the book is no longer available.',
      ].join(' '),
    )
  })

  it('says nothing when nothing was refused', () => {
    expect(refusalText([])).toEqual([])
  })
})

describe('afterDrain', () => {
  const answer = (over: Partial<DrainAnswer> = {}): DrainAnswer => ({
    sent: 1,
    refused: [],
    left: 0,
    retryInMs: null,
    books: [BOOK, 'emma'],
    ...over,
  })

  it('refreshes each answered book’s kept lists, then has open lists load again, then says what was refused', async () => {
    const order: string[] = []
    const finish = afterDrain({
      refresh: async (book, account) => void order.push(`refresh ${book} ${account}`),
      announce: () => void order.push('announce'),
      toast: (refused) => void order.push(`toast ${said(refused)}`),
    })
    await finish('ada', answer({ refused: [refusal('highlight-create', 'stale')] }))
    expect(order).toEqual([
      'refresh essays ada',
      'refresh emma ada',
      'announce',
      'toast 1 highlight made offline couldn’t be saved: the page has changed since it was downloaded.',
    ])
  })

  it('says nothing when all was sent, and carries on past a refresh that fails', async () => {
    const toast = vi.fn()
    const announce = vi.fn()
    const finish = afterDrain({ refresh: () => Promise.reject(new Error('offline')), announce, toast })
    await finish('ada', answer())
    expect(announce).toHaveBeenCalledTimes(1)
    expect(toast).not.toHaveBeenCalled()
  })
})

describe('browserPendingSender', () => {
  it('sends this browser’s queue with the reader’s clients, retries on the page’s timers, and says what was refused', async () => {
    vi.useFakeTimers()
    const browser = memoryStorage()
    browser.setItem(ACCOUNT_KEY, 'ada')
    vi.stubGlobal('localStorage', browser)
    const fetchSpy = vi.fn<typeof fetch>(async () => Response.json({ error: 'failed' }, { status: 500 }))
    vi.stubGlobal('fetch', fetchSpy)
    const toast = vi.fn()
    const pending = browserPendingSender(toast)
    try {
      createPendingChanges(() => browser).add('ada', {
        kind: 'highlight-update',
        id: 'h1',
        book: BOOK,
        change: { note: 'x' },
        at: 1,
      })
      await pending.online()
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      fetchSpy.mockResolvedValue(Response.json({ error: 'invalid' }, { status: 400 }))
      await vi.advanceTimersByTimeAsync(RETRY_MS[0])
      await vi.waitFor(() =>
        expect(toast).toHaveBeenCalledExactlyOnceWith([
          { change: expect.objectContaining({ kind: 'highlight-update', id: 'h1' }), problem: 'invalid' },
        ]),
      )
      expect(fetchSpy).toHaveBeenCalledTimes(2)
      fetchSpy.mockResolvedValue(Response.json({ error: 'failed' }, { status: 500 }))
      createPendingChanges(() => browser).add('ada', remove('h2'))
      await pending.signedIn('ada')
      pending.stop()
      await vi.advanceTimersByTimeAsync(RETRY_MS[0])
      expect(fetchSpy).toHaveBeenCalledTimes(3)
    } finally {
      pending.stop()
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })
})
