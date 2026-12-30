import type { FigureCut, OutputEntry, RunError } from './protocol'

export interface WorkerScope {
  postMessage(message: unknown): void
  addEventListener(type: string, listener: (event: WorkerEvent) => void): void
  setTimeout(handler: unknown, ms?: number, ...args: unknown[]): unknown
  clearTimeout(handle: unknown): void
  setInterval(handler: unknown, ms?: number, ...args: unknown[]): unknown
  clearInterval(handle: unknown): void
  eval(code: string): unknown
  Function: FunctionConstructor
  Blob: typeof Blob
  URL: { createObjectURL(blob: Blob): string; revokeObjectURL(url: string): void }
  performance: { now(): number }
  console: unknown
  alert: unknown
  confirm: unknown
  prompt: unknown
}

export interface WorkerEvent {
  data?: unknown
  reason?: unknown
  error?: unknown
  message?: string
  preventDefault(): void
}

interface Python {
  runPython(code: string, options?: { filename: string; globals?: unknown }): unknown
  runPythonAsync(code: string, options: { globals: unknown; filename: string }): Promise<unknown>
  setStdout(options: { write: (buffer: Uint8Array) => number }): void
  setStderr(options: { write: (buffer: Uint8Array) => number }): void
  globals: { get(name: string): () => unknown }
  pyodide_py: { code: { find_imports(code: string): { toJs(): unknown; destroy(): void } } }
  loadPackage(names: string[], options: { checkIntegrity: boolean; messageCallback: () => void }): Promise<unknown>
  loadedPackages: Record<string, unknown>
  registerJsModule(name: string, module: object): void
}

interface Sqlite {
  oo1: { DB: new (name: string, flags: string) => SqliteDb }
  capi: { sqlite3_sql(pointer: unknown): string | null }
}
interface SqliteDb {
  prepare(sql: string): SqliteStmt
  changes(total: boolean): number
}
interface SqliteStmt {
  pointer: unknown
  columnCount: number
  getColumnNames(): string[]
  step(): boolean
  get(index: number): unknown
  finalize(): void
}

interface Run {
  id: string
  indent: number
  batch: OutputEntry[]
  batchChars: number
  timers: Set<unknown>
  counts: Map<string, number>
  times: Map<string, number>
  figures: number
  figureBytes: number
  /** The reasons already given for leaving a figure out, each given once. */
  figureCuts: Set<FigureCut>
  started: number
  topDone: boolean
  ended: boolean
}

