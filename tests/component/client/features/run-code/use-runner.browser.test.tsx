import { flushSync } from 'react-dom'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { aboveHint, HINTS, nameHint } from '~/client/features/run-code/run-messages'
import { type RunSession, SESSION_IDLE_LIMIT } from '~/client/features/run-code/run-session'
import { ENGINE_LOAD_LIMIT, RUN_TIME_LIMIT } from '~/client/features/run-code/sandbox/protocol'
import { useRunSession } from '~/client/features/run-code/use-run-session'
import { type RunnerOptions, useRunner } from '~/client/features/run-code/use-runner'
import type { RunLang } from '~/shared/run-code/langs'
import type { ChapterListing } from '~/shared/run-code/listings'
import { mountHook } from '../../../../support/client/mount'

/**
 * While `inert.on` is set, the frames the hook makes run nothing, so a test can speak for the frame: it sends the
 * messages a slow package download or a failed one would, from the frame's own window.
 */
const inert = vi.hoisted(() => ({ on: false }))
vi.mock('~/client/features/run-code/sandbox/frame-source', async (original) => {
  const real = await original<typeof import('~/client/features/run-code/sandbox/frame-source')>()
  return { ...real, frameHtml: (origin: string) => (inert.on ? '<!doctype html>' : real.frameHtml(origin)) }
})

/** Sends a message as the frame, and renders what it changes at once, so no wait moves a faked clock. */
function speakForFrame(frame: HTMLIFrameElement) {
  return (data: unknown) =>
    flushSync(() => window.dispatchEvent(new MessageEvent('message', { data, source: frame.contentWindow })))
}

/** A runner with a session of its own, as the reader gives each book. */
const mountRunner = (lang: RunLang) =>
  mountHook((current: RunLang) => useRunner(current, useRunSession('book', 'book')), lang)

/** A runner using a session mounted apart from it, so the runner can unmount as the dialog closes. */
const mountRunnerIn = (session: RunSession, lang: RunLang = 'python') =>
  mountHook(({ current }: { current: RunSession }) => useRunner(lang, current), { current: session })

const mountSession = () => mountHook(() => useRunSession('book', 'book'), undefined)

/** Makes the frames inert, so a test speaks for them, and gives runs the ids it lists, in order. */
function inertFrames(...ids: string[]) {
  inert.on = true
  onTestFinished(() => {
    inert.on = false
  })
  const spy = vi.spyOn(crypto, 'randomUUID')
  for (const id of ids) spy.mockReturnValueOnce(id as ReturnType<typeof crypto.randomUUID>)
}

/** Answers for a frame until the run with `id` finishes by itself. */
async function finishRun(frame: HTMLIFrameElement, id: string, ready = true) {
  const say = speakForFrame(frame)
  if (ready) say({ kind: 'ready' })
  await Promise.resolve()
  say({ kind: 'started', id })
  say({ kind: 'done', id, ms: 1 })
}

/** Starts a Python run in an inert frame and answers for it until the run is sent, with a known id. */
async function inertPythonRun() {
  const id = '00000000-0000-4000-8000-000000000002'
  inertFrames(id)
  const hook = mountRunner('python')
  void hook.current.run('import numpy', 'example')
  const frame = onlyFrame()
  const say = speakForFrame(frame)
  say({ kind: 'ready' })
  await Promise.resolve()
  say({ kind: 'loading', id, engine: 'python' })
  expect(hook.current.status).toBe('loading')
  return { hook, frame, say, id }
}

/**
 * The code runs for real, in the sandboxed frame and worker the hook makes. The frame is hidden and has no role, so it
 * is found as an element, and its title, the name it would have, is checked where it's first found.
 */
const frames = () => [...document.querySelectorAll('iframe')]

function onlyFrame(): HTMLIFrameElement {
  const [frame, ...others] = frames()
  if (!frame || others.length) throw new Error(`Expected one frame, found ${frames().length}`)
  return frame
}

