import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createContext, runInContext } from 'node:vm'
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { MAX_ALL_FIGURE_BYTES, MAX_FIGURE_BYTES, MAX_FIGURES } from '~/client/features/run-code/sandbox/figure'
import { inspect } from '~/client/features/run-code/sandbox/inspect'
import { type FrameMessage, type OutputEntry, parseFrameMessage } from '~/client/features/run-code/sandbox/protocol'
import { type WorkerEvent, type WorkerScope, workerMain } from '~/client/features/run-code/sandbox/worker-main'
import { ENGINES, RUN_CODE_PREFIX } from '~/shared/run-code/engines'
import { closureEntries, PYTHON_IMPORTS, PYTHON_PACKAGES } from '~/shared/run-code/python-packages'
import { copyEngineFiles } from '../../../../../../scripts/run-code/engine-files.ts'
import { installedLock, packagesCacheDir } from '../../../../../../scripts/run-code/fetch-packages.ts'

const PYODIDE = fileURLToPath(new URL('../../../../../../node_modules/pyodide/', import.meta.url))

class TextBlob {
  readonly text: string
  constructor(parts: string[]) {
    this.text = parts.join('')
  }
}

const nodeLoad = (url: string): Promise<unknown> =>
  url.endsWith('sqlite3.mjs') ? import('@sqlite.org/sqlite-wasm') : import(/* @vite-ignore */ url)

function fakeWorker(load: (url: string) => Promise<unknown> = nodeLoad) {
  const messages: FrameMessage[] = []
  const listeners = new Map<string, (event: WorkerEvent) => void>()
  const waiting = new Map<string, () => void>()
  const revoked: string[] = []
  const context = createContext({
    postMessage: (message: FrameMessage) => {
      messages.push(structuredClone(message))
      if ((message.kind === 'done' || message.kind === 'failed') && waiting.has(message.id)) waiting.get(message.id)?.()
    },
    addEventListener: (type: string, listener: (event: WorkerEvent) => void) => listeners.set(type, listener),
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
    Blob: TextBlob,
    URL: {
      createObjectURL: (blob: TextBlob) => `data:text/javascript;base64,${Buffer.from(blob.text).toString('base64')}`,
      revokeObjectURL: (url: string) => revoked.push(url),
    },
  })
  const scope = runInContext('globalThis', context) as WorkerScope
  workerMain(inspect, scope, load)
  let n = 0
  const send = (data: unknown) => listeners.get('message')?.({ data, preventDefault: () => {} })
  const run = (code: string, lang = 'javascript', engineBase = '', imports: Record<string, string> = {}) => {
    const id = `r${++n}`
    const from = messages.length
    const finished = new Promise<void>((resolve) => waiting.set(id, resolve))
    send({ kind: 'run', id, lang, code, engineBase, imports })
    return finished.then(() => messages.slice(from).filter((m) => 'id' in m && m.id === id))
  }
  return { messages, listeners, revoked, run, send }
}

const entriesOf = (messages: FrameMessage[]): OutputEntry[] =>
  messages.flatMap((m) => (m.kind === 'output' ? m.entries : []))
const textOf = (messages: FrameMessage[]) =>
  entriesOf(messages).map((e) => (e.t === 'line' ? `${e.level}${' '.repeat(e.indent)}:${e.text}` : e.t))
const doneOf = (messages: FrameMessage[]) => messages.find((m) => m.kind === 'done')

