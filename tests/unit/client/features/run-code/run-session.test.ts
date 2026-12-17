import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { RunStatus } from '~/client/features/run-code/run-messages'
import {
  type CurrentRun,
  goesOn,
  isSessionLang,
  keepsFrame,
  makeSession,
  noteKey,
  pendingAbove,
  runPending,
  runRequest,
  SESSION_IDLE_LIMIT,
  takeRun,
} from '~/client/features/run-code/run-session'
import { EMPTY_OUTPUT } from '~/client/features/run-code/sandbox/output'
import type { RunFrame } from '~/client/features/run-code/use-run-session'
import type { RunLang } from '~/shared/run-code/langs'
import type { ChapterListing } from '~/shared/run-code/listings'

describe('the run session’s rules', () => {
  it('keeps state for Python and SQL, and never for JavaScript or TypeScript', () => {
    const langs: RunLang[] = ['javascript', 'typescript', 'python', 'sql']
    expect(langs.filter(isSessionLang)).toEqual(['python', 'sql'])
  })

  it('keeps the frame when a run ends by itself, and ends it when the run was cut off or failed', () => {
    const statuses: RunStatus[] = [
      'done',
      'error',
      'packages_failed',
      'packages_timeout',
      'timeout',
      'stopped',
      'capped',
      'engine_failed',
      'failed',
      'restarted',
    ]
    expect(statuses.filter(keepsFrame)).toEqual(['done', 'error', 'packages_failed'])
  })

  it('ends a frame after 30 minutes without a run', () => {
    expect(SESSION_IDLE_LIMIT).toBe(30 * 60 * 1000)
  })
})