/** Resolves when the hook's frame posts a message of this kind, which reaches the hook's own listener first. */
function frameSays(kind: string): Promise<void> {
  const said = Promise.withResolvers<void>()
  const listen = (event: MessageEvent) => {
    const frame = frames()[0]
    const data: unknown = event.data
    if (frame && event.source === frame.contentWindow && typeof data === 'object' && data && 'kind' in data)
      if (data.kind === kind) said.resolve()
  }
  window.addEventListener('message', listen)
  onTestFinished(() => window.removeEventListener('message', listen))
  return said.promise
}

/** Fakes only the page's timers, so the frame's own clock and Vitest's waiting run as usual. */
function fakeTimers() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
}

const NEVER_ENDS = 'for (;;) {}'

/** Long enough for a frame, its worker and, for TypeScript, the transpiler to start on a busy machine. */
const RUN_WAIT = { timeout: 10_000 }

describe('useRunner', () => {
  it('starts idle, with no frame on the page', () => {
    const hook = mountRunner('javascript')
    expect(hook.current).toMatchObject({ status: 'idle', busy: false, error: null, hints: [], above: null, ms: 0 })
    expect(hook.current.output.shown).toEqual([])
    expect(frames()).toEqual([])
  })

  it('runs JavaScript in a hidden sandboxed frame, shows what it logged, then removes the frame', async () => {
    const hook = mountRunner('javascript')

    void hook.current.run('console.log("hello", 1 + 1)', 'example')

    const frame = onlyFrame()
    expect(frame.title).toBe('Code runner')
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts')
    expect(frame.hidden).toBe(true)
    expect(frame.referrerPolicy).toBe('no-referrer')

    await vi.waitFor(() => expect(hook.current.status).toBe('done'), RUN_WAIT)
    expect(hook.current.busy).toBe(false)
    expect(hook.current.output.shown).toEqual([{ t: 'line', level: 'log', text: 'hello 2', indent: 0 }])
    expect(hook.current.error).toBeNull()
    expect(hook.current.ms).toBeGreaterThanOrEqual(0)
    expect(frame.isConnected).toBe(false)
  })

  it('reports an uncaught error with its line and a hint for the language', async () => {
    const hook = mountRunner('javascript')

    void hook.current.run('console.log("before")\nrequire("fs")', 'example')

    await vi.waitFor(() => expect(hook.current.status).toBe('error'), RUN_WAIT)
    expect(hook.current.error).toEqual({ message: 'ReferenceError: require is not defined', line: 2 })
    expect(hook.current.hints).toEqual([HINTS.node])
    expect(hook.current.output.shown.map((entry) => entry.t === 'line' && entry.text)).toEqual([
      'before',
      'ReferenceError: require is not defined',
    ])
    expect(frames()).toEqual([])
  })

  it('runs TypeScript as JavaScript once its types are removed', async () => {
    const hook = mountRunner('typescript')

    void hook.current.run('const total: number = 2 + 3\nconsole.log(total)', 'example')

    await vi.waitFor(() => expect(hook.current.status).toBe('done'), RUN_WAIT)
    expect(hook.current.output.shown).toEqual([{ t: 'line', level: 'log', text: '5', indent: 0 }])
  })

  it('reports TypeScript that will not parse without making a frame', async () => {
    const hook = mountRunner('typescript')
    const append = vi.spyOn(document.body, 'append')

    void hook.current.run('const total: = 2', 'example')

    await vi.waitFor(() => expect(hook.current.status).toBe('error'), RUN_WAIT)
    expect(hook.current.error?.message).toMatch(/^SyntaxError/)
    expect(hook.current.output.shown).toMatchObject([{ t: 'line', level: 'error' }])
    expect(append).not.toHaveBeenCalled()
  })

  it('stops a run when asked, and removes its frame', async () => {
    const hook = mountRunner('javascript')
    const started = frameSays('started')
    void hook.current.run(NEVER_ENDS, 'example')
    const frame = onlyFrame()
    await started
    await vi.waitFor(() => expect(hook.current).toMatchObject({ status: 'running', busy: true }))

    hook.current.stop()

    expect(frame.isConnected).toBe(false)
    await vi.waitFor(() => expect(hook.current.status).toBe('stopped'), RUN_WAIT)
    expect(hook.current.busy).toBe(false)
  })

  it('stops a run that is still going when another starts, and shows only the new one', async () => {
    const hook = mountRunner('javascript')
    void hook.current.run(`console.log("first")\n${NEVER_ENDS}`, 'example')
    const first = onlyFrame()

    void hook.current.run('console.log("second")', 'example')

    expect(first.isConnected).toBe(false)
    await vi.waitFor(() => expect(hook.current.status).toBe('done'), RUN_WAIT)
    expect(hook.current.output.shown).toEqual([{ t: 'line', level: 'log', text: 'second', indent: 0 }])
  })

  it('ignores a message that looks like its run’s but comes from another window', async () => {
    const id = '00000000-0000-4000-8000-000000000001'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(id)
    const hook = mountRunner('javascript')
    void hook.current.run(NEVER_ENDS, 'example')
    const frame = onlyFrame()
    await vi.waitFor(() => expect(hook.current.status).toBe('running'), RUN_WAIT)

    const marker = Promise.withResolvers<void>()
    const listen = (event: MessageEvent) => {
      if (event.data === 'after the forged message') marker.resolve()
    }
    window.addEventListener('message', listen)
    onTestFinished(() => window.removeEventListener('message', listen))
    window.postMessage({ kind: 'done', id, ms: 1 }, '*')
    window.postMessage('after the forged message', '*')
    await marker.promise

    expect(frame.isConnected).toBe(true)
    expect(hook.current.status).toBe('running')
    hook.current.stop()
  })

  it('stops a run whose output reaches its limit', async () => {
    const hook = mountRunner('javascript')

    void hook.current.run('for (let i = 0; i < 5000; i++) console.log(i)', 'example')

    await vi.waitFor(() => expect(hook.current.status).toBe('capped'), RUN_WAIT)
    expect(hook.current.output.capped).toBe(true)
    expect(frames()).toEqual([])
  })

  it('stops a run that is still going when its time is up', async () => {
    fakeTimers()
    const hook = mountRunner('javascript')
    const started = frameSays('started')
    void hook.current.run(NEVER_ENDS, 'example')
    const frame = onlyFrame()
    await started

    vi.advanceTimersByTime(RUN_TIME_LIMIT.javascript - 1)
    expect(frame.isConnected).toBe(true)
    vi.advanceTimersByTime(1)

    expect(frame.isConnected).toBe(false)
    await vi.waitFor(() => expect(hook.current.status).toBe('timeout'), RUN_WAIT)
  })

  it('says the engine could not be readied when it fails to load', async () => {
    const hook = mountRunner('python')

    void hook.current.run('print(1)', 'example')

    await vi.waitFor(() => expect(hook.current.status).toBe('engine_failed'), RUN_WAIT)
    expect(hook.current.busy).toBe(false)
    expect(frames()).toEqual([])
  })

  it('removes its frame, clears its timer and stops listening when it unmounts mid-run', async () => {
    fakeTimers()
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const hook = mountRunner('javascript')
    const started = frameSays('started')
    void hook.current.run(NEVER_ENDS, 'example')
    const frame = onlyFrame()
    await started
    expect(vi.getTimerCount()).toBe(1)

    hook.unmount()

    expect(frame.isConnected).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    expect(removeListener).toHaveBeenCalledWith('message', expect.any(Function))
  })

  it('gives a package download its own time, and names the packages that didn’t load in time', async () => {
    fakeTimers()
    const { hook, frame, say, id } = await inertPythonRun()

    vi.advanceTimersByTime(ENGINE_LOAD_LIMIT - 1)
    say({ kind: 'loading', id, engine: 'python', packages: ['numpy'] })
    expect(hook.current).toMatchObject({ status: 'loading', packages: ['numpy'] })

    vi.advanceTimersByTime(ENGINE_LOAD_LIMIT - 1)
    expect(frame.isConnected).toBe(true)
    vi.advanceTimersByTime(1)

    expect(frame.isConnected).toBe(false)
    await vi.waitFor(() => expect(hook.current.status).toBe('packages_timeout'))
    expect(hook.current.packages).toEqual(['numpy'])
  })

  it('says which packages failed to load, and keeps Python’s frame', async () => {
    const { hook, frame, say, id } = await inertPythonRun()

    say({ kind: 'loading', id, engine: 'python', packages: ['numpy', 'pandas'] })
    say({ kind: 'failed', id, reason: 'packages' })

    await vi.waitFor(() => expect(hook.current.status).toBe('packages_failed'))
    expect(hook.current).toMatchObject({ busy: false, packages: ['numpy', 'pandas'] })
    expect(frame.isConnected).toBe(true)
  })

  it('runs a book’s Python examples in one frame, kept when the dialog closes and opens on another', async () => {
    inertFrames('run-1', 'run-2')
    const session = mountSession()
    const first = mountRunnerIn(session.current)
    void first.current.run('df = 1', 'example')
    const frame = onlyFrame()
    await finishRun(frame, 'run-1')
    await vi.waitFor(() => expect(first.current.status).toBe('done'))
    expect(frame.isConnected).toBe(true)

    first.unmount()
    expect(frame.isConnected).toBe(true)

    const second = mountRunnerIn(session.current)
    void second.current.run('print(df)', 'example')
    expect(onlyFrame()).toBe(frame)
    await finishRun(frame, 'run-2', false)
    await vi.waitFor(() => expect(second.current.status).toBe('done'))
    expect(onlyFrame()).toBe(frame)
  })

  it('ends the session’s frame when a run is stopped, or the dialog closes mid-run', async () => {
    inertFrames('run-1', 'run-2')
    const session = mountSession()
    const runner = mountRunnerIn(session.current, 'sql')
    void runner.current.run('select 1', 'example')
    const first = onlyFrame()

    runner.current.stop()
    expect(first.isConnected).toBe(false)
    await vi.waitFor(() => expect(runner.current.status).toBe('stopped'))

    void runner.current.run('select 2', 'example')
    const second = onlyFrame()
    expect(second).not.toBe(first)
    runner.unmount()
    expect(second.isConnected).toBe(false)
  })

  it('ends the session’s frame when a Python run times out', async () => {
    fakeTimers()
    inertFrames('run-1')
    const hook = mountRunner('python')
    void hook.current.run('while True: pass', 'example')
    const frame = onlyFrame()
    const say = speakForFrame(frame)
    say({ kind: 'ready' })
    await Promise.resolve()
    say({ kind: 'started', id: 'run-1' })

    vi.advanceTimersByTime(RUN_TIME_LIMIT.python)

    expect(frame.isConnected).toBe(false)
    await vi.waitFor(() => expect(hook.current.status).toBe('timeout'))
  })

  it('restarts: removes the session’s frame for its language, stopping any run, and says so', async () => {
    inertFrames('run-1', 'run-2')
    const session = mountSession()
    const python = mountRunnerIn(session.current)
    const sql = session.current.frame('sql')
    void python.current.run('x = 1', 'example')
    const frame = frames().find((el) => el !== sql.el)
    if (!frame) throw new Error('No Python frame')
    await finishRun(frame, 'run-1')
    await vi.waitFor(() => expect(python.current.status).toBe('done'))

    flushSync(() => python.current.restart())

    expect(frame.isConnected).toBe(false)
    expect(sql.el.isConnected).toBe(true)
    expect(python.current).toMatchObject({ status: 'restarted', busy: false })
    expect(python.current.output.shown).toEqual([])

    void python.current.run('while True: pass', 'example')
    const running = frames().find((el) => el !== sql.el)
    flushSync(() => python.current.restart())
    expect(running?.isConnected).toBe(false)
    expect(python.current.status).toBe('restarted')
  })

  it('stops a run, and ends its frame, when the session changes under it', async () => {
    inertFrames('run-1')
    const first = mountSession()
    const second = mountSession()
    const runner = mountRunnerIn(first.current)
    void runner.current.run('while True: pass', 'example')
    const frame = onlyFrame()
    await vi.waitFor(() => expect(runner.current.busy).toBe(true))

    runner.rerender({ current: second.current })

    expect(frame.isConnected).toBe(false)
    await vi.waitFor(() => expect(runner.current).toMatchObject({ status: 'stopped', busy: false }))
  })

  describe('when its frame navigates away', () => {
    /** A page that echoes whatever is posted to it back to the reader's page, as one a book sent the frame to might. */
    const ELSEWHERE = '<script>addEventListener("message", (e) => parent.postMessage({ leaked: e.data }, "*"))</script>'

    /** Resolves at the frame's next load. */
    const nextLoad = (frame: HTMLIFrameElement) =>
      new Promise<void>((resolve) => frame.addEventListener('load', () => resolve(), { once: true }))

    /** Everything a page in the frame's place echoed back. */
    function leaks(): unknown[] {
      const leaked: unknown[] = []
      const listen = (event: MessageEvent) => {
        if (typeof event.data === 'object' && event.data !== null && 'leaked' in event.data) leaked.push(event.data)
      }
      window.addEventListener('message', listen)
      onTestFinished(() => window.removeEventListener('message', listen))
      return leaked
    }

    it('posts the next run to no page but Folio’s, and starts it in a new frame', async () => {
      inertFrames('run-1', 'run-2')
      const leaked = leaks()
      const session = mountSession()
      const runner = mountRunnerIn(session.current)
      void runner.current.run('secret = 1', 'example')
      const frame = onlyFrame()
      await nextLoad(frame)
      await finishRun(frame, 'run-1')
      await vi.waitFor(() => expect(runner.current.status).toBe('done'))

      const away = nextLoad(frame)
      frame.srcdoc = ELSEWHERE
      await away

      void runner.current.run('print(secret)', 'example')
      const fresh = onlyFrame()
      expect(fresh).not.toBe(frame)
      expect(frame.isConnected).toBe(false)
      await finishRun(fresh, 'run-2')
      await vi.waitFor(() => expect(runner.current.status).toBe('done'))
      expect(leaked).toEqual([])
    })

    it('stops the runs of every example sharing the frame', async () => {
      inertFrames('run-a', 'run-b')
      const session = mountSession()
      const first = mountRunnerIn(session.current)
      const second = mountRunnerIn(session.current)
      void first.current.run('while True: pass', 'example')
      const frame = onlyFrame()
      await nextLoad(frame)
      speakForFrame(frame)({ kind: 'ready' })
      await vi.waitFor(() => expect(first.current.busy).toBe(true))
      void second.current.run('x = 1', 'example')
      expect(onlyFrame()).toBe(frame)

      const away = nextLoad(frame)
      frame.srcdoc = ELSEWHERE
      await away

      await vi.waitFor(() => expect(first.current.status).toBe('left'))
      await vi.waitFor(() => expect(second.current.status).toBe('left'))
      expect(frame.isConnected).toBe(false)
    })

    it('stops the run going, and says the session’s state is gone', async () => {
      inertFrames('run-1')
      const leaked = leaks()
      const hook = mountRunner('python')
      void hook.current.run('while True: pass', 'example')
      const frame = onlyFrame()
      await nextLoad(frame)
      const say = speakForFrame(frame)
      say({ kind: 'ready' })
      await Promise.resolve()
      say({ kind: 'started', id: 'run-1' })

      const away = nextLoad(frame)
      frame.srcdoc = ELSEWHERE
      await away

      await vi.waitFor(() => expect(hook.current).toMatchObject({ status: 'left', busy: false }))
      expect(frame.isConnected).toBe(false)
      expect(leaked).toEqual([])
    })
  })
})