describe('JavaScript', () => {
  it('captures each console method', async () => {
    const { run } = fakeWorker()
    const messages = await run(
      [
        'console.log("a", 1, { b: [2] })',
        'console.info("i"); console.debug("d"); console.dir({ x: 1 })',
        'console.warn("w"); console.error(new TypeError("e"))',
        'console.assert(1 === 1, "fine"); console.assert(false, "broken"); console.assert(0)',
        'console.trace(); console.trace("here")',
        'console.count(); console.count(); console.count("x"); console.countReset(); console.count()',
        'console.time("t"); console.timeLog("nope"); console.timeLog("t"); console.timeEnd("t"); console.timeEnd("t")',
        'console.log("%s is %d, %i, %f: %o %O %j %c%%", "n", 4.5, 4.5, "1.5", [1], {}, 1, "color: red", "rest")',
        'console.log("%d", 10n); console.log("%s", { a: 1 }); console.log("%s and %s", "only one")',
      ].join('\n'),
    )
    const text = textOf(messages)
    expect(text.slice(0, 19)).toEqual([
      'log:a 1 { b: [ 2 ] }',
      'info:i',
      'log:d',
      'log:{ x: 1 }',
      'warn:w',
      'error:TypeError: e',
      'error:Assertion failed: broken',
      'error:Assertion failed',
      'log:Trace',
      'log:Trace: here',
      'log:default: 1',
      'log:default: 2',
      'log:x: 1',
      'log:default: 1',
      "warn:Timer 'nope' does not exist",
      expect.stringMatching(/^log:t: [\d.]+ ms$/),
      expect.stringMatching(/^log:t: [\d.]+ ms$/),
      "warn:Timer 't' does not exist",
      'log:n is 4.5, 4, 1.5: [ 1 ] {} 1 % rest',
    ])
    expect(text.slice(19)).toEqual(['log:10n', 'log:{ a: 1 }', 'log:only one and %s'])
    expect(doneOf(messages)).toMatchObject({ kind: 'done', ms: expect.any(Number) })
    expect(messages[0]).toEqual({ kind: 'started', id: 'r1' })
  })

  it('indents groups, makes a table and clears', async () => {
    const { run } = fakeWorker()
    const messages = await run(
      [
        'console.group("outer"); console.log("in"); console.groupCollapsed(); console.log("deeper")',
        'console.groupEnd(); console.groupEnd(); console.groupEnd(); console.log("out")',
        'console.table([{ a: 1, b: "x" }, { a: 2, c: true }, 3])',
        'console.table({ r: { a: 1, b: 2 } }, ["b"])',
        'console.table(new Map([["k", "v"]])); console.table(new Set(["s"])); console.table(5)',
        'console.clear()',
      ].join('\n'),
    )
    const entries = entriesOf(messages)
    expect(entries.slice(0, 4)).toEqual([
      { t: 'line', level: 'log', text: 'outer', indent: 0 },
      { t: 'line', level: 'log', text: 'in', indent: 1 },
      { t: 'line', level: 'log', text: 'deeper', indent: 2 },
      { t: 'line', level: 'log', text: 'out', indent: 0 },
    ])
    expect(entries[4]).toEqual({
      t: 'table',
      columns: ['(index)', 'a', 'b', 'c', 'Values'],
      rows: [
        ['0', '1', 'x', '', ''],
        ['1', '2', '', 'true', ''],
        ['2', '', '', '', '3'],
      ],
    })
    expect(entries[5]).toEqual({ t: 'table', columns: ['(index)', 'b'], rows: [['r', '2']] })
    expect(entries[6]).toEqual({ t: 'table', columns: ['(index)', 'Key', 'Values'], rows: [['0', 'k', 'v']] })
    expect(entries[7]).toEqual({ t: 'table', columns: ['(index)', 'Values'], rows: [['0', 's']] })
    expect(entries.slice(8)).toEqual([{ t: 'line', level: 'log', text: '5', indent: 0 }, { t: 'clear' }])
  })

  it('answers alert, confirm and prompt with a note', async () => {
    const { run } = fakeWorker()
    const messages = await run(
      'alert("hi"); alert(); console.log(confirm("sure?"), prompt("name?"), confirm(), prompt())',
    )
    expect(textOf(messages)).toEqual([
      'info:alert: hi',
      'info:alert: ',
      'info:confirm: sure? (no answer here, so false)',
      'info:prompt: name? (no answer here, so null)',
      'info:confirm:  (no answer here, so false)',
      'info:prompt:  (no answer here, so null)',
      'log:false null false null',
    ])
  })

  it('gives an error’s line from example.js', async () => {
    const { run } = fakeWorker()
    const messages = await run('let ten = 10;\nten()\nconsole.log("never")')
    expect(textOf(messages)).toEqual(['error:TypeError: ten is not a function'])
    expect(doneOf(messages)?.kind === 'done' && doneOf(messages)).toMatchObject({
      error: { message: 'TypeError: ten is not a function', line: 2 },
    })
    const thrown = await run('throw "a string"')
    expect(doneOf(thrown)).toMatchObject({ error: { message: 'Uncaught a string' } })
    expect(doneOf(thrown)?.kind === 'done' && doneOf(thrown)?.error?.line).toBeUndefined()
  })

  it('runs code that only parses as a module as one, and shows the script’s error when neither parses', async () => {
    const loaded: string[] = []
    const { run, revoked } = fakeWorker((url) => {
      loaded.push(url)
      return nodeLoad(url)
    })
    const module = await run('export const x = 1\nthrow new Error("from the module")')
    expect(doneOf(module)).toMatchObject({ error: { message: 'Error: from the module' } })
    expect(loaded).toHaveLength(1)
    expect(revoked).toEqual(loaded)
    const awaited = await run('await null\nexport {}')
    expect(doneOf(awaited)).toEqual({ kind: 'done', id: 'r2', ms: expect.any(Number) })
    const neither = await run('let = = 1')
    expect(doneOf(neither)).toMatchObject({ error: { message: expect.stringMatching(/^SyntaxError: /) } })
    expect(loaded).toHaveLength(3)
    const runtime = await run('JSON.parse("{")')
    expect(doneOf(runtime)).toMatchObject({ error: { message: expect.stringMatching(/^SyntaxError: /), line: 1 } })
    expect(loaded).toHaveLength(3)
  })

  it('keeps the run open while a timer is pending, and ends it when the last one is cleared', async () => {
    const { run } = fakeWorker()
    const later = await run('setTimeout((word) => console.log(word), 20, "later"); console.log("now")')
    expect(textOf(later)).toEqual(['log:now', 'log:later'])
    const ticks = await run(
      'let n = 0\nconst t = setInterval(() => { console.log(++n); if (n === 3) clearInterval(t) }, 5)',
    )
    expect(textOf(ticks)).toEqual(['log:1', 'log:2', 'log:3'])
    const cleared = await run('const t = setTimeout(() => console.log("no"), 50); clearTimeout(t)')
    expect(textOf(cleared)).toEqual([])
    const string = await run('setTimeout("console.log(\'from a string\')", 1)')
    expect(textOf(string)).toEqual(['log:from a string'])
  })

  it('waits for the promise the code ends on, and ends on an error thrown later', async () => {
    const { run } = fakeWorker()
    const main = await run(
      'async function main() { await new Promise((r) => setTimeout(r, 5)); console.log("done") }\nmain()',
    )
    expect(textOf(main)).toEqual(['log:done'])
    const rejected = await run('Promise.reject(new RangeError("no"))')
    expect(doneOf(rejected)).toMatchObject({ error: { message: 'RangeError: no' } })
    const timer = await run('setTimeout(() => { throw new Error("in a timer") }, 1)')
    expect(doneOf(timer)).toMatchObject({ error: { message: 'Error: in a timer', line: 1 } })
  })

  it('ends a run on an unhandled rejection or uncaught error, and ignores them between runs', async () => {
    const { run, listeners, messages } = fakeWorker()
    const pending = run('setTimeout(() => {}, 10_000)')
    listeners.get('unhandledrejection')?.({ reason: new Error('late'), preventDefault: () => {} })
    expect(doneOf(await pending)).toMatchObject({ error: { message: 'Error: late' } })
    const again = run('setTimeout(() => {}, 10_000)')
    listeners.get('error')?.({ message: 'Script error.', preventDefault: () => {} })
    expect(doneOf(await again)).toMatchObject({ error: { message: 'Uncaught Script error.' } })
    const before = messages.length
    listeners.get('error')?.({ error: new Error('after'), preventDefault: () => {} })
    listeners.get('unhandledrejection')?.({ reason: 1, preventDefault: () => {} })
    expect(messages.length).toBe(before)
  })

  it('takes one run at a time and ignores anything that isn’t a run', async () => {
    const { run, send, messages } = fakeWorker()
    const first = run('setTimeout(() => console.log("first"), 10)')
    send({ kind: 'run', id: 'other', lang: 'javascript', code: 'console.log("second")', engineBase: '' })
    send(null)
    send({ kind: 'stop' })
    send({ kind: 'run', id: 5, code: '' })
    expect(textOf(await first)).toEqual(['log:first'])
    expect(messages.some((m) => 'id' in m && m.id === 'other')).toBe(false)
  })

  it('sends a flood of output in batches, so the page can stop it', async () => {
    const { run } = fakeWorker()
    const messages = await run('for (let i = 0; i < 250; i++) console.log(i)')
    const batches = messages.filter((m) => m.kind === 'output')
    expect(batches.map((m) => m.kind === 'output' && m.entries.length)).toEqual([100, 100, 50])
    const long = await run(
      'console.log("x".repeat(10_001)); for (let i = 0; i < 6; i++) console.log("y".repeat(10_000))',
    )
    const first = entriesOf(long)[0]
    expect(first?.t === 'line' && first.text).toBe(`${'x'.repeat(10_000)}…`)
    expect(long.filter((m) => m.kind === 'output').length).toBeGreaterThan(1)
  })
})

