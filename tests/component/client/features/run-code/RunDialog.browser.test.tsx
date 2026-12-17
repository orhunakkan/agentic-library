import { useState } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { RunOpenButton } from '~/client/features/run-code/RunButtons'
import { RunDialog, type RunTarget, useRunEdits } from '~/client/features/run-code/RunDialog'
import { hintFor, OUTPUT_EMPTY, sharedText, statusText, titleText } from '~/client/features/run-code/run-messages'
import type { RunSession, SessionPlace } from '~/client/features/run-code/run-session'
import { EMPTY_OUTPUT, type Output, type ShownEntry } from '~/client/features/run-code/sandbox/output'
import type { useRunner } from '~/client/features/run-code/use-runner'
import appCss from '~/client/styles/app.css?inline'
import type { RunLang } from '~/shared/run-code/langs'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, testI18n, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'
import { pngHeader } from '../../../../support/client/png'
import { mountAt } from '../../../../support/client/router'

/** The sandbox is stubbed where the dialog meets it, so no iframe, engine or Pyodide ever loads. */
type Runner = ReturnType<typeof useRunner>

const runner = vi.hoisted(() => ({ current: null as unknown }))

const useRunnerStub = vi.hoisted(() => vi.fn())

vi.mock('~/client/features/run-code/use-runner', () => ({ useRunner: useRunnerStub }))
useRunnerStub.mockImplementation(() => runner.current)

function stubRunner(state: Partial<Runner> = {}): Runner {
  const stub: Runner = {
    status: 'idle',
    output: EMPTY_OUTPUT,
    error: null,
    hints: [],
    ms: 0,
    packages: [],
    above: null,
    busy: false,
    run: vi.fn(async () => 'done' as const),
    runAbove: vi.fn(async () => {}),
    stop: vi.fn(),
    restart: vi.fn(),
    ...state,
  }
  runner.current = stub
  return stub
}

const CODE = 'console.log("hello")'

/** The runner is stubbed, so the session is never asked for a frame. */
const sessionIn = (place: SessionPlace): RunSession => ({
  scope: 'book',
  place,
  frame: vi.fn(),
  owns: vi.fn(),
  end: vi.fn(),
  noteRun: vi.fn(),
  hasRun: vi.fn(),
})

function Harness({
  onClose,
  lang = 'javascript',
  place = 'book',
  above,
}: {
  onClose: () => void
  lang?: RunLang
  place?: SessionPlace
  above?: RunTarget['above']
}) {
  const [target, setTarget] = useState<RunTarget | null>(null)
  const [session] = useState(() => sessionIn(place))
  const edits = useRunEdits('book')
  return (
    <>
      <button
        type="button"
        onClick={(e) =>
          setTarget({ lang, code: CODE, key: 'block-1', opener: e.currentTarget, above, noteScope: 'a.md' })
        }
      >
        Run this example
      </button>
      <button type="button">Outside the dialog</button>
      <RunDialog
        target={target}
        access="signed_in"
        edits={edits}
        session={session}
        onClose={() => {
          onClose()
          setTarget(null)
        }}
      />
    </>
  )
}

/** The dialog's own words in English, as these tests find its parts by them. */
const english = testI18n('en')

const opener = page.getByRole('button', { name: 'Run this example' })
const dialog = page.getByRole('dialog', { name: english._(titleText('javascript')) })
const editor = dialog.getByRole('textbox', { name: 'Code' })
const output = dialog.getByRole('region', { name: 'Output' })

async function openDialog() {
  const onClose = vi.fn()
  mount(<Harness onClose={onClose} />)
  await opener.click()
  await expect.element(dialog).toBeVisible()
  return onClose
}

beforeEach(() => {
  stubRunner()
})