/** How a stand-in frame answers an example: it ends, with an error or not, or never does. */
type Answer = 'done' | 'hang' | { error: string }

/**
 * A book's session whose frames answer at once, each example as `answers` says for its code, and any other by ending.
 * `sent` is the code that ran, in order, and `ids` those runs' ids.
 */
function answeringSession(answers: Record<string, Answer> = {}) {
  inertFrames()
  const session = mountSession().current
  const sent: string[] = []
  const ids: string[] = []
  const makeFrame = session.frame
  const answered = new WeakSet<object>()
  session.frame = (lang) => {
    const frame = makeFrame(lang)
    if (answered.has(frame)) return frame
    answered.add(frame)
    frame.markReady()
    frame.send = ({ id, code }) => {
      sent.push(code)
      ids.push(id)
      const say = speakForFrame(frame.el)
      const answer = answers[code] ?? 'done'
      say({ kind: 'started', id })
      say({ kind: 'output', id, entries: [{ t: 'line', level: 'log', text: `ran ${code}`, indent: 0 }] })
      if (answer === 'done') say({ kind: 'done', id, ms: 1 })
      else if (answer !== 'hang') say({ kind: 'done', id, ms: 1, error: { message: answer.error } })
    }
    return frame
  }
  return { session, sent, ids }
}