describe('Python', () => {
  it('loads once, then shares globals between runs', { timeout: 30_000 }, async () => {
    const { run } = fakeWorker()
    const first = await run('import sys\nprint(sum(range(5)))\nkept = 1\nprint("partial", end="")', 'python', PYODIDE)
    expect(first.slice(0, 2)).toEqual([
      { kind: 'loading', id: 'r1', engine: 'python' },
      { kind: 'started', id: 'r1' },
    ])
    expect(textOf(first)).toEqual(['log:10', 'log:partial'])
    expect(doneOf(first)).toEqual({ kind: 'done', id: 'r1', ms: expect.any(Number) })
    const second = await run('import sys\nprint(kept + 1, "sys" in globals(), file=sys.stderr)', 'python', PYODIDE)
    expect(second[0]).toEqual({ kind: 'started', id: 'r2' })
    expect(textOf(second)).toEqual(['error:2 True'])
    const failed = await run('kept = 5\nraise ValueError("x")', 'python', PYODIDE)
    expect(doneOf(failed)).toMatchObject({ error: { message: 'ValueError: x' } })
    expect(textOf(await run('print(kept)', 'python', PYODIDE))).toEqual(['log:5'])
  })

  it('runs examples as the main module, so an `if __name__ == "__main__":` block runs', {
    timeout: 30_000,
  }, async () => {
    const { run } = fakeWorker()
    const messages = await run(
      'def main():\n    print("ran")\n\nif __name__ == "__main__":\n    main()',
      'python',
      PYODIDE,
    )
    expect(textOf(messages)).toEqual(['log:ran'])
  })

  it('sends a line that never ends once it is longer than a line may be', { timeout: 30_000 }, async () => {
    const { run } = fakeWorker()
    const messages = await run(
      'import sys\nsys.stdout.write("x" * 10_001)\nsys.stdout.flush()\nprint("y", end="")',
      'python',
      PYODIDE,
    )
    expect(textOf(messages)).toEqual([`log:${'x'.repeat(10_000)}…`, 'log:y'])
  })

  it('shows a traceback without Pyodide’s frames, the exception first, with its line', {
    timeout: 30_000,
  }, async () => {
    const { run } = fakeWorker()
    const missing = await run('x = 1\nimport numpy', 'python', PYODIDE)
    expect(textOf(missing)).toEqual([
      "error:ModuleNotFoundError: No module named 'numpy'",
      'error:Traceback (most recent call last):',
      'error:  File "<exec>", line 2, in <module>',
    ])
    expect(doneOf(missing)).toMatchObject({
      error: { message: "ModuleNotFoundError: No module named 'numpy'", line: 2 },
    })
    const syntax = await run('print(', 'python', PYODIDE)
    expect(textOf(syntax)[0]).toBe("error:SyntaxError: '(' was never closed")
    expect(doneOf(syntax)).toMatchObject({ error: { line: 1 } })
    const asked = await run('name = input("Name? ")', 'python', PYODIDE)
    expect(doneOf(asked)).toMatchObject({ error: { message: "RuntimeError: input() isn't available here", line: 1 } })
  })

  it('says the engine failed when it can’t be loaded', async () => {
    const { run } = fakeWorker(() => Promise.reject(new Error('offline')))
    expect(await run('print(1)', 'python', '/nowhere/')).toEqual([
      { kind: 'loading', id: 'r1', engine: 'python' },
      { kind: 'failed', id: 'r1', reason: 'engine' },
    ])
  })
})