describe('RunDialog', () => {
  it('shows no dialog until there is code to run', async () => {
    mount(<Harness onClose={vi.fn()} />)
    await expect.element(opener).toBeVisible()
    await expect.element(dialog).not.toBeInTheDocument()
  })

  it('opens as a modal dialog titled with the language', async () => {
    await openDialog()
    expect(dialog.element().matches(':modal')).toBe(true)
    await expect.element(dialog).toHaveAccessibleName(english._(titleText('javascript')))
    await expect.element(dialog.getByRole('button', { name: 'Close' })).toHaveAccessibleName('Close')
    await expect.element(editor).toHaveAccessibleName('Code')
    await expect.element(output).toHaveRole('region')
  })

  it('has no accessibility problems open', async () => {
    await openDialog()
    await expectNoAxeViolations(document.body)
  })

  it('focuses the code editor when it opens', async () => {
    await openDialog()
    await expect.element(editor).toHaveFocus()
    await expect.element(editor).toHaveValue(CODE)
  })

  it('closes with the Close button and returns focus to the button that opened it', async () => {
    const onClose = await openDialog()
    await dialog.getByRole('button', { name: 'Close' }).click()
    expect(onClose).toHaveBeenCalledOnce()
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(opener).toHaveFocus()
  })

  it('closes with Escape and returns focus to the button that opened it', async () => {
    const onClose = await openDialog()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(opener).toHaveFocus()
  })

  it('returns focus to the button that opened it even when that button never took focus, as in Safari', async () => {
    mount(<Harness onClose={vi.fn()} />)
    /** A click event without the focus a real click gives, so the browser's own dialog focus restore has nothing to return to. */
    opener.element().dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await expect.element(dialog).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(opener).toHaveFocus()
  })

  it('keeps Tab and Shift+Tab focus inside the dialog', async () => {
    await openDialog()
    const outside = page.getByRole('button', { name: 'Outside the dialog' }).element()
    for (const key of [
      '{Tab}',
      '{Tab}',
      '{Tab}',
      '{Tab}',
      '{Tab}',
      '{Tab}',
      '{Shift>}{Tab}{/Shift}',
      '{Shift>}{Tab}{/Shift}',
    ]) {
      await userEvent.keyboard(key)
      expect(document.activeElement).not.toBe(outside)
      expect(document.activeElement === document.body || dialog.element().contains(document.activeElement)).toBe(true)
    }
  })

  it('makes the page behind it unreachable while it is open', async () => {
    await openDialog()
    const outside = page.getByRole('button', { name: 'Outside the dialog' }).element()
    outside.focus()
    expect(document.activeElement).not.toBe(outside)
  })

  it('says where output will appear before anything has run', async () => {
    await openDialog()
    await expect.element(output).toHaveTextContent(english._(OUTPUT_EMPTY))
    await expect.element(dialog.getByRole('status')).toHaveTextContent('Press Run, or Ctrl+Enter.')
  })

  it('shows each line of output in the output region', async () => {
    stubRunner({
      status: 'done',
      ms: 12,
      output: {
        shown: [
          { t: 'line', level: 'log', text: 'hello', indent: 0 },
          { t: 'line', level: 'error', text: 'boom', indent: 0 },
        ],
        count: 2,
        chars: 9,
        figures: 0,
        figureBytes: 0,
        capped: false,
      },
    })
    await openDialog()
    /** Output lines are plain text in the Output region, with no role or name of their own to check. */
    await expect.element(output.getByText('hello')).toBeVisible()
    await expect.element(output.getByText('Error: boom')).toBeVisible()
    await expect.element(output.getByText(english._(OUTPUT_EMPTY))).not.toBeInTheDocument()
    await expect.element(dialog.getByRole('status')).toHaveTextContent('Finished in 12 ms.')
  })

  it('runs the code in the editor when Run is pressed', async () => {
    const stub = stubRunner()
    await openDialog()
    await editor.fill('console.log(2)')
    const run = dialog.getByRole('button', { name: /Run/ })
    /** The shortcut's <kbd> runs into the name with no space ("RunCtrl+Enter"), so only the start is pinned here. */
    await expect.element(run).toHaveAccessibleName(/^Run/)
    expect(run.element().getAttribute('aria-keyshortcuts')).toMatch(/^(Control|Meta)\+Enter$/)
    await run.click()
    expect(stub.run).toHaveBeenCalledExactlyOnceWith('console.log(2)', 'block-1')
  })

  it('runs the code with Ctrl+Enter from the editor', async () => {
    const stub = stubRunner()
    await openDialog()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(stub.run).toHaveBeenCalledExactlyOnceWith(CODE, 'block-1')
  })

  it('does not start a second run with Ctrl+Enter while one is running', async () => {
    const stub = stubRunner({ status: 'running', busy: true })
    await openDialog()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(stub.run).not.toHaveBeenCalled()
  })

  it('offers Stop in place of Run while code is running', async () => {
    const stub = stubRunner({ status: 'running', busy: true })
    await openDialog()
    await expect.element(dialog.getByRole('button', { name: /Run/ })).not.toBeInTheDocument()
    await dialog.getByRole('button', { name: 'Stop' }).click()
    expect(stub.stop).toHaveBeenCalledOnce()
  })

  it('disables Reset until the code is changed, and puts the original back', async () => {
    await openDialog()
    const reset = dialog.getByRole('button', { name: 'Reset' })
    await expect.element(reset).toBeDisabled()
    await editor.fill('changed')
    await expect.element(reset).toBeEnabled()
    await reset.click()
    await expect.element(editor).toHaveValue(CODE)
    await expect.element(editor).toHaveFocus()
    await expect.element(reset).toBeDisabled()
  })

  it('keeps an edit when the same example is opened again', async () => {
    await openDialog()
    await editor.fill('edited')
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await opener.click()
    await expect.element(editor).toHaveValue('edited')
  })

  it('says Python’s variables carry over in the book, and restarts Python on request', async () => {
    const stub = stubRunner()
    mount(<Harness onClose={vi.fn()} lang="python" />)
    await opener.click()
    const python = page.getByRole('dialog', { name: english._(titleText('python')) })
    await expect.element(python.getByTestId('run-shared')).toHaveTextContent(english._(sharedText('python', 'book')))
    await python.getByRole('button', { name: 'Restart' }).click()
    expect(stub.restart).toHaveBeenCalledOnce()
    await expect.element(python.getByRole('textbox', { name: 'Code' })).toHaveFocus()
  })

  it('says SQL’s tables carry over in a repository, and that SQLite restarted', async () => {
    stubRunner({ status: 'restarted' })
    mount(<Harness onClose={vi.fn()} lang="sql" place="repository" />)
    await opener.click()
    const sql = page.getByRole('dialog', { name: english._(titleText('sql')) })
    await expect.element(sql.getByTestId('run-shared')).toHaveTextContent(english._(sharedText('sql', 'repository')))
    await expect.element(sql.getByRole('status')).toHaveTextContent(
      statusText({ status: 'restarted', lang: 'sql', mac: false })
        .map((sentence) => english._(sentence))
        .join(' '),
    )
    await expect.element(sql.getByRole('button', { name: 'Restart' })).toBeVisible()
  })

  it('offers no Restart and says nothing carries over for JavaScript', async () => {
    await openDialog()
    await expect.element(dialog.getByRole('button', { name: 'Reset' })).toBeVisible()
    await expect.element(dialog.getByRole('button', { name: 'Restart' })).not.toBeInTheDocument()
    await expect.element(dialog.getByTestId('run-shared')).not.toBeInTheDocument()
  })
})