const listing = (number: number, code: string, page = 1): ChapterListing => ({
  key: `/read/b/c#${number}`,
  page,
  number,
  lang: 'python',
  code,
})

const mountAbove = (session: RunSession, options: RunnerOptions = { offersAbove: true }) =>
  mountHook(({ current, lang }: { current: RunSession; lang: RunLang }) => useRunner(lang, current, options), {
    current: session,
    lang: 'python',
  })

const ABOVE = [listing(1, 'a = 1'), listing(2, 'b = 2'), listing(3, 'c = 3', 2)]
const above = (listings: readonly ChapterListing[] = ABOVE, edits: ReadonlyMap<string, string> = new Map()) => ({
  load: async () => listings,
  edits,
  code: 'this',
  key: '/read/b/c#9',
})
const shownText = (runner: { current: ReturnType<typeof useRunner> }) =>
  runner.current.output.shown.map((entry) => entry.t === 'line' && entry.text)

describe('useRunner’s run', () => {
  it('resolves with how it ended: by itself, stopped, restarted, or as the dialog closed', async () => {
    const { session } = answeringSession({ bad: { error: 'NameError: x' }, loop: 'hang' })
    const runner = mountAbove(session)
    expect(await runner.current.run('fine', 'a')).toBe('done')
    expect(await runner.current.run('bad', 'a')).toBe('error')

    const stopped = runner.current.run('loop', 'a')
    await vi.waitFor(() => expect(runner.current.busy).toBe(true))
    runner.current.stop()
    expect(await stopped).toBe('stopped')

    const restarted = runner.current.run('loop', 'a')
    runner.current.restart()
    expect(await restarted).toBe('restarted')

    const replaced = runner.current.run('loop', 'a')
    const closed = runner.current.run('loop', 'a')
    expect(await replaced).toBe('stopped')
    runner.unmount()
    expect(await closed).toBe('stopped')
  })

  it('offers the examples above with the hint for a missing name, only when the dialog has them', async () => {
    const { session } = answeringSession({ this: { error: "NameError: name 'df' is not defined" } })
    const offered = mountAbove(session)
    await offered.current.run('this', 'a')
    await vi.waitFor(() => expect(offered.current.hints).toEqual([nameHint('book'), aboveHint('book')]))

    const alone = mountAbove(session, {})
    await alone.current.run('this', 'a')
    await vi.waitFor(() => expect(alone.current.hints).toEqual([nameHint('book')]))

    await offered.current.runAbove(above([]))
    await vi.waitFor(() => expect(offered.current.hints).toEqual([nameHint('book')]))
  })
})