/**
 * A stand-in for Pyodide, loaded through the worker's `load`, for what the real one can't show in Node without the
 * packages' wheels: which packages an example's imports load, and when. Its `find_imports` reads `import` and `from`
 * lines, and `loadPackage` marks the names loaded unless told to fail. `js` holds what the worker gives Python: the
 * writers for its two streams, and the callback its figures come through.
 */
function fakePython(loadPackage: (names: string[]) => Promise<unknown> = async () => []) {
  const loadedPackages: Record<string, string> = {}
  const js: {
    figure: (png: Uint8Array, width: number, labels: string[]) => void
    stdout: (text: string) => void
    stderr: (text: string) => void
  } = { figure: () => {}, stdout: () => {}, stderr: () => {} }
  const writing =
    ({ write }: { write: (buffer: Uint8Array) => number }) =>
    (text: string) => {
      write(new TextEncoder().encode(text))
    }
  const engine = {
    js,
    /** Folio's own Python, as opposed to the example's. */
    runPython: vi.fn((_code: string): unknown => undefined),
    runPythonAsync: vi.fn(async (_code: string): Promise<unknown> => undefined),
    registerJsModule: vi.fn((name: string, module: { figure: typeof js.figure }) => {
      if (name === '_folio_js') js.figure = module.figure
    }),
    setStdout: (options: { write: (buffer: Uint8Array) => number }) => {
      js.stdout = writing(options)
    },
    setStderr: (options: { write: (buffer: Uint8Array) => number }) => {
      js.stderr = writing(options)
    },
    globals: { get: () => () => ({ destroy: () => {} }) },
    pyodide_py: {
      code: {
        find_imports: (code: string) => ({
          toJs: () => [...code.matchAll(/^\s*(?:import|from)\s+([\w.]+)/gm)].map((found) => found[1]),
          destroy: () => {},
        }),
      },
    },
    loadedPackages,
    loadPackage: vi.fn(async (names: string[], options: unknown) => {
      await loadPackage(names)
      for (const name of names) loadedPackages[name] = 'default channel'
      return options
    }),
  }
  const load = async () => ({ loadPyodide: async () => engine })
  return { engine, load }
}

describe('Python packages', () => {
  it('loads the packages an example imports once, naming them, before the run starts', async () => {
    const { engine, load } = fakePython()
    const { run } = fakeWorker(load)

    const first = await run(
      'import numpy as np\nfrom pandas.api import types\nimport numpy.linalg',
      'python',
      '/',
      PYTHON_IMPORTS,
    )

    expect(first.slice(0, 3)).toEqual([
      { kind: 'loading', id: 'r1', engine: 'python' },
      { kind: 'loading', id: 'r1', engine: 'python', packages: ['numpy', 'pandas'] },
      { kind: 'started', id: 'r1' },
    ])
    expect(engine.loadPackage).toHaveBeenCalledWith(['numpy', 'pandas'], {
      checkIntegrity: true,
      messageCallback: expect.any(Function),
    })
    expect(doneOf(first)).toEqual({ kind: 'done', id: 'r1', ms: expect.any(Number) })

    const second = await run('import numpy\nimport sympy', 'python', '/', PYTHON_IMPORTS)
    expect(second.slice(0, 2)).toEqual([
      { kind: 'loading', id: 'r2', engine: 'python', packages: ['sympy'] },
      { kind: 'started', id: 'r2' },
    ])
    const third = await run('import numpy, sympy', 'python', '/', PYTHON_IMPORTS)
    expect(third[0]).toEqual({ kind: 'started', id: 'r3' })
    expect(engine.loadPackage).toHaveBeenCalledTimes(2)
  })

  it('leaves an import outside the set to Python, and loads a package through its other import names', async () => {
    const { engine, load } = fakePython()
    const { run } = fakeWorker(load)

    const unknown = await run('import scipy\nimport os\nimport constructor', 'python', '/', PYTHON_IMPORTS)
    expect(unknown.slice(0, 2)).toEqual([
      { kind: 'loading', id: 'r1', engine: 'python' },
      { kind: 'started', id: 'r1' },
    ])
    expect(engine.loadPackage).not.toHaveBeenCalled()

    await run('import dateutil', 'python', '/', PYTHON_IMPORTS)
    expect(engine.loadPackage).toHaveBeenCalledWith(['python-dateutil'], expect.anything())
  })

  it('loads nothing when the page sends no imports', async () => {
    const { engine, load } = fakePython()
    const { send, messages } = fakeWorker(load)
    send({ kind: 'run', id: 'old', lang: 'python', code: 'import numpy', engineBase: '/' })
    await vi.waitFor(() => expect(messages.at(-1)).toMatchObject({ kind: 'done', id: 'old' }))
    expect(engine.loadPackage).not.toHaveBeenCalled()
  })

  it('says the packages failed when loading throws or leaves one unloaded, and tries again next run', async () => {
    let fail = true
    const { engine, load } = fakePython(async () => {
      if (fail) throw new Error('offline')
    })
    const { run } = fakeWorker(load)

    expect((await run('import numpy', 'python', '/', PYTHON_IMPORTS)).slice(1)).toEqual([
      { kind: 'loading', id: 'r1', engine: 'python', packages: ['numpy'] },
      { kind: 'failed', id: 'r1', reason: 'packages' },
    ])

    fail = false
    engine.loadPackage.mockImplementationOnce(async () => [])
    expect(await run('import numpy', 'python', '/', PYTHON_IMPORTS)).toEqual([
      { kind: 'loading', id: 'r2', engine: 'python', packages: ['numpy'] },
      { kind: 'failed', id: 'r2', reason: 'packages' },
    ])

    const third = await run('import numpy', 'python', '/', PYTHON_IMPORTS)
    expect(third.map((m) => m.kind)).toEqual(['loading', 'started', 'done'])
  })
})