const outputOf = (...shown: ShownEntry[]): Output => ({
  ...EMPTY_OUTPUT,
  shown,
  count: shown.length,
  figures: shown.filter((entry) => entry.t === 'figure').length,
})

describe('“Run all above, then this” in the dialog', () => {
  const above = async () => []

  async function openWith(lang: RunLang, target: RunTarget['above'], state: Partial<Runner> = {}) {
    const stub = stubRunner(state)
    mount(<Harness onClose={vi.fn()} lang={lang} above={target} />)
    await opener.click()
    const open = page.getByRole('dialog', { name: english._(titleText(lang)) })
    await expect.element(open).toBeVisible()
    return { stub, open, button: open.getByRole('button', { name: 'Run all above, then this' }) }
  }

  it.each(['python', 'sql'] as const)('is offered for %s with examples above', async (lang) => {
    const { button } = await openWith(lang, above)
    await expect.element(button).toBeVisible()
    expect(button.element().getAttribute('data-testid')).toBe('run-above')
    expect(useRunnerStub).toHaveBeenLastCalledWith(lang, expect.anything(), { noteScope: 'a.md', offersAbove: true })
    await expectNoAxeViolations(document.body)
  })

  it.each([
    ['JavaScript', 'javascript', above],
    ['TypeScript', 'typescript', above],
    ['a first example', 'python', undefined],
  ] as const)('isn’t offered for %s', async (_, lang, target) => {
    const { open, button } = await openWith(lang, target)
    await expect.element(open.getByTestId('run-start')).toBeVisible()
    await expect.element(button).not.toBeInTheDocument()
    expect(useRunnerStub).toHaveBeenLastCalledWith(lang, expect.anything(), { noteScope: 'a.md', offersAbove: false })
  })

  it('runs them with the edits made and this example as it is now, and moves to the button that stops it', async () => {
    const { stub, open, button } = await openWith('python', above)
    await open.getByRole('textbox', { name: 'Code' }).fill('print(df)')
    await button.click()
    expect(stub.runAbove).toHaveBeenCalledExactlyOnceWith({
      load: above,
      edits: new Map([['block-1', 'print(df)']]),
      code: 'print(df)',
      key: 'block-1',
    })
    expect(stub.run).not.toHaveBeenCalled()
    await expect.element(open.getByTestId('run-start')).toHaveFocus()
  })

  it('gives way to Stop while it works, and says where it has got to', async () => {
    const { stub, open, button } = await openWith('python', above, {
      status: 'running',
      busy: true,
      above: { t: 'running', index: 2, count: 5 },
    })
    await expect.element(open.getByRole('status')).toHaveTextContent('Running example 2 of 5 above…')
    await expect.element(button).not.toBeInTheDocument()
    await open.getByRole('button', { name: 'Stop' }).click()
    expect(stub.stop).toHaveBeenCalledOnce()
  })

  it('lists the examples above that ended with an error', async () => {
    const { open } = await openWith('python', above, {
      status: 'done',
      ms: 12,
      output: { ...EMPTY_OUTPUT, count: 1 },
      above: { t: 'ran', count: 5, errors: [{ page: 2, number: 3, message: 'NameError: no df' }] },
    })
    await expect.element(open.getByRole('status')).toHaveTextContent('Ran the 5 examples above. Finished in 12 ms.')
    const errors = open.getByRole('list', { name: 'Errors in the examples above' })
    await expect.element(errors.getByRole('listitem')).toHaveTextContent('Page 2, example 3: NameError: no df')
    expect(errors.element().getAttribute('data-testid')).toBe('run-above-errors')
    await expectNoAxeViolations(document.body)
  })

  it('scrolls on a small phone, so nothing below a figure is out of reach', async () => {
    await page.viewport(360, 640)
    /** The sizes are what is tested, so this test loads the app's CSS, which the others do without. */
    const style = document.createElement('style')
    style.textContent = appCss
    document.head.append(style)
    onTestFinished(() => style.remove())
    const { open } = await openWith('python', above, {
      status: 'done',
      ms: 12,
      output: outputOf({ t: 'figure', png: pngHeader(10, 10), width: 640, labels: [], number: 1 }),
      above: {
        t: 'ran',
        count: 9,
        errors: Array.from({ length: 9 }, (_, i) => ({ page: 1, number: i + 1, message: 'NameError: no df' })),
      },
    })
    const region = open.getByRole('region', { name: 'Output' }).element()
    expect(region.getBoundingClientRect().height).toBeGreaterThanOrEqual(300)
    const last = open.getByTestId('run-shared').element()
    last.scrollIntoView()
    expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(640)
    /** The dialog itself clips, so a reader could never scroll it: the panel inside has to be what moved. */
    expect(open.element().scrollTop).toBe(0)
  })

  it('shows no list when none did', async () => {
    const { open } = await openWith('python', above, { status: 'done', above: { t: 'ran', count: 1, errors: [] } })
    await expect
      .element(open.getByRole('status'))
      .toHaveTextContent('Ran the example above. Finished in 0 ms, with no output.')
    await expect.element(open.getByTestId('run-above-errors')).not.toBeInTheDocument()
  })
})