describe('a session', () => {
  function fakeTimers() {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
  }
  /** A session whose frames only note whether they were taken off the page. */
  function sessionOfFakes() {
    const removed: RunFrame[] = []
    const createFrame = (): RunFrame => {
      const frame: RunFrame = {
        el: { remove: () => removed.push(frame) } as unknown as HTMLIFrameElement,
        ready: Promise.resolve(),
        markReady: () => {},
        send: () => {},
        left: false,
        leftListeners: new Set(),
      }
      return frame
    }
    return { ...makeSession('book-1', 'book', createFrame), removed }
  }

  it('holds one frame per language until it ends, and all until the book is left', () => {
    fakeTimers()
    const { session, endAll, removed } = sessionOfFakes()
    const python = session.frame('python')
    const sql = session.frame('sql')
    expect(session.frame('python')).toBe(python)
    expect([session.owns('python', python), session.owns('sql', python)]).toEqual([true, false])

    session.end('python')
    session.end('python')
    expect(removed).toEqual([python])
    const fresh = session.frame('python')
    expect(fresh).not.toBe(python)

    endAll()
    expect(removed).toEqual([python, sql, fresh])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('makes a new frame in place of one that loaded another page, where nothing has run', () => {
    fakeTimers()
    const { session, removed } = sessionOfFakes()
    const frame = session.frame('python')
    session.noteRun('python', 'a', 'x = 1')
    expect(session.hasRun('python', 'a', 'x = 1')).toBe(true)
    frame.left = true
    expect(session.hasRun('python', 'a', 'x = 1')).toBe(false)
    expect(session.frame('python')).not.toBe(frame)
    expect(removed).toEqual([frame])
    expect(session.hasRun('python', 'a', 'x = 1')).toBe(false)
  })

  it('remembers what ran in a frame until 30 minutes pass without one being asked for', () => {
    fakeTimers()
    const { session, removed } = sessionOfFakes()
    session.noteRun('sql', 'a', 'select 1')
    expect(session.hasRun('sql', 'a', 'select 1')).toBe(false)
    const frame = session.frame('sql')
    session.noteRun('sql', 'a', 'select 1')
    vi.advanceTimersByTime(SESSION_IDLE_LIMIT - 1)
    session.frame('sql')
    vi.advanceTimersByTime(SESSION_IDLE_LIMIT - 1)
    expect(session.hasRun('sql', 'a', 'select 1')).toBe(true)
    expect(session.hasRun('sql', 'a', 'select 2')).toBe(false)
    vi.advanceTimersByTime(1)
    expect(removed).toEqual([frame])
    expect(session.hasRun('sql', 'a', 'select 1')).toBe(false)
  })
})

describe('runRequest', () => {
  it('names the engine each language needs, and Python’s packages', () => {
    const origin = 'https://folio.test'
    const request = (lang: RunLang) => runRequest('r', lang, 'code', origin)
    expect(request('javascript')).toEqual({
      kind: 'run',
      id: 'r',
      lang: 'javascript',
      code: 'code',
      engineBase: '',
      imports: {},
    })
    expect(request('typescript')).toEqual(request('javascript'))
    expect(request('python')).toMatchObject({
      lang: 'python',
      engineBase: expect.stringMatching(/^https:\/\/folio\.test\/run-code\/pyodide-[\d.]+\/$/),
      imports: { numpy: 'numpy', PIL: 'Pillow' },
    })
    expect(request('sql')).toMatchObject({
      lang: 'sql',
      engineBase: expect.stringMatching(/^https:\/\/folio\.test\/run-code\/sqlite-/),
      imports: {},
    })
  })
})

describe('takeRun', () => {
  it('takes the run going once, stops its clock, and says how it ended to who waits for it', () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const late = vi.fn()
    const settle = vi.fn()
    const run: CurrentRun = {
      id: 'r',
      code: 'x',
      key: 'a',
      shows: null,
      output: EMPTY_OUTPUT,
      timer: setTimeout(() => late(), 5),
      settle,
    }
    const currentRun = { current: run as CurrentRun | null }
    expect(takeRun(currentRun, 'error', { message: 'no' })).toBe(run)
    expect(currentRun.current).toBeNull()
    expect(takeRun(currentRun, 'stopped')).toBeNull()
    vi.runAllTimers()
    expect(late).not.toHaveBeenCalled()
    expect(settle).toHaveBeenCalledExactlyOnceWith({ status: 'error', error: { message: 'no' } })
  })
})

describe('the rules of “Run all above, then this”', () => {
  const listing = (number: number, code: string): ChapterListing => ({
    key: `/read/b/c#${number}`,
    page: 1,
    number,
    lang: 'python',
    code,
  })

  it('runs the examples that haven’t run as they are now, in order, with the reader’s own edits', () => {
    const listings = [listing(1, 'a = 1'), listing(2, 'b = 2'), listing(3, 'c = 3'), listing(4, 'd = 4')]
    const edits = new Map([
      ['/read/b/c#2', 'b = 20'],
      ['/read/b/c#3', 'c = 30'],
    ])
    /** The first ran as the book has it, the second before it was edited, and the third as edited. */
    const ran = new Map([
      ['/read/b/c#1', 'a = 1'],
      ['/read/b/c#2', 'b = 2'],
      ['/read/b/c#3', 'c = 30'],
    ])
    expect(pendingAbove(listings, edits, (key, code) => ran.get(key) === code)).toEqual([
      { listing: listings[1], code: 'b = 20' },
      { listing: listings[3], code: 'd = 4' },
    ])
    expect(pendingAbove([], edits, () => false)).toEqual([])
  })

  it('goes on after an example that ended, with an error or not, and after nothing else', () => {
    const statuses: RunStatus[] = [
      'done',
      'error',
      'timeout',
      'stopped',
      'capped',
      'engine_failed',
      'packages_failed',
      'packages_timeout',
      'left',
      'failed',
      'restarted',
    ]
    expect(statuses.filter(goesOn)).toEqual(['done', 'error'])
  })

  describe('running those', () => {
    const pending = [1, 2, 3].map((number) => ({ listing: listing(number, 'book'), code: `code ${number}` }))
    /** Runs them, each ending as `endings` says for its number, or well. */
    async function running(endings: Record<number, { status: RunStatus; error?: string }>, ended = () => false) {
      const run = vi.fn(async (code: string) => {
        const { status, error } = endings[Number(code.slice(-1))] ?? { status: 'done' }
        return { status, error: error === undefined ? null : { message: error } }
      })
      const progress: string[] = []
      const outcome = await runPending(pending, {
        run,
        onProgress: (index, count) => progress.push(`${index} of ${count}`),
        ended,
      })
      return { outcome, progress, ran: run.mock.calls }
    }

    it('takes them one by one, and gives each error’s place and first line', async () => {
      const { outcome, progress, ran } = await running({
        2: { status: 'error', error: 'NameError: no df \nmore' },
        3: { status: 'error', error: '' },
      })
      expect(ran).toEqual([
        ['code 1', '/read/b/c#1'],
        ['code 2', '/read/b/c#2'],
        ['code 3', '/read/b/c#3'],
      ])
      expect(progress).toEqual(['1 of 3', '2 of 3', '3 of 3'])
      expect(outcome).toEqual({
        status: 'done',
        note: {
          t: 'ran',
          count: 3,
          errors: [
            { page: 1, number: 2, message: 'NameError: no df' },
            { page: 1, number: 3, message: '' },
          ],
        },
      })
    })

    it('stops at one that is cut off, and names it', async () => {
      const { outcome, ran } = await running({ 2: { status: 'timeout' } })
      expect(ran).toHaveLength(2)
      expect(outcome).toEqual({ status: 'timeout', note: { t: 'unfinished', example: { page: 1, number: 2 } } })
    })

    it('gives nothing once the reader has moved on', async () => {
      let asked = 0
      const { outcome, ran } = await running({}, () => ++asked === 2)
      expect(ran).toHaveLength(2)
      expect(outcome).toBeNull()
    })
  })

  it('tells one file’s examples from another’s in a repository, and uses a book’s keys as they are', () => {
    expect(noteKey('docs/intro.md', 'fence-1')).toBe('docs/intro.md#fence-1')
    expect(noteKey(undefined, '/read/b/c#1')).toBe('/read/b/c#1')
  })
})