const PLOT = 'import matplotlib.pyplot as plt\nplt.plot([1, 2])'

describe('Python figures', () => {
  /** Runs `code`, whose Python is `python`, after the figures are set up. */
  function figureWorker() {
    const { engine, load } = fakePython()
    const worker = fakeWorker(load)
    const run = (code: string) => worker.run(code, 'python', '/', PYTHON_IMPORTS)
    /** Runs a plotting example whose own Python does what `act` does. */
    const runPlot = (act: () => void) => {
      engine.runPythonAsync.mockImplementationOnce(async () => act())
      return run(PLOT)
    }
    const folioRuns = (text: string) => engine.runPython.mock.calls.filter(([code]) => code.includes(text)).length
    return { engine, run, runPlot, folioRuns, messages: worker.messages, listeners: worker.listeners }
  }
  const png = (bytes = 33) => new Uint8Array(bytes)
  const failing = (text: string) => (code: string) => {
    if (code.includes(text)) throw new Error('Traceback (most recent call last):\nValueError: a bad title')
  }

  it('sets them up once, before the run starts, and never for code that doesn’t import matplotlib', async () => {
    const { engine, run, folioRuns, messages } = figureWorker()
    await run('import numpy\nprint(1)')
    expect(engine.registerJsModule).not.toHaveBeenCalled()
    expect(folioRuns('folio_figures')).toBe(0)

    let before: string[] = []
    engine.registerJsModule.mockImplementationOnce(() => {
      before = messages.filter((m) => 'id' in m && m.id === 'r2').map((m) => m.kind)
    })
    const first = await run(PLOT)
    expect(before).toEqual(['loading'])
    expect(first.map((m) => m.kind)).toEqual(['loading', 'started', 'done'])
    expect(first[0]).toMatchObject({ packages: ['matplotlib'] })
    expect(folioRuns('switch_backend')).toBe(1)

    const second = await run(PLOT)
    expect(second.map((m) => m.kind)).toEqual(['started', 'done'])
    expect(engine.registerJsModule).toHaveBeenCalledTimes(1)
    expect(folioRuns('switch_backend')).toBe(1)
    /** Once a run ends, what it drew and never showed is shown. */
    expect(folioRuns('folio_figures.show_all()')).toBe(2)
  })

  it('loads matplotlib for pandas’ own plots, only when pandas is there', async () => {
    const { engine, run } = figureWorker()
    await run('chart.plot()\nnumbers.hist()')
    expect(engine.loadPackage).not.toHaveBeenCalled()
    expect((await run('import pandas as pd\npd.DataFrame({"a": [1]}).head()'))[0]).toMatchObject({
      packages: ['pandas'],
    })
    expect((await run('frame.plotting'))[0]).toMatchObject({ kind: 'started' })
    expect((await run('frame.plot.bar()'))[0]).toMatchObject({ packages: ['matplotlib'] })

    const other = figureWorker()
    expect((await other.run('import pandas as pd\npd.Series([1]).hist()'))[1]).toMatchObject({
      packages: ['pandas', 'matplotlib'],
    })
  })

  it('blanks a notebook’s %matplotlib lines, keeping the line numbers', async () => {
    const { engine, run } = figureWorker()
    const messages = await run('%matplotlib inline\nimport numpy\n  %matplotlib widget\nx = 5 %matplotlib')
    expect(messages[1]).toMatchObject({ packages: ['numpy'] })
    expect(engine.runPythonAsync).toHaveBeenCalledWith('\nimport numpy\n\nx = 5 %matplotlib', expect.anything())
  })

  it('sends a figure after the text before it, an unfinished line too, with its width and labels', async () => {
    const { engine, runPlot } = figureWorker()
    const messages = await runPlot(() => {
      engine.js.stdout('one\ntwo')
      engine.js.figure(png(), 640, ['Sales'])
      engine.js.stdout('three\n')
      engine.js.figure(png(), 9_000, ['😀'.repeat(150), 'x'.repeat(200)])
    })
    const entries = entriesOf(messages)
    expect(textOf(messages)).toEqual(['log:one', 'log:two', 'figure', 'log:three', 'figure'])
    expect(entries[2]).toEqual({ t: 'figure', png: png(), width: 640, labels: ['Sales'] })
    /** The page takes labels of 200 UTF-16 units, and Python counts an emoji as one character. */
    expect(entries[4]).toMatchObject({ width: 4_000, labels: ['😀'.repeat(100), 'x'.repeat(200)] })
  })

  it('stops at 20 figures, says so once, and runs on', async () => {
    const { engine, runPlot } = figureWorker()
    const messages = await runPlot(() => {
      for (let i = 0; i < MAX_FIGURES + 2; i++) engine.js.figure(png(), 640, [])
      engine.js.stdout('after\n')
    })
    expect(textOf(messages)).toEqual([
      ...Array.from({ length: MAX_FIGURES }, () => 'figure'),
      'figure_cut',
      'log:after',
    ])
    expect(entriesOf(messages)[MAX_FIGURES]).toEqual({ t: 'figure_cut', reason: 'count' })
    expect(doneOf(messages)).not.toHaveProperty('error')
    /** The next run starts counting again. */
    expect(textOf(await runPlot(() => engine.js.figure(png(), 640, [])))).toEqual(['figure'])
  })

  it('leaves out a figure over 8 MB, and any past 32 MB in all', async () => {
    const { engine, runPlot } = figureWorker()
    const messages = await runPlot(() => {
      engine.js.figure(png(MAX_FIGURE_BYTES + 1), 640, [])
      engine.js.figure(png(MAX_FIGURE_BYTES + 1), 640, [])
      engine.js.figure(png(), 640, [])
    })
    expect(entriesOf(messages).map((entry) => (entry.t === 'figure_cut' ? entry.reason : entry.t))).toEqual([
      'size',
      'figure',
    ])
    const many = await runPlot(() => {
      for (let i = 0; i < MAX_ALL_FIGURE_BYTES / MAX_FIGURE_BYTES; i++) engine.js.figure(png(MAX_FIGURE_BYTES), 640, [])
      engine.js.figure(png(), 640, [])
    })
    expect(textOf(many)).toEqual(['figure', 'figure', 'figure', 'figure', 'figure_cut'])
  })

  it('sends nothing for a figure that comes after its run ended', async () => {
    const { engine, runPlot, messages } = figureWorker()
    await runPlot(() => {})
    const before = messages.length
    engine.js.figure(png(), 640, [])
    expect(messages.length).toBe(before)
  })

  it('shows the figures left when the code ends: an error there is the run’s, unless the code had its own', async () => {
    const { engine, runPlot, folioRuns } = figureWorker()
    await runPlot(() => {})
    engine.runPython.mockImplementation(failing('show_all()'))
    const bad = await runPlot(() => {})
    expect(doneOf(bad)).toMatchObject({ error: { message: 'ValueError: a bad title' } })

    const both = await runPlot(() => {
      throw new Error('Traceback (most recent call last):\nNameError: name df')
    })
    expect(doneOf(both)).toMatchObject({ error: { message: 'NameError: name df' } })
    expect(textOf(both)).toEqual(['error:NameError: name df'])
    expect(folioRuns('folio_figures.show_all()')).toBeGreaterThanOrEqual(3)

    engine.runPython.mockImplementation((code) => {
      if (code.includes('show_all()')) engine.js.figure(png(), 640, ['Kept'])
    })
    const kept = await runPlot(() => {
      throw new Error('Traceback (most recent call last):\nNameError: name df')
    })
    expect(textOf(kept)).toEqual(['figure', 'error:NameError: name df'])
  })

  it('leaves sys.exit() to the code’s own promise, so its figure and error never reach the next run', async () => {
    const { engine, run, runPlot, listeners } = figureWorker()
    await runPlot(() => {})
    engine.runPython.mockImplementation((code) => {
      if (code.includes('show_all()')) engine.js.figure(png(), 640, ['Before the exit'])
    })
    /** Pyodide throws SystemExit out of its event loop too, where the worker hears it before the promise rejects. */
    engine.runPythonAsync.mockImplementationOnce(async () => {
      const exit = Object.assign(new Error('Traceback (most recent call last):\nSystemExit'), { type: 'SystemExit' })
      listeners.get('error')?.({ error: exit, preventDefault: () => {} })
      await new Promise((resolve) => setTimeout(resolve, 5))
      throw exit
    })
    const exited = await run(PLOT)
    expect(textOf(exited)).toEqual(['figure', 'error:SystemExit'])
    expect(doneOf(exited)).toMatchObject({ error: { message: 'SystemExit' } })
  })

  it('says nothing more of a run that something else ended while its code was still going', async () => {
    const { engine, run, runPlot, listeners, messages } = figureWorker()
    await runPlot(() => {})
    const late = Promise.withResolvers<unknown>()
    engine.runPythonAsync.mockImplementationOnce(() => late.promise)
    const ended = run(PLOT)
    await vi.waitFor(() => expect(messages.at(-1)).toMatchObject({ kind: 'started', id: 'r2' }))
    listeners.get('error')?.({ error: new Error('a timer failed'), preventDefault: () => {} })
    expect(doneOf(await ended)).toMatchObject({ error: { message: 'Error: a timer failed' } })

    const next = Promise.withResolvers<unknown>()
    engine.runPythonAsync.mockImplementationOnce(() => next.promise)
    const after = run('print(1)')
    late.reject(new Error('Traceback (most recent call last):\nValueError: late'))
    await new Promise((resolve) => setTimeout(resolve, 5))
    next.resolve(undefined)
    expect(textOf(await after)).toEqual([])
  })

  it('lets go of figures drawn between runs before the next one starts', async () => {
    const { engine, run, runPlot } = figureWorker()
    await runPlot(() => {})
    const order: string[] = []
    engine.runPython.mockImplementation((code) => {
      for (const name of ['close_all()', 'show_all()']) if (code.includes(name)) order.push(name)
    })
    engine.runPythonAsync.mockImplementationOnce(async () => order.push('the code'))
    await run('print(1)')
    expect(order).toEqual(['close_all()', 'the code', 'show_all()'])
  })

  it('says the packages failed when the set-up does, names matplotlib, and tries again next run', async () => {
    const { engine, run } = figureWorker()
    engine.runPython.mockImplementation(failing('switch_backend'))
    expect((await run(PLOT)).slice(1)).toEqual([
      { kind: 'loading', id: 'r1', engine: 'python', packages: ['matplotlib'] },
      { kind: 'failed', id: 'r1', reason: 'packages' },
    ])
    /** Everything is downloaded by now, so this run has only the set-up to say it is loading. */
    expect(await run(PLOT)).toEqual([
      { kind: 'loading', id: 'r2', engine: 'python', packages: ['matplotlib'] },
      { kind: 'failed', id: 'r2', reason: 'packages' },
    ])
    /** Code that doesn't plot has no need of it, so it still runs. */
    expect((await run('print(1)')).map((m) => m.kind)).toEqual(['started', 'done'])
    engine.runPython.mockImplementation(() => undefined)
    expect((await run(PLOT)).map((m) => m.kind)).toEqual(['loading', 'started', 'done'])
  })
})