describe('a figure in the output', () => {
  /** A real PNG, 80 by 40 pixels, as matplotlib would send one 40 pixels wide. */
  async function drawnPng(): Promise<Uint8Array<ArrayBuffer>> {
    const canvas = new OffscreenCanvas(80, 40)
    canvas.getContext('2d')?.fillRect(0, 0, 80, 40)
    return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())
  }
  const figure = (png: Uint8Array<ArrayBuffer>, number: number, labels: string[], width = 40): ShownEntry => ({
    t: 'figure',
    png,
    width,
    labels,
    number,
  })

  it('is a picture at its own width, named by its title and labels', async () => {
    const png = await drawnPng()
    stubRunner({
      status: 'done',
      output: outputOf(figure(png, 1, ['Sales by month', 'Month', 'Sales']), figure(png, 2, [])),
    })
    await openDialog()
    const first = output.getByRole('img', { name: 'Figure 1: Sales by month, Month, Sales' })
    await expect.element(first).toBeVisible()
    await expect.element(output.getByRole('img', { name: 'Figure 2, with no title or labels' })).toBeVisible()
    const image = first.element() as HTMLImageElement
    await vi.waitFor(() => expect(image.naturalWidth).toBe(80))
    expect(image.getAttribute('data-testid')).toBe('run-figure')
    expect(image.getBoundingClientRect().width).toBe(40)
    await expectNoAxeViolations(document.body)
  })

  it('is never wider than the output, and keeps its shape', async () => {
    stubRunner({ status: 'done', output: outputOf(figure(await drawnPng(), 1, [], 4_000)) })
    await openDialog()
    const image = output.getByTestId('run-figure').element() as HTMLImageElement
    await vi.waitFor(() => expect(image.naturalWidth).toBe(80))
    const box = image.getBoundingClientRect()
    expect(box.width).toBeLessThanOrEqual(output.element().getBoundingClientRect().width)
    expect(Math.abs(box.width / box.height - 2)).toBeLessThan(0.1)
  })

  it('gives its memory back when the output goes', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    stubRunner({ status: 'done', output: outputOf(figure(await drawnPng(), 1, [])) })
    await openDialog()
    const url = output.getByTestId('run-figure').element().getAttribute('src') ?? ''
    expect(url).toMatch(/^blob:/)
    expect(revoke).not.toHaveBeenCalledWith(url)
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    expect(revoke).toHaveBeenCalledWith(url)
    revoke.mockRestore()
  })

  it('says when figures were left out, and why', async () => {
    stubRunner({
      status: 'done',
      output: outputOf({ t: 'figure_cut', reason: 'count' }, { t: 'figure_cut', reason: 'size' }),
    })
    await openDialog()
    const notes = output.getByTestId('run-figure-cut')
    await expect.element(notes.nth(0)).toHaveTextContent('Only the first 20 figures are shown.')
    await expect.element(notes.nth(1)).toHaveTextContent('A figure was too large to show.')
    await expectNoAxeViolations(document.body)
  })
})