export function workerMain(
  inspect: (value: unknown) => string,
  scope: WorkerScope,
  load: (url: string) => Promise<unknown>,
): void {
  const MAX_LINE = 10_000
  const BATCH_ENTRIES = 100
  const BATCH_CHARS = 50_000
  const MAX_ROWS = 1_000
  const MAX_COLUMNS = 100
  const BLOB_BYTES = 32
  /** What the page takes of a figure and of a run's figures (`figure.ts` and `protocol.ts`). */
  const MAX_FIGURES = 20
  const MAX_FIGURE_BYTES = 8_000_000
  const MAX_ALL_FIGURE_BYTES = 32_000_000
  const MAX_FIGURE_WIDTH = 4_000
  const MAX_LABEL = 200
  const SOURCE = 'example.js'
  const realSetTimeout = scope.setTimeout.bind(scope)
  const realClearTimeout = scope.clearTimeout.bind(scope)
  const realSetInterval = scope.setInterval.bind(scope)
  const realClearInterval = scope.clearInterval.bind(scope)
  const now = () => scope.performance.now()
  const post = (message: unknown) => scope.postMessage(message)

  let run: Run | null = null

  const cutText = (text: string) => (text.length <= MAX_LINE ? text : `${text.slice(0, MAX_LINE)}…`)

  const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

  const flush = (owner: Run) => {
    if (!owner.batch.length) return
    post({ kind: 'output', id: owner.id, entries: owner.batch })
    owner.batch = []
    owner.batchChars = 0
  }

  const emit = (entry: OutputEntry, chars: number) => {
    const owner = run
    if (!owner || owner.ended) return
    owner.batch.push(entry)
    owner.batchChars += chars
    if (owner.batch.length >= BATCH_ENTRIES || owner.batchChars >= BATCH_CHARS) flush(owner)
    else if (owner.batch.length === 1) realSetTimeout(() => flush(owner), 0)
  }

  const line = (level: 'log' | 'info' | 'warn' | 'error', text: string) => {
    const cut = cutText(text)
    emit({ t: 'line', level, text: cut, indent: run?.indent ?? 0 }, cut.length)
  }

  const finish = (owner: Run, error?: RunError) => {
    if (owner.ended) return
    flush(owner)
    owner.ended = true
    const ms = Math.max(0, now() - owner.started)
    post(error ? { kind: 'done', id: owner.id, ms, error } : { kind: 'done', id: owner.id, ms })
  }

  const begin = (owner: Run) => {
    post({ kind: 'started', id: owner.id })
    owner.started = now()
  }

  const engineFailed = (owner: Run) => {
    owner.ended = true
    post({ kind: 'failed', id: owner.id, reason: 'engine' })
  }

  const isError = (value: unknown): value is { name?: unknown; message?: unknown; stack?: unknown } =>
    typeof value === 'object' && value !== null && 'message' in value

  const messageOf = (error: unknown) => (isError(error) ? String(error.message) : String(error))

  const isSyntaxError = (value: unknown) => isError(value) && value.name === 'SyntaxError'

  const lineOf = (error: unknown, moduleUrl: string | null): number | undefined => {
    if (!isError(error)) return undefined
    const stack = typeof error.stack === 'string' ? error.stack : ''
    const patterns = [/example\.js:(\d+):\d+/, / > eval:(\d+):\d+/]
    if (moduleUrl) patterns.unshift(new RegExp(`${moduleUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:(\\d+):\\d+`))
    for (const pattern of patterns) {
      const found = pattern.exec(stack)
      if (found) return Number(found[1])
    }
    const lineNumber = (error as { lineNumber?: unknown }).lineNumber
    return error.name === 'SyntaxError' && typeof lineNumber === 'number' && lineNumber > 0 ? lineNumber : undefined
  }

  const errorOf = (error: unknown, moduleUrl: string | null = null): RunError => {
    const message = isError(error) ? inspect(error) : `Uncaught ${inspect(error)}`
    const at = lineOf(error, moduleUrl)
    return at ? { message: cutText(message), line: at } : { message: cutText(message) }
  }

  const fail = (owner: Run, error: unknown, moduleUrl: string | null = null) => {
    if (owner.ended) return
    const info = errorOf(error, moduleUrl)
    if (run === owner) line('error', info.message)
    finish(owner, info)
  }

  const createJavaScriptEngine = () => {
    let shimmed = false

    const settle = (owner: Run | null) => {
      if (!owner || owner.ended || !owner.topDone || owner.timers.size) return
      realSetTimeout(() => {
        if (!owner.ended && owner.topDone && owner.timers.size === 0) finish(owner)
      }, 0)
    }

    const call = (owner: Run | null, handler: unknown, args: unknown[]) => {
      try {
        if (typeof handler === 'function') handler(...args)
        else scope.eval(String(handler))
      } catch (error) {
        if (owner) fail(owner, error)
      }
    }

    const formatSpecifier = (flag: string, arg: unknown): string => {
      if (flag === 's') return typeof arg === 'string' ? arg : inspect(arg)
      if (flag === 'd' || flag === 'i') {
        if (typeof arg === 'bigint') return `${arg}n`
        const numeric = Number(arg)
        return String(flag === 'i' ? Math.trunc(numeric) : numeric)
      }
      if (flag === 'f') return String(Number(arg))
      if (flag === 'c') return ''
      return inspect(arg)
    }

    const formatArgs = (args: unknown[]): string => {
      const first = args[0]
      if (typeof first !== 'string' || !first.includes('%')) return args.map((arg) => inspect(arg)).join(' ')
      let next = 1
      const head = first.replace(/%([sdifoOjc%])/g, (match, flag: string) => {
        if (flag === '%') return '%'
        if (next >= args.length) return match
        return formatSpecifier(flag, args[next++])
      })
      return [head, ...args.slice(next).map((arg) => inspect(arg))].join(' ')
    }

    const tablePairs = (data: object): [string, unknown][] => {
      const readIterable = <T>(method: () => Iterable<T>): T[] | null => {
        try {
          return [...method()]
        } catch {
          return null
        }
      }
      const mapped = readIterable(() => Map.prototype.entries.call(data) as Iterable<[unknown, unknown]>)
      if (mapped) return mapped.map(([key, value], i) => [String(i), { Key: key, Values: value }])
      const setValues = readIterable(() => Set.prototype.values.call(data))
      if (setValues) return setValues.map((value, i) => [String(i), value])
      return Object.entries(data)
    }

    const tableColumns = (
      sample: readonly [string, unknown][],
      only?: unknown,
    ): { columns: string[]; wanted: string[] } => {
      const keySet = new Set<string>()
      let hasValues = false
      for (const [, value] of sample) {
        if (isRecord(value)) {
          for (const key of Object.keys(value)) keySet.add(key)
        } else {
          hasValues = true
        }
      }
      const keys = [...keySet]
      const onlySet = Array.isArray(only) ? new Set(only.map(String)) : null
      const wanted = onlySet ? keys.filter((key) => onlySet.has(key)) : keys
      const columns = ['(index)', ...wanted, ...(hasValues ? ['Values'] : [])].slice(0, MAX_COLUMNS)
      return { columns, wanted }
    }

    const tableCell = (value: unknown) => cutText(typeof value === 'string' ? value : inspect(value))

    const table = (data: unknown, only?: unknown) => {
      if (!isRecord(data)) {
        line('log', formatArgs([data]))
        return
      }
      const sample = tablePairs(data).slice(0, MAX_ROWS)
      const { columns, wanted } = tableColumns(sample, only)
      const hasOwnValuesColumn = wanted.includes('Values')
      const formatCell = (index: string, value: unknown, column: string): string => {
        if (column === '(index)') return index
        if (column === 'Values' && !hasOwnValuesColumn) return isRecord(value) ? '' : tableCell(value)
        return isRecord(value) && Object.hasOwn(value, column) ? tableCell(value[column]) : ''
      }
      const rows = sample.map(([index, value]) => columns.map((column) => formatCell(index, value, column)))
      emit({ t: 'table', columns, rows }, rows.length * columns.length)
    }

    const shimConsole = () => {
      const formatMs = (ms: number) => `${Number(ms.toFixed(3))} ms`
      const label = (value: unknown) => (value === undefined ? 'default' : String(value))
      const log = (...args: unknown[]) => line('log', formatArgs(args))
      const elapsed = (name: unknown): boolean => {
        const start = run?.times.get(label(name))
        if (start === undefined) {
          line('warn', `Timer '${label(name)}' does not exist`)
          return false
        }
        line('log', `${label(name)}: ${formatMs(now() - start)}`)
        return true
      }
      const group = (...args: unknown[]) => {
        if (args.length) log(...args)
        if (run) run.indent = Math.min(run.indent + 1, 20)
      }
      scope.console = {
        log,
        debug: log,
        info: (...args: unknown[]) => line('info', formatArgs(args)),
        warn: (...args: unknown[]) => line('warn', formatArgs(args)),
        error: (...args: unknown[]) => line('error', formatArgs(args)),
        trace: (...args: unknown[]) => line('log', args.length ? `Trace: ${formatArgs(args)}` : 'Trace'),
        dir: (value: unknown) => line('log', inspect(value)),
        assert: (condition: unknown, ...args: unknown[]) => {
          if (!condition) line('error', args.length ? `Assertion failed: ${formatArgs(args)}` : 'Assertion failed')
        },
        table,
        clear: () => emit({ t: 'clear' }, 0),
        group,
        groupCollapsed: group,
        groupEnd: () => {
          if (run) run.indent = Math.max(0, run.indent - 1)
        },
        time: (name?: unknown) => run?.times.set(label(name), now()),
        timeLog: (name?: unknown) => {
          elapsed(name)
        },
        timeEnd: (name?: unknown) => {
          if (elapsed(name)) run?.times.delete(label(name))
        },
        count: (name?: unknown) => {
          const count = (run?.counts.get(label(name)) ?? 0) + 1
          run?.counts.set(label(name), count)
          line('log', `${label(name)}: ${count}`)
        },
        countReset: (name?: unknown) => run?.counts.set(label(name), 0),
      }
    }

    const shimDialogs = () => {
      const asked = (message: unknown) => (message === undefined ? '' : formatArgs([message]))
      scope.alert = (message?: unknown) => line('info', `alert: ${asked(message)}`)
      scope.confirm = (message?: unknown) => {
        line('info', `confirm: ${asked(message)} (no answer here, so false)`)
        return false
      }
      scope.prompt = (message?: unknown) => {
        line('info', `prompt: ${asked(message)} (no answer here, so null)`)
        return null
      }
    }

    const shimTimers = () => {
      scope.setTimeout = (handler: unknown, delay?: number, ...args: unknown[]) => {
        const owner = run
        const handle = realSetTimeout(() => {
          owner?.timers.delete(handle)
          call(owner, handler, args)
          settle(owner)
        }, delay)
        owner?.timers.add(handle)
        return handle
      }
      scope.clearTimeout = (handle: unknown) => {
        realClearTimeout(handle)
        if (run?.timers.delete(handle)) settle(run)
      }
      scope.setInterval = (handler: unknown, delay?: number, ...args: unknown[]) => {
        const owner = run
        const handle = realSetInterval(() => call(owner, handler, args), delay)
        owner?.timers.add(handle)
        return handle
      }
      scope.clearInterval = (handle: unknown) => {
        realClearInterval(handle)
        if (run?.timers.delete(handle)) settle(run)
      }
    }

    const shim = () => {
      if (shimmed) return
      shimmed = true
      shimConsole()
      shimDialogs()
      shimTimers()
    }

    const unparsable = (error: unknown, code: string) => {
      if (!isSyntaxError(error)) return false
      try {
        new scope.Function(code)
        return false
      } catch (again) {
        return isSyntaxError(again)
      }
    }

    const runModule = async (owner: Run, source: string, originalError: unknown): Promise<boolean> => {
      const url = scope.URL.createObjectURL(new scope.Blob([source], { type: 'text/javascript' }))
      try {
        await load(url)
        return true
      } catch (moduleError) {
        if (isSyntaxError(moduleError)) fail(owner, originalError)
        else fail(owner, moduleError, url)
        return false
      } finally {
        scope.URL.revokeObjectURL(url)
      }
    }

    return async (owner: Run, code: string) => {
      shim()
      begin(owner)
      const source = `${code}\n//# sourceURL=${SOURCE}`
      let completion: unknown
      try {
        completion = scope.eval(source)
      } catch (error) {
        if (!unparsable(error, code)) return fail(owner, error)
        if (!(await runModule(owner, source, error))) return
      }
      if (isRecord(completion) && typeof completion.then === 'function') {
        try {
          await completion
        } catch (error) {
          return fail(owner, error)
        }
      }
      owner.topDone = true
      settle(owner)
    }
  }

  const createPythonEngine = () => {
    let python: Python | null = null
    /** The book's Python variables: made on the first run, and kept until the frame is removed. */
    let pythonGlobals: unknown = null
    let figuresReady = false
    const pending = { log: '', error: '' }
    let decoders: Record<'log' | 'error', TextDecoder> | null = null

    const PRELUDE = [
      'import builtins',
      'def _folio_no_input(prompt=""):',
      '    raise RuntimeError("input() isn\'t available here")',
      'builtins.input = _folio_no_input',
      'del _folio_no_input',
    ].join('\n')

    /**
     * A matplotlib backend that hands each figure to the page as a PNG, at twice its size and at most 2,400 pixels:
     * https://matplotlib.org/stable/users/explain/figure/writing_a_backend_pyplot_interface.html. A figure is let go once
     * shown, and one with nothing on it is never sent. One that can't be drawn doesn't keep the rest from showing.
     */
    const FIGURES = `import sys
from io import BytesIO
import matplotlib
from matplotlib._pylab_helpers import Gcf
from matplotlib.backend_bases import FigureManagerBase
from matplotlib.backends.backend_agg import FigureCanvasAgg
from pyodide.ffi import to_js
import _folio_js

def emit(figure):
    if len(figure.get_children()) <= 1:
        return
    sys.stdout.flush()
    sys.stderr.flush()
    width, height = figure.get_size_inches()
    dpi = figure.get_dpi()
    png = BytesIO()
    with matplotlib.rc_context({"savefig.bbox": None}):
        figure.savefig(png, format="png", dpi=min(dpi * 2, 2400 / max(width, height)))
    texts = [figure.get_suptitle()]
    for axes in figure.axes:
        texts += [axes.get_title(), axes.get_xlabel(), axes.get_ylabel()]
    _folio_js.figure(to_js(png.getvalue()), float(width * dpi), to_js([text[:200] for text in texts if text][:10]))

def close_all():
    Gcf.destroy_all()

def show_all():
    failed = None
    for manager in Gcf.get_all_fig_managers():
        try:
            manager.show()
        except Exception as error:
            if failed is None:
                failed = error
    close_all()
    if failed is not None:
        raise failed

class FigureManager(FigureManagerBase):
    def show(self):
        try:
            emit(self.canvas.figure)
        finally:
            Gcf.destroy(self)

    @classmethod
    def pyplot_show(cls, *args, **kwargs):
        show_all()

class FigureCanvas(FigureCanvasAgg):
    manager_class = FigureManager
`

    /**
     * Makes FIGURES a module, and pyplot's backend for good: pyplot picks one only when first used, so it is switched
     * here, and then both ways to switch it do nothing, or a book's `matplotlib.use("TkAgg")` would turn the figures off.
     * Pyodide's build of matplotlib warns about numbers matplotlib itself passes, whenever code calls `savefig` or draws,
     * and the code's reader can do nothing about that, so those warnings are left out.
     */
    const SET_UP_FIGURES = [
      'import sys, types, warnings',
      'warnings.filterwarnings("ignore", message="The (x|y|width|height) parameter as float was deprecated")',
      '_folio_figures = types.ModuleType("folio_figures")',
      `exec(compile(${JSON.stringify(FIGURES)}, "<folio>", "exec"), _folio_figures.__dict__)`,
      'sys.modules["folio_figures"] = _folio_figures',
      'import matplotlib, matplotlib.pyplot',
      'matplotlib.pyplot.switch_backend("module://folio_figures")',
      'matplotlib.use = matplotlib.pyplot.switch_backend = lambda *args, **kwargs: None',
    ].join('\n')

    const traceback = (text: string): { lines: string[]; last: string; at?: number } => {
      const lines = text.replace(/\n+$/, '').split('\n')
      const kept: string[] = []
      let skipping = false
      let at: number | undefined
      for (const entry of lines) {
        const frame = /^ {2}File "([^"]*)", line (\d+)/.exec(entry)
        if (frame) {
          skipping = frame[1] !== '<exec>'
          if (!skipping) at = Number(frame[2])
        } else if (!entry.startsWith('  ')) skipping = false
        if (!skipping) kept.push(entry)
      }
      const first = kept.findIndex((entry) => !entry.startsWith(' ') && entry !== 'Traceback (most recent call last):')
      let tail = first === -1 ? [] : kept.slice(first)
      if (tail[0]?.startsWith('ModuleNotFoundError')) tail = tail.slice(0, 1)
      const last = tail.join('\n') || text.trim()
      const head = first === -1 ? kept : kept.slice(0, first)
      return { lines: head.length > 1 ? head : [], last, at }
    }

    const writer = (level: 'log' | 'error') => (buffer: Uint8Array) => {
      decoders ??= { log: new TextDecoder(), error: new TextDecoder() }
      const parts = (pending[level] + decoders[level].decode(buffer, { stream: true })).split('\n')
      pending[level] = parts.pop() ?? ''
      for (const part of parts) line(level, part)
      if (pending[level].length > MAX_LINE) {
        line(level, pending[level])
        pending[level] = ''
      }
      return buffer.length
    }

    /** Sends the lines begun and not yet ended. */
    const writePending = () => {
      for (const level of ['log', 'error'] as const) {
        if (pending[level]) line(level, pending[level])
        pending[level] = ''
      }
    }

    const flushStreams = (engine: Python) => {
      engine.runPython('import sys\nsys.stdout.flush()\nsys.stderr.flush()', { filename: '<folio>' })
      writePending()
    }

    /** Takes a figure from FIGURES, after the text printed before it. Past a limit it says so once, and the code runs on. */
    const figure = (png: Uint8Array<ArrayBuffer>, width: number, labels: string[]) => {
      const owner = run
      if (!owner || owner.ended) return
      writePending()
      const leaveOut = (reason: FigureCut) => {
        if (owner.figureCuts.has(reason)) return
        owner.figureCuts.add(reason)
        emit({ t: 'figure_cut', reason }, 0)
      }
      if (owner.figures >= MAX_FIGURES) return leaveOut('count')
      if (png.length > MAX_FIGURE_BYTES || owner.figureBytes + png.length > MAX_ALL_FIGURE_BYTES)
        return leaveOut('size')
      owner.figures++
      owner.figureBytes += png.length
      /** Python cut the labels already, but it counts an emoji as one character, and the page as two. */
      const cutLabels = labels.map((label) => label.slice(0, MAX_LABEL))
      emit({ t: 'figure', png, width: Math.min(width, MAX_FIGURE_WIDTH), labels: cutLabels }, 0)
      flush(owner)
    }

    const setUpFigures = (engine: Python) => {
      engine.registerJsModule('_folio_js', { figure })
      engine.runPython(SET_UP_FIGURES, { filename: '<folio>' })
      figuresReady = true
    }

    const callFigures = (engine: Python, call: 'show_all' | 'close_all') => {
      if (figuresReady) engine.runPython(`import folio_figures\nfolio_figures.${call}()`, { filename: '<folio>' })
    }
    /** Shows the figures the code drew and never showed, as a notebook does, so none is left for the next run. */
    const showFigures = (engine: Python) => callFigures(engine, 'show_all')

    const isLoaded = (engine: Python, name: string) => Object.hasOwn(engine.loadedPackages, name)

    /** pandas' ways to draw, which import matplotlib only when they are called. */
    const PANDAS_PLOT = /\.(?:plot|hist|boxplot)\b/

    /**
     * The packages the code needs that Folio serves: those it imports, by the top-level name of each import, and
     * matplotlib when pandas may draw with it. Loaded or not.
     */
    const packagesFor = (engine: Python, code: string, imports: Map<string, string>): Set<string> => {
      const found = engine.pyodide_py.code.find_imports(code)
      let names: unknown
      try {
        names = found.toJs()
      } finally {
        found.destroy()
      }
      const needed = new Set<string>()
      const need = (module: string) => {
        const known = imports.get(module)
        if (known) needed.add(known)
      }
      for (const name of Array.isArray(names) ? names : []) need(String(name).split('.')[0] ?? '')
      if (PANDAS_PLOT.test(code) && (needed.has('pandas') || isLoaded(engine, 'pandas'))) need('matplotlib')
      return needed
    }

    /** Loads them, each checked against the lock's hash. Pyodide reports a failed download without throwing, so it checks. */
    const loadPackages = async (owner: Run, engine: Python, packages: string[]): Promise<boolean> => {
      post({ kind: 'loading', id: owner.id, engine: 'python', packages })
      await engine.loadPackage(packages, { checkIntegrity: true, messageCallback: () => {} }).catch(() => null)
      return packages.every((name) => isLoaded(engine, name))
    }

    /**
     * Loads what the code needs, and sets the figures up the first time it needs matplotlib. Importing matplotlib takes
     * seconds on a phone, so that is part of the loading too, and not of the run's own time. The run ends if either fails.
     */
    const preparePackages = async (owner: Run, engine: Python, needed: Set<string>): Promise<boolean> => {
      const missing = [...needed].filter((name) => !isLoaded(engine, name))
      let ready = !missing.length || (await loadPackages(owner, engine, missing))
      if (ready && !figuresReady && needed.has('matplotlib')) {
        /** After a set-up that failed there is nothing left to download, so nothing has said yet what is loading. */
        if (!missing.includes('matplotlib'))
          post({ kind: 'loading', id: owner.id, engine: 'python', packages: ['matplotlib'] })
        try {
          setUpFigures(engine)
        } catch {
          ready = false
        }
      }
      if (ready) return true
      owner.ended = true
      post({ kind: 'failed', id: owner.id, reason: 'packages' })
      return false
    }

    /** A notebook's `%matplotlib inline` and the like, which isn't Python. Blanked, so every other line keeps its number. */
    const MATPLOTLIB_MAGIC = /^[ \t]*%matplotlib\b.*$/gm

    const ensurePython = async (owner: Run, base: string): Promise<Python | null> => {
      if (python) return python
      post({ kind: 'loading', id: owner.id, engine: 'python' })
      try {
        const module = (await load(`${base}pyodide.mjs`)) as {
          loadPyodide(options: { indexURL: string; packages: string[] }): Promise<Python>
        }
        const engine = await module.loadPyodide({ indexURL: base, packages: [] })
        engine.runPython(PRELUDE, { filename: '<folio>' })
        engine.setStdout({ write: writer('log') })
        engine.setStderr({ write: writer('error') })
        python = engine
        return engine
      } catch {
        engineFailed(owner)
        return null
      }
    }

    const reportPythonError = (owner: Run, engine: Python, error: unknown) => {
      try {
        showFigures(engine)
      } catch {
        /** The code's own error is the one to show. */
      }
      flushStreams(engine)
      const text = messageOf(error)
      const { lines, last, at } = traceback(text)
      line('error', last)
      for (const entry of lines) line('error', entry)
      finish(owner, at ? { message: cutText(last), line: at } : { message: cutText(last) })
    }

    return async (owner: Run, source: string, base: string, imports: Map<string, string>) => {
      const engine = await ensurePython(owner, base)
      if (!engine) return
      const code = source.replace(MATPLOTLIB_MAGIC, '')
      if (!(await preparePackages(owner, engine, packagesFor(engine, code, imports)))) return
      /** A task an earlier example left running may have drawn since, and that is no part of this run. */
      callFigures(engine, 'close_all')
      begin(owner)
      if (!pythonGlobals) {
        pythonGlobals = engine.globals.get('dict')()
        /** Without it, `__name__` falls through to the builtins module's, and a `__main__` block silently never runs. */
        engine.runPython('__name__ = "__main__"', { globals: pythonGlobals, filename: '<folio>' })
      }
      try {
        await engine.runPythonAsync(code, { globals: pythonGlobals, filename: '<exec>' })
        if (owner.ended) return
        showFigures(engine)
        flushStreams(engine)
        finish(owner)
      } catch (error) {
        /** Something else ended it first, as an error in a timer does, and the next run may be going already. */
        if (owner.ended) return
        reportPythonError(owner, engine, error)
      }
    }
  }

  const createSqliteEngine = () => {
    let sqlite: Sqlite | null = null
    /** The book's SQLite tables: made on the first run, and kept until the frame is removed. */
    let database: SqliteDb | null = null

    const cell = (value: unknown): string => {
      if (value === null || value === undefined) return 'NULL'
      if (Object.prototype.toString.call(value) === '[object Uint8Array]') {
        const bytes = value as Uint8Array
        const hex = [...bytes.subarray(0, BLOB_BYTES)].map((b) => b.toString(16).padStart(2, '0')).join('')
        return `x'${hex}${bytes.length > BLOB_BYTES ? '…' : ''}'`
      }
      return cutText(String(value))
    }

    const lineAt = (code: string, offset: number) => code.slice(0, offset).split('\n').length

    /** Steps through a prepared statement: its rows as a table, or, when it has no columns, how many rows it changed. */
    const runStatement = (db: SqliteDb, stmt: SqliteStmt) => {
      const before = db.changes(true)
      const columns = stmt.columnCount ? stmt.getColumnNames().slice(0, MAX_COLUMNS) : []
      const rows: string[][] = []
      while (rows.length < MAX_ROWS && stmt.step()) rows.push(columns.map((_, i) => cell(stmt.get(i))))
      if (columns.length) emit({ t: 'table', columns, rows }, rows.length * columns.length)
      else {
        const changed = db.changes(true) - before
        if (changed) line('info', `${changed} ${changed === 1 ? 'row' : 'rows'} changed`)
      }
    }

    const executeStatement = (db: SqliteDb, stmt: SqliteStmt): { error: unknown } | null => {
      try {
        runStatement(db, stmt)
        return null
      } catch (error) {
        return { error }
      } finally {
        stmt.finalize()
      }
    }

    const ensureSqlite = async (owner: Run, base: string): Promise<Sqlite | null> => {
      if (sqlite) return sqlite
      post({ kind: 'loading', id: owner.id, engine: 'sqlite' })
      try {
        const module = (await load(`${base}sqlite3.mjs`)) as {
          default(options: { print: () => void; printErr: () => void }): Promise<Sqlite>
        }
        sqlite = await module.default({ print: () => {}, printErr: () => {} })
        return sqlite
      } catch {
        engineFailed(owner)
        return null
      }
    }

    const prepareSql = (
      db: SqliteDb,
      rest: string,
    ): { kind: 'ready'; stmt: SqliteStmt } | { kind: 'empty' } | { kind: 'error'; error: unknown } => {
      try {
        return { kind: 'ready', stmt: db.prepare(rest) }
      } catch (error) {
        if (isError(error) && /empty SQL/i.test(String(error.message))) return { kind: 'empty' }
        return { kind: 'error', error }
      }
    }

    const failSql = (owner: Run, code: string, statement: number, start: number, error: unknown) => {
      const reason = messageOf(error).replace(/^SQLITE_\w+: sqlite3 result code \d+: /, '')
      const message = cutText(`Error in statement ${statement}: ${reason}`)
      line('error', message)
      finish(owner, { message, line: lineAt(code, start) })
    }

    return async (owner: Run, code: string, base: string) => {
      const engine = await ensureSqlite(owner, base)
      if (!engine) return
      begin(owner)
      database ??= new engine.oo1.DB(':memory:', 'c')
      const db = database
      let rest = code
      let consumed = 0
      let statementCount = 0
      while (/\S/.test(rest)) {
        const start = consumed + (rest.length - rest.trimStart().length)
        const prepared = prepareSql(db, rest)
        if (prepared.kind === 'empty') break
        if (prepared.kind === 'error') return failSql(owner, code, statementCount + 1, start, prepared.error)
        statementCount++
        const text = engine.capi.sqlite3_sql(prepared.stmt.pointer) ?? rest
        const failed = executeStatement(db, prepared.stmt)
        if (failed) return failSql(owner, code, statementCount, start, failed.error)
        consumed += text.length
        rest = rest.slice(text.length)
      }
      finish(owner)
    }
  }

  const runJavaScript = createJavaScriptEngine()
  const runPython = createPythonEngine()
  const runSql = createSqliteEngine()

  const createRun = (id: string): Run => ({
    id,
    indent: 0,
    batch: [],
    batchChars: 0,
    timers: new Set(),
    counts: new Map(),
    times: new Map(),
    figures: 0,
    figureBytes: 0,
    figureCuts: new Set(),
    started: now(),
    topDone: false,
    ended: false,
  })

  const parseImports = (raw: unknown): Map<string, string> => {
    const imports = new Map<string, string>()
    if (!isRecord(raw)) return imports
    for (const [name, known] of Object.entries(raw)) {
      if (typeof known === 'string') imports.set(name, known)
    }
    return imports
  }

  scope.addEventListener('message', (event) => {
    const request = event.data as {
      kind?: unknown
      id?: unknown
      lang?: unknown
      code?: unknown
      engineBase?: unknown
      imports?: unknown
    }
    if (request?.kind !== 'run' || typeof request.id !== 'string' || typeof request.code !== 'string') return
    if (run && !run.ended) return
    const owner = createRun(request.id)
    run = owner
    const base = typeof request.engineBase === 'string' ? request.engineBase : ''
    if (request.lang === 'python') void runPython(owner, request.code, base, parseImports(request.imports))
    else if (request.lang === 'sql') void runSql(owner, request.code, base)
    else void runJavaScript(owner, request.code)
  })

  /**
   * Whether an error is Python's `sys.exit()`. Pyodide throws that out of its event loop as well as from the code's own
   * promise, which is what ends the run, with its figures and its line.
   */
  const isPythonExit = (error: unknown) => isError(error) && 'type' in error && error.type === 'SystemExit'

  scope.addEventListener('unhandledrejection', (event) => {
    event.preventDefault()
    if (run && !run.ended && !isPythonExit(event.reason)) fail(run, event.reason)
  })

  scope.addEventListener('error', (event) => {
    event.preventDefault()
    if (run && !run.ended && !isPythonExit(event.error)) fail(run, event.error ?? event.message)
  })
}