const wheels = closureEntries(installedLock(), PYTHON_PACKAGES).map((entry) =>
  join(packagesCacheDir(), entry.file_name),
)

/** Skipped until `pnpm run-code:fetch` has run, so a fresh clone can still run `pnpm check`. CI always fetches first. */
describe.skipIf(!process.env.CI && !wheels.every((wheel) => existsSync(wheel)))(
  'Python figures, with the real wheels',
  { timeout: 60_000 },
  () => {
    let dir = ''
    let worker: ReturnType<typeof fakeWorker>
    beforeAll(async () => {
      dir = mkdtempSync(join(tmpdir(), 'run-code-figures-'))
      /** The files as a build serves them, from the wheels already in the cache. */
      await copyEngineFiles(dir, { fetchPackages: async () => {} })
      worker = fakeWorker()
    }, 60_000)
    afterAll(() => rmSync(dir, { recursive: true, force: true }))

    const run = async (...lines: string[]) =>
      worker.run(lines.join('\n'), 'python', join(dir, RUN_CODE_PREFIX, ENGINES.python.dir, '/'), PYTHON_IMPORTS)
    const figuresOf = (messages: FrameMessage[]) => entriesOf(messages).filter((entry) => entry.t === 'figure')
    const sizeOf = (png: Uint8Array) => {
      const view = new DataView(png.buffer, png.byteOffset)
      return [view.getUint32(16), view.getUint32(20)]
    }

    it('shows a plot with its labels, at twice its size, as a message the page takes', async () => {
      const messages = await run(
        'import matplotlib.pyplot as plt',
        'print("before", end="")',
        'plt.plot([1, 2, 3])',
        'plt.title("Sales by month")',
        'plt.xlabel("Month")',
        'plt.ylabel("Sales")',
        'plt.show()',
        'print("after")',
      )
      expect(textOf(messages)).toEqual(['log:before', 'figure', 'log:after'])
      expect(doneOf(messages)).not.toHaveProperty('error')
      const [figure] = figuresOf(messages)
      expect(figure).toMatchObject({ width: 640, labels: ['Sales by month', 'Month', 'Sales'] })
      expect(sizeOf(figure?.png ?? new Uint8Array())).toEqual([1280, 960])
      for (const message of messages) expect(parseFrameMessage(message)).toEqual(message)
    })

    it('shows a figure the code never did, two in order, and none again in the next run', async () => {
      const two = await run(
        'import matplotlib.pyplot as plt',
        'fig, ax = plt.subplots(figsize=(40, 1))',
        'ax.set_title("Wide")',
        'plt.figure()',
        'plt.suptitle("Second")',
        'plt.plot([1])',
      )
      expect(figuresOf(two).map((figure) => figure.labels)).toEqual([['Wide'], ['Second']])
      expect(sizeOf(figuresOf(two)[0]?.png ?? new Uint8Array())).toEqual([2400, 60])
      expect(textOf(await run('import matplotlib.pyplot as plt', 'print(plt.get_fignums())'))).toEqual(['log:[]'])
    })

    it('shows a figure drawn before an error, with the error', async () => {
      const messages = await run('import matplotlib.pyplot as plt', 'plt.plot([1, 2])', 'raise ValueError("stop")')
      expect(textOf(messages).slice(0, 2)).toEqual(['figure', 'error:ValueError: stop'])
      expect(doneOf(messages)).toMatchObject({ error: { message: 'ValueError: stop', line: 3 } })
      expect(figuresOf(await run('print(1)'))).toEqual([])
    })

    it('says what is wrong with a title that can’t be drawn', async () => {
      const messages = await run('import matplotlib.pyplot as plt', 'plt.plot([1])', 'plt.title(r"$\\frac{$")')
      expect(figuresOf(messages)).toEqual([])
      expect(doneOf(messages)).toMatchObject({ error: { message: expect.stringMatching(/^ValueError/) } })
    })

    it('shows every figure it can when one can’t be drawn, and still says what is wrong', async () => {
      const messages = await run(
        'import matplotlib.pyplot as plt',
        'plt.plot([1])',
        'plt.title(r"$\\frac{$")',
        'plt.figure()',
        'plt.plot([1])',
        'plt.title("Fine")',
      )
      expect(figuresOf(messages).map((figure) => figure.labels)).toEqual([['Fine']])
      expect(doneOf(messages)).toMatchObject({ error: { message: expect.stringMatching(/^ValueError/) } })
    })

    it('prints no warning about correct code that saves or draws a figure itself', async () => {
      const messages = await run(
        'import matplotlib.pyplot as plt',
        'fig, ax = plt.subplots()',
        'ax.set_title("Saved")',
        'plt.savefig("saved.png")',
        'fig.canvas.draw()',
        'plt.show()',
      )
      expect(textOf(messages)).toEqual(['figure'])
    })

    it('keeps the figure and the error of code that calls sys.exit() out of the run right after it', async () => {
      /** A worker hears the exit that comes out of Pyodide's event loop as an event, and Node as one of these two. */
      const heard = vi.fn()
      for (const [name, type] of [
        ['uncaughtException', 'error'],
        ['unhandledRejection', 'unhandledrejection'],
      ] as const) {
        const own = process.listeners(name as 'uncaughtException')
        process.removeAllListeners(name)
        process.on(name, (error: unknown) => {
          heard()
          worker.listeners.get(type)?.({ error, reason: error, preventDefault: () => {} })
        })
        onTestFinished(() => {
          process.removeAllListeners(name)
          for (const listener of own) process.on(name, listener)
        })
      }
      const exited = await run('import sys', 'import matplotlib.pyplot as plt', 'plt.plot([1])', 'sys.exit()')
      const next = await run('print("mine")')
      expect(textOf(exited).slice(0, 2)).toEqual(['figure', 'error:SystemExit'])
      expect(doneOf(exited)).toMatchObject({ error: { message: 'SystemExit', line: 4 } })
      expect(textOf(next)).toEqual(['log:mine'])
      await vi.waitFor(() => expect(heard).toHaveBeenCalled())
    })

    it('lets go of a figure that a task left running draws after its run', async () => {
      await run(
        'import asyncio',
        'import matplotlib.pyplot as plt',
        'async def late():',
        '    await asyncio.sleep(0.05)',
        '    plt.plot([1])',
        'task = asyncio.create_task(late())',
      )
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(textOf(await run('print("unrelated")'))).toEqual(['log:unrelated'])
    })

    it('keeps its own backend when the code or a notebook line asks for another', async () => {
      const messages = await run(
        '%matplotlib inline',
        'import matplotlib',
        'matplotlib.use("TkAgg")',
        'import matplotlib.pyplot as plt',
        'plt.switch_backend("agg")',
        'plt.plot([1, 2])',
        'plt.show()',
      )
      expect(textOf(messages)).toEqual(['figure'])
    })

    it('shows a pandas plot with no import of matplotlib', async () => {
      const messages = await run(
        'import pandas as pd',
        'frame = pd.DataFrame({"sales": [1, 3]}, index=["Jan", "Feb"])',
        'frame.plot(title="Sales", xlabel="Month")',
      )
      expect(doneOf(messages)).not.toHaveProperty('error')
      expect(figuresOf(messages).map((figure) => figure.labels)).toEqual([['Sales', 'Month']])
    })
  },
)