describe('useRunner’s runAbove', () => {
  it('runs the examples above in order, showing only its progress, then this one with its output', async () => {
    const { session, sent, ids } = answeringSession({ 'b = 2': 'hang' })
    const runner = mountAbove(session)
    const loaded = Promise.withResolvers<readonly ChapterListing[]>()
    const ended = runner.current.runAbove({ ...above(), load: () => loaded.promise })
    await vi.waitFor(() =>
      expect(runner.current).toMatchObject({ busy: true, status: 'running', above: { t: 'fetching' } }),
    )

    loaded.resolve(ABOVE)
    await vi.waitFor(() =>
      expect(runner.current).toMatchObject({ busy: true, above: { t: 'running', index: 2, count: 3 } }),
    )
    expect(runner.current.output.shown).toEqual([])
    /** The example it waits on ends. */
    speakForFrame(onlyFrame())({ kind: 'done', id: ids.at(-1), ms: 1 })

    await ended
    expect(sent).toEqual(['a = 1', 'b = 2', 'c = 3', 'this'])
    await vi.waitFor(() =>
      expect(runner.current).toMatchObject({ busy: false, status: 'done', above: { t: 'ran', count: 3, errors: [] } }),
    )
    expect(shownText(runner)).toEqual(['ran this'])
  })

  it('skips those that ran as they are now, and runs them again after an edit, Restart or 30 idle minutes', async () => {
    const { session, sent } = answeringSession()
    const runner = mountAbove(session)
    await runner.current.run('a = 1', '/read/b/c#1')
    await runner.current.run('b = 2', '/read/b/c#2')
    sent.length = 0

    await runner.current.runAbove(above(ABOVE, new Map([['/read/b/c#2', 'b = 20']])))
    expect(sent).toEqual(['b = 20', 'c = 3', 'this'])
    sent.length = 0

    await runner.current.runAbove(above(ABOVE, new Map([['/read/b/c#2', 'b = 20']])))
    expect(sent).toEqual(['this'])
    await vi.waitFor(() => expect(runner.current.above).toEqual({ t: 'already_ran' }))
    sent.length = 0

    flushSync(() => runner.current.restart())
    expect(runner.current.above).toBeNull()
    await runner.current.runAbove(above())
    expect(sent).toEqual(['a = 1', 'b = 2', 'c = 3', 'this'])
    sent.length = 0

    fakeTimers()
    session.frame('python')
    vi.advanceTimersByTime(SESSION_IDLE_LIMIT)
    await runner.current.runAbove(above())
    expect(sent).toEqual(['a = 1', 'b = 2', 'c = 3', 'this'])
  })

  it('says so when there is nothing above in the language', async () => {
    const { session, sent } = answeringSession()
    const runner = mountAbove(session)
    await runner.current.runAbove(above([]))
    expect(sent).toEqual(['this'])
    await vi.waitFor(() => expect(runner.current).toMatchObject({ status: 'done', above: { t: 'none' } }))
  })

  it('goes on after an example that ends with an error, lists it, and runs it again next time', async () => {
    const answers: Record<string, Answer> = { 'b = 2': { error: "NameError: name 'df' is not defined\nmore" } }
    const { session, sent } = answeringSession(answers)
    const runner = mountAbove(session)
    await runner.current.runAbove(above())
    expect(sent).toEqual(['a = 1', 'b = 2', 'c = 3', 'this'])
    await vi.waitFor(() =>
      expect(runner.current.above).toEqual({
        t: 'ran',
        count: 3,
        errors: [{ page: 1, number: 2, message: "NameError: name 'df' is not defined" }],
      }),
    )
    sent.length = 0

    answers['b = 2'] = 'done'
    await runner.current.runAbove(above())
    expect(sent).toEqual(['b = 2', 'this'])
    await vi.waitFor(() => expect(runner.current.above).toEqual({ t: 'ran', count: 1, errors: [] }))
  })

  it('stops altogether when an example above runs out of time', async () => {
    fakeTimers()
    const { session, sent } = answeringSession({ 'b = 2': 'hang' })
    const runner = mountAbove(session)
    const ended = runner.current.runAbove(above())
    for (let i = 0; i < 20 && sent.length < 2; i++) await Promise.resolve()
    expect(sent).toEqual(['a = 1', 'b = 2'])

    flushSync(() => vi.advanceTimersByTime(RUN_TIME_LIMIT.python))
    await ended

    expect(sent).toEqual(['a = 1', 'b = 2'])
    await vi.waitFor(() =>
      expect(runner.current).toMatchObject({
        status: 'timeout',
        busy: false,
        above: { t: 'unfinished', example: { page: 1, number: 2 } },
      }),
    )
    expect(frames()).toEqual([])
  })

  it('stops altogether on Stop, while an example runs or while they are fetched', async () => {
    const { session, sent } = answeringSession({ 'a = 1': 'hang' })
    const runner = mountAbove(session)
    const ended = runner.current.runAbove(above())
    await vi.waitFor(() => expect(sent).toEqual(['a = 1']))
    runner.current.stop()
    await ended
    expect(sent).toEqual(['a = 1'])
    await vi.waitFor(() =>
      expect(runner.current).toMatchObject({
        status: 'stopped',
        busy: false,
        above: { t: 'unfinished', example: { page: 1, number: 1 } },
      }),
    )

    const loaded = Promise.withResolvers<readonly ChapterListing[]>()
    const fetching = runner.current.runAbove({ ...above(), load: () => loaded.promise })
    await vi.waitFor(() => expect(runner.current.above).toEqual({ t: 'fetching' }))
    runner.current.stop()
    await vi.waitFor(() => expect(runner.current).toMatchObject({ status: 'stopped', busy: false, above: null }))
    loaded.resolve(ABOVE)
    await fetching
    expect(sent).toEqual(['a = 1'])
    expect(runner.current).toMatchObject({ status: 'stopped', above: null })
  })

  it('ends when Restart is pressed midway, and says only that Python restarted', async () => {
    const { session, sent } = answeringSession({ 'a = 1': 'hang' })
    const runner = mountAbove(session)
    const ended = runner.current.runAbove(above())
    await vi.waitFor(() => expect(sent).toEqual(['a = 1']))
    runner.current.restart()
    await ended
    expect(sent).toEqual(['a = 1'])
    await vi.waitFor(() => expect(runner.current).toMatchObject({ status: 'restarted', busy: false, above: null }))
  })

  it('ends when the dialog closes midway, and takes the frame with it', async () => {
    const { session, sent } = answeringSession({ 'b = 2': 'hang' })
    const runner = mountAbove(session)
    const ended = runner.current.runAbove(above())
    await vi.waitFor(() => expect(sent).toEqual(['a = 1', 'b = 2']))
    runner.unmount()
    await ended
    expect(sent).toEqual(['a = 1', 'b = 2'])
    expect(frames()).toEqual([])
    expect(session.hasRun('python', '/read/b/c#1', 'a = 1')).toBe(false)
  })

  it('stops, and says so, when the book changes under it', async () => {
    const { session, sent } = answeringSession({ 'a = 1': 'hang' })
    const other = mountSession().current
    const runner = mountAbove(session)
    const ended = runner.current.runAbove(above())
    await vi.waitFor(() => expect(sent).toEqual(['a = 1']))
    runner.rerender({ current: other, lang: 'python' })
    await ended
    expect(sent).toEqual(['a = 1'])
    await vi.waitFor(() => expect(runner.current).toMatchObject({ status: 'stopped', busy: false, above: null }))
  })

  it('runs nothing when the examples above can’t be fetched, and says so', async () => {
    const { session, sent } = answeringSession()
    const runner = mountAbove(session)
    await runner.current.runAbove({ ...above(), load: () => Promise.reject(new Error('offline')) })
    expect(sent).toEqual([])
    await vi.waitFor(() =>
      expect(runner.current).toMatchObject({ status: 'idle', busy: false, above: { t: 'fetch_failed' } }),
    )
  })

  it('tells the same example of two files in a repository apart', async () => {
    const { session, sent } = answeringSession()
    const first = mountAbove(session, { noteScope: 'a.md' })
    await first.current.run('a = 1', '/read/b/c#1')
    const second = mountAbove(session, { noteScope: 'b.md' })
    sent.length = 0
    await second.current.runAbove(above([listing(1, 'a = 1')]))
    expect(sent).toEqual(['a = 1', 'this'])
    sent.length = 0
    await first.current.runAbove(above([listing(1, 'a = 1')]))
    expect(sent).toEqual(['this'])
  })
})