/** Output with an accented line of each marked level and a table cut to its limits, as a run would print it. */
const MARKED_OUTPUT: Runner['output'] = {
  shown: [
    { t: 'line', level: 'log', text: 'ĥéĺĺő', indent: 0 },
    { t: 'line', level: 'warn', text: 'ćàŕéƒũĺ', indent: 1 },
    { t: 'line', level: 'error', text: 'ƀőőḿ', indent: 0 },
    { t: 'table', columns: ['ĩđ', 'ńàḿé'], rows: [['1', 'àđà']], hiddenRows: 3, hiddenColumns: 2 },
  ],
  count: 4,
  chars: 20,
  figures: 0,
  figureBytes: 0,
  capped: false,
}

/**
 * Every state the dialog shows, for its text in English and in the pseudo-locale: the example's language, where it
 * runs, whether the reader is signed in, and what the runner reports.
 */
const TEXT_STATES: [string, RunLang, SessionPlace, 'signed_in' | 'signed_out', Partial<Runner>][] = [
  ['signed out', 'javascript', 'book', 'signed_out', {}],
  ['JavaScript, before a run', 'javascript', 'book', 'signed_in', {}],
  ['TypeScript, before a run', 'typescript', 'book', 'signed_in', {}],
  ['Python in a book, getting ready', 'python', 'book', 'signed_in', { status: 'loading', busy: true }],
  [
    'Python, loading packages',
    'python',
    'repository',
    'signed_in',
    { status: 'loading', busy: true, packages: ['ńũḿƥý', 'ƥàńđàś'] },
  ],
  ['SQL in a repository, running', 'sql', 'repository', 'signed_in', { status: 'running', busy: true }],
  ['finished, with output', 'javascript', 'book', 'signed_in', { status: 'done', ms: 1234, output: MARKED_OUTPUT }],
  [
    'finished, with a figure and two left out',
    'python',
    'book',
    'signed_in',
    {
      status: 'done',
      ms: 12,
      output: outputOf(
        { t: 'figure', png: pngHeader(10, 10), width: 10, labels: ['Śàĺéś', 'Ḿőńţĥ'], number: 1 },
        { t: 'figure', png: pngHeader(10, 10), width: 10, labels: [], number: 2 },
        { t: 'figure_cut', reason: 'count' },
        { t: 'figure_cut', reason: 'size' },
      ),
    },
  ],
  ['finished, with no output', 'javascript', 'book', 'signed_in', { status: 'done', ms: 12 }],
  [
    'stopped by an error, with a hint',
    'javascript',
    'book',
    'signed_in',
    {
      status: 'error',
      error: { message: 'ReferenceError: require is not defined', line: 3 },
      hints: hintFor('javascript', 'ReferenceError: require is not defined'),
      output: MARKED_OUTPUT,
    },
  ],
  [
    'stopped by a Python name error, with a hint',
    'python',
    'repository',
    'signed_in',
    { status: 'error', hints: hintFor('python', 'NameError: name ʼxʼ is not defined', 'repository') },
  ],
  [
    'after running the examples above, two with errors',
    'python',
    'book',
    'signed_in',
    {
      status: 'error',
      error: { message: 'NameError', line: 2 },
      hints: hintFor('python', 'NameError: name ʼxʼ is not defined'),
      above: {
        t: 'ran',
        count: 5,
        errors: [
          { page: 2, number: 3, message: 'Ńàḿé' },
          { page: null, number: 4, message: 'Ţýƥé' },
        ],
      },
    },
  ],
  [
    'stopped by a Python name error, with the examples above offered',
    'python',
    'book',
    'signed_in',
    {
      status: 'error',
      hints: hintFor('python', 'NameError: name ʼxʼ is not defined', 'book', 'en', true),
      above: null,
    },
  ],
  [
    'stopped among the examples above',
    'sql',
    'repository',
    'signed_in',
    { status: 'stopped', above: { t: 'unfinished', example: { page: null, number: 3 } } },
  ],
  ['timed out in Python', 'python', 'book', 'signed_in', { status: 'timeout' }],
  ['after SQLite restarted', 'sql', 'book', 'signed_in', { status: 'restarted' }],
  ['when Python couldn’t load', 'python', 'book', 'signed_in', { status: 'engine_failed' }],
  ['when packages couldn’t load', 'python', 'book', 'signed_in', { status: 'packages_failed', packages: ['ńũḿƥý'] }],
  [
    'when packages took too long',
    'python',
    'book',
    'signed_in',
    { status: 'packages_timeout', packages: ['ńũḿƥý', 'ƥàńđàś', 'śýḿƥý'] },
  ],
  ['stopped', 'sql', 'book', 'signed_in', { status: 'stopped' }],
  ['stopped at the output’s limit', 'javascript', 'book', 'signed_in', { status: 'capped' }],
  ['after the runner left its page', 'python', 'book', 'signed_in', { status: 'left' }],
  ['after something went wrong', 'javascript', 'book', 'signed_in', { status: 'failed' }],
]