describe('SQL', () => {
  it('runs statement by statement: tables for rows, a count for changes', async () => {
    const { run } = fakeWorker()
    const messages = await run(
      [
        '-- books',
        'create table books (title text, pages integer, cover blob, note);',
        "insert into books values ('Emma', 474, x'0a1b', null), ('Persuasion', 249, null, 1.5);",
        'select title, pages, cover, note from books order by pages;',
        "update books set note = 'x' where pages > 300;",
        'select * from books where 0; -- the end',
      ].join('\n'),
      'sql',
      '/run-code/sqlite/',
    )
    expect(messages[0]).toEqual({ kind: 'loading', id: 'r1', engine: 'sqlite' })
    expect(entriesOf(messages)).toEqual([
      { t: 'line', level: 'info', text: '2 rows changed', indent: 0 },
      {
        t: 'table',
        columns: ['title', 'pages', 'cover', 'note'],
        rows: [
          ['Persuasion', '249', 'NULL', '1.5'],
          ['Emma', '474', "x'0a1b'", 'NULL'],
        ],
      },
      { t: 'line', level: 'info', text: '1 row changed', indent: 0 },
      { t: 'table', columns: ['title', 'pages', 'cover', 'note'], rows: [] },
    ])
    expect(doneOf(messages)).toEqual({ kind: 'done', id: 'r1', ms: expect.any(Number) })
  })

  it('keeps the database between runs, and names the statement an error is in', async () => {
    const { run } = fakeWorker()
    await run("create table t (a); insert into t values ('kept');", 'sql', '/')
    expect(entriesOf(await run('select a from t;', 'sql', '/'))).toEqual([
      { t: 'table', columns: ['a'], rows: [['kept']] },
    ])
    const messages = await run('select 1;\n\nselect * from missing;', 'sql', '/')
    expect(messages[0]).toEqual({ kind: 'started', id: 'r3' })
    expect(textOf(messages).at(-1)).toBe('error:Error in statement 2: no such table: missing')
    expect(doneOf(messages)).toMatchObject({
      error: { message: 'Error in statement 2: no such table: missing', line: 3 },
    })
    const stepping = await run('select 1;\nselect abs(-9223372036854775807 - 1);', 'sql', '/')
    expect(doneOf(stepping)).toMatchObject({ error: { message: 'Error in statement 2: integer overflow', line: 2 } })
  })

  it('writes a long blob cut at 32 bytes, and stops reading rows at 1,000', async () => {
    const { run } = fakeWorker()
    const messages = await run(
      'select randomblob(40) as b; with recursive n(i) as (select 1 union all select i + 1 from n) select i from n;',
      'sql',
      '/',
    )
    const [blob, many] = entriesOf(messages)
    expect(blob?.t === 'table' && blob.rows[0]?.[0]).toMatch(/^x'[0-9a-f]{64}…'$/)
    expect(many?.t === 'table' && many.rows.length).toBe(1000)
  })

  it('says the engine failed when it can’t be loaded', async () => {
    const { run } = fakeWorker(() => Promise.reject(new Error('offline')))
    expect(await run('select 1', 'sql', '/')).toEqual([
      { kind: 'loading', id: 'r1', engine: 'sqlite' },
      { kind: 'failed', id: 'r1', reason: 'engine' },
    ])
  })
})
