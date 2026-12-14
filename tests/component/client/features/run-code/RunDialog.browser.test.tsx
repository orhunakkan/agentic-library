import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { RunOpenButton } from '~/client/features/run-code/RunButtons'
import { RunDialog, type RunTarget, useRunEdits } from '~/client/features/run-code/RunDialog'
import { hintFor, OUTPUT_EMPTY, sharedText, statusText, titleText } from '~/client/features/run-code/run-messages'
import type { SessionPlace } from '~/client/features/run-code/run-session'
import type { RunSession } from '~/client/features/run-code/use-run-session'
import type { useRunner } from '~/client/features/run-code/use-runner'
import type { RunLang } from '~/shared/run-code/langs'
import { expectNoAxeViolations } from '../../../../support/client/axe'
import { type TestLocale, testI18n, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { mount } from '../../../../support/client/mount'
import { mountAt } from '../../../../support/client/router'

/** The sandbox is stubbed where the dialog meets it, so no iframe, engine or Pyodide ever loads. */
type Runner = ReturnType<typeof useRunner>

const runner = vi.hoisted(() => ({ current: null as unknown }))

vi.mock('~/client/features/run-code/use-runner', () => ({ useRunner: () => runner.current }))

function stubRunner(state: Partial<Runner> = {}): Runner {
  const stub: Runner = {
    status: 'idle',
    output: { shown: [], count: 0, chars: 0, capped: false },
    error: null,
    hint: null,
    ms: 0,
    packages: [],
    busy: false,
    run: vi.fn(async () => {}),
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
})

function Harness({
  onClose,
  lang = 'javascript',
  place = 'book',
}: {
  onClose: () => void
  lang?: RunLang
  place?: SessionPlace
}) {
  const [target, setTarget] = useState<RunTarget | null>(null)
  const [session] = useState(() => sessionIn(place))
  const edits = useRunEdits('book')
  return (
    <>
      <button type="button" onClick={(e) => setTarget({ lang, code: CODE, key: 'block-1', opener: e.currentTarget })}>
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
    expect(stub.run).toHaveBeenCalledExactlyOnceWith('console.log(2)')
  })

  it('runs the code with Ctrl+Enter from the editor', async () => {
    const stub = stubRunner()
    await openDialog()
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(stub.run).toHaveBeenCalledExactlyOnceWith(CODE)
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
  ['finished, with no output', 'javascript', 'book', 'signed_in', { status: 'done', ms: 12 }],
  [
    'stopped by an error, with a hint',
    'javascript',
    'book',
    'signed_in',
    {
      status: 'error',
      error: { message: 'ReferenceError: require is not defined', line: 3 },
      hint: hintFor('javascript', 'ReferenceError: require is not defined'),
      output: MARKED_OUTPUT,
    },
  ],
  [
    'stopped by a Python name error, with a hint',
    'python',
    'repository',
    'signed_in',
    { status: 'error', hint: hintFor('python', 'NameError: name ʼxʼ is not defined', 'repository') },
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
    const target: RunTarget = { lang, code: 'ƥŕĩńţ(1)', key: 'block-1', opener: null }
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
