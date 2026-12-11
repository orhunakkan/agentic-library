import { flushSync } from 'react-dom'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { HINTS } from '~/client/features/run-code/run-messages'
import { ENGINE_LOAD_LIMIT, RUN_TIME_LIMIT } from '~/client/features/run-code/sandbox/protocol'
import { type RunSession, useRunSession } from '~/client/features/run-code/use-run-session'
import { useRunner } from '~/client/features/run-code/use-runner'
import type { RunLang } from '~/shared/run-code/langs'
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
  void hook.current.run('import numpy')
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
    expect(hook.current).toMatchObject({ status: 'idle', busy: false, error: null, hint: null, ms: 0 })
    expect(hook.current.output.shown).toEqual([])
    expect(frames()).toEqual([])
  })

  it('runs JavaScript in a hidden sandboxed frame, shows what it logged, then removes the frame', async () => {
    const hook = mountRunner('javascript')

    void hook.current.run('console.log("hello", 1 + 1)')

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

    void hook.current.run('console.log("before")\nrequire("fs")')

    await vi.waitFor(() => expect(hook.current.status).toBe('error'), RUN_WAIT)
    expect(hook.current.error).toEqual({ message: 'ReferenceError: require is not defined', line: 2 })
    expect(hook.current.hint).toBe(HINTS.node)
    expect(hook.current.output.shown.map((entry) => entry.t === 'line' && entry.text)).toEqual([
      'before',
      'ReferenceError: require is not defined',
    ])
    expect(frames()).toEqual([])
  })

  it('runs TypeScript as JavaScript once its types are removed', async () => {
    const hook = mountRunner('typescript')

    void hook.current.run('const total: number = 2 + 3\nconsole.log(total)')

    await vi.waitFor(() => expect(hook.current.status).toBe('done'), RUN_WAIT)
    expect(hook.current.output.shown).toEqual([{ t: 'line', level: 'log', text: '5', indent: 0 }])
  })

  it('reports TypeScript that will not parse without making a frame', async () => {
    const hook = mountRunner('typescript')
    const append = vi.spyOn(document.body, 'append')

    void hook.current.run('const total: = 2')

    await vi.waitFor(() => expect(hook.current.status).toBe('error'), RUN_WAIT)
    expect(hook.current.error?.message).toMatch(/^SyntaxError/)
    expect(hook.current.output.shown).toMatchObject([{ t: 'line', level: 'error' }])
    expect(append).not.toHaveBeenCalled()
  })

  it('stops a run when asked, and removes its frame', async () => {
    const hook = mountRunner('javascript')
    const started = frameSays('started')
    void hook.current.run(NEVER_ENDS)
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
    void hook.current.run(`console.log("first")\n${NEVER_ENDS}`)
    const first = onlyFrame()

    void hook.current.run('console.log("second")')

    expect(first.isConnected).toBe(false)
    await vi.waitFor(() => expect(hook.current.status).toBe('done'), RUN_WAIT)
    expect(hook.current.output.shown).toEqual([{ t: 'line', level: 'log', text: 'second', indent: 0 }])
  })

  it('ignores a message that looks like its run’s but comes from another window', async () => {
    const id = '00000000-0000-4000-8000-000000000001'
    vi.spyOn(crypto, 'randomUUID').mockReturnValue(id)
    const hook = mountRunner('javascript')
    void hook.current.run(NEVER_ENDS)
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

    void hook.current.run('for (let i = 0; i < 5000; i++) console.log(i)')

    await vi.waitFor(() => expect(hook.current.status).toBe('capped'), RUN_WAIT)
    expect(hook.current.output.capped).toBe(true)
    expect(frames()).toEqual([])
  })

  it('stops a run that is still going when its time is up', async () => {
    fakeTimers()
    const hook = mountRunner('javascript')
    const started = frameSays('started')
    void hook.current.run(NEVER_ENDS)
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

    void hook.current.run('print(1)')

    await vi.waitFor(() => expect(hook.current.status).toBe('engine_failed'), RUN_WAIT)
    expect(hook.current.busy).toBe(false)
    expect(frames()).toEqual([])
  })

  it('removes its frame, clears its timer and stops listening when it unmounts mid-run', async () => {
    fakeTimers()
    const removeListener = vi.spyOn(window, 'removeEventListener')
    const hook = mountRunner('javascript')
    const started = frameSays('started')
    void hook.current.run(NEVER_ENDS)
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
    void first.current.run('df = 1')
    const frame = onlyFrame()
    await finishRun(frame, 'run-1')
    await vi.waitFor(() => expect(first.current.status).toBe('done'))
    expect(frame.isConnected).toBe(true)

    first.unmount()
    expect(frame.isConnected).toBe(true)

    const second = mountRunnerIn(session.current)
    void second.current.run('print(df)')
    expect(onlyFrame()).toBe(frame)
    await finishRun(frame, 'run-2', false)
    await vi.waitFor(() => expect(second.current.status).toBe('done'))
    expect(onlyFrame()).toBe(frame)
  })

  it('ends the session’s frame when a run is stopped, or the dialog closes mid-run', async () => {
    inertFrames('run-1', 'run-2')
    const session = mountSession()
    const runner = mountRunnerIn(session.current, 'sql')
    void runner.current.run('select 1')
    const first = onlyFrame()

    runner.current.stop()
    expect(first.isConnected).toBe(false)
    await vi.waitFor(() => expect(runner.current.status).toBe('stopped'))

    void runner.current.run('select 2')
    const second = onlyFrame()
    expect(second).not.toBe(first)
    runner.unmount()
    expect(second.isConnected).toBe(false)
  })

  it('ends the session’s frame when a Python run times out', async () => {
    fakeTimers()
    inertFrames('run-1')
    const hook = mountRunner('python')
    void hook.current.run('while True: pass')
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
    void python.current.run('x = 1')
    const frame = frames().find((el) => el !== sql.el)
    if (!frame) throw new Error('No Python frame')
    await finishRun(frame, 'run-1')
    await vi.waitFor(() => expect(python.current.status).toBe('done'))

    flushSync(() => python.current.restart())

    expect(frame.isConnected).toBe(false)
    expect(sql.el.isConnected).toBe(true)
    expect(python.current).toMatchObject({ status: 'restarted', busy: false })
    expect(python.current.output.shown).toEqual([])

    void python.current.run('while True: pass')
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
    void runner.current.run('while True: pass')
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
      void runner.current.run('secret = 1')
      const frame = onlyFrame()
      await nextLoad(frame)
      await finishRun(frame, 'run-1')
      await vi.waitFor(() => expect(runner.current.status).toBe('done'))

      const away = nextLoad(frame)
      frame.srcdoc = ELSEWHERE
      await away

      void runner.current.run('print(secret)')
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
      void first.current.run('while True: pass')
      const frame = onlyFrame()
      await nextLoad(frame)
      speakForFrame(frame)({ kind: 'ready' })
      await vi.waitFor(() => expect(first.current.busy).toBe(true))
      void second.current.run('x = 1')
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
      void hook.current.run('while True: pass')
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