/**
 * The languages' and engines' names, and the keys of the run shortcut, which stay as they are in every language; and
 * "and", which joins a list of packages as Intl does, in English for the pseudo-locale, which it has no data for.
 */
const NAMES = ['JavaScript', 'TypeScript', 'Python', 'SQL', 'SQLite', 'Ctrl', 'Enter', 'Folio', 'Node', 'js', 'and']

/** The dialog open on `target` from the start, as signed in or out as `access` says. */
function OpenDialog({
  target,
  access,
  place,
}: {
  target: RunTarget
  access: 'signed_in' | 'signed_out'
  place: SessionPlace
}) {
  const edits = useRunEdits('book')
  const [session] = useState(() => sessionIn(place))
  return <RunDialog target={target} access={access} edits={edits} session={session} onClose={() => {}} />
}

describe('RunDialog’s text', () => {
  async function show(locale: TestLocale, [, lang, place, access, state]: (typeof TEXT_STATES)[number]) {
    stubRunner(state)
    /** The example's code is data, accented so only the dialog's own words can be plain English. */
    const above = state.above !== undefined ? async () => [] : undefined
    const target: RunTarget = { lang, code: 'ƥŕĩńţ(1)', key: 'block-1', opener: null, above }
    await mountAt('/read/essays/one', <OpenDialog target={target} access={access} place={place} />, { locale })
    await expect.element(page.getByTestId('run-dialog')).toBeVisible()
  }

  it.each(TEXT_STATES)('reads in English as it did before translation: %s', async (...state) => {
    await show('en', state)
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it.each(TEXT_STATES)('leaves no English in the pseudo-locale: %s', async (...state) => {
    await show('en-XA', state)
    expect(untranslatedWords(visibleText(document.body), NAMES)).toEqual([])
  })

  it('reads in English as it did before translation: the Run button on an example', async () => {
    mount(<RunOpenButton lang="python" onOpen={() => {}} listingNumber={1} tone="site" />)
    expect(visibleText(document.body)).toMatchSnapshot()
  })

  it('leaves no English in the pseudo-locale: the Run button on an example', async () => {
    mount(<RunOpenButton lang="python" onOpen={() => {}} listingNumber={1} tone="site" />, { locale: 'en-XA' })
    expect(untranslatedWords(visibleText(document.body), NAMES)).toEqual([])
  })
})
