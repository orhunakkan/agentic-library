import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Link } from '@tanstack/react-router'
import {
  CircleAlert,
  ListStart,
  type LucideIcon,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  TriangleAlert,
  X,
} from 'lucide-react'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { cn } from '~/client/lib/cn'
import type { RunLang } from '~/shared/run-code/langs'
import type { ChapterListing } from '~/shared/run-code/listings'
import type { RunAccess } from './run-access'
import {
  ABOVE_ERRORS,
  aboveErrorText,
  COLUMNS_CUT,
  figureCutText,
  figureText,
  OUTPUT_EMPTY,
  ROWS_CUT,
  RUN_ABOVE,
  runText,
  SIGNED_OUT_TEXT,
  sharedText,
  shortcutText,
  TYPESCRIPT_NOTE,
  titleText,
} from './run-messages'
import { isSessionLang, type RunSession } from './run-session'
import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, type ShownEntry } from './sandbox/output'
import { MAX_RUN_CODE, type OutputLevel } from './sandbox/protocol'
import { type RunnerState, useRunner } from './use-runner'

export interface RunTarget {
  lang: RunLang
  code: string
  key: string
  opener: HTMLElement | null
  /** The listings in the same language before this one, in its chapter or file. Left out when it is the first one. */
  above?: () => Promise<readonly ChapterListing[]>
  /** The file an example is in, where one session spans several files, whose keys are alike. */
  noteScope?: string
}

export type RunEdits = Map<string, string>

export function useRunEdits(scope: string): RunEdits {
  const held = useRef<{ scope: string; edits: RunEdits }>({ scope, edits: new Map() })
  if (held.current.scope !== scope) held.current = { scope, edits: new Map() }
  return held.current.edits
}

const isMac = () =>
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform,
  )

function ReadOnlyCode({ code }: { code: string }) {
  return (
    <pre
      className="mt-4 max-h-[50vh] overflow-auto rounded-lg border border-line bg-inset p-3 font-mono text-[13.5px] leading-relaxed whitespace-pre text-ink"
      data-testid="run-code"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls must be reachable by keyboard.
      tabIndex={0}
    >
      {code}
    </pre>
  )
}

/** The output levels marked with an icon, and the word a screen reader hears before such a line in place of it. */
const MARKED_LEVELS: Partial<Record<OutputLevel, { Icon: LucideIcon; tone: string; label: MessageDescriptor }>> = {
  error: { Icon: CircleAlert, tone: 'text-red-700 dark:text-red-300', label: msg`Error:` },
  warn: { Icon: TriangleAlert, tone: 'text-hue-amber-ink', label: msg`Warning:` },
}

/**
 * A figure, as an image, so nothing in it can run or reach the page. It keeps its own colours, as the book describes
 * them, on white in every theme.
 */
function Figure({ figure }: { figure: Extract<ShownEntry, { t: 'figure' }> }) {
  const { t } = useLingui()
  const { png, width, number, labels } = figure
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const made = URL.createObjectURL(new Blob([png], { type: 'image/png' }))
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [png])
  if (!url) return null
  return (
    <img
      src={url}
      alt={t(figureText(number, labels))}
      data-testid="run-figure"
      style={{ width: `min(${width}px, 100%)` }}
      className="my-1 block rounded border border-line bg-white [forced-color-adjust:none]"
    />
  )
}

function TableEntry({ entry }: { entry: Extract<ShownEntry, { t: 'table' }> }) {
  const { t } = useLingui()
  return (
    <div className="my-1 max-w-full overflow-x-auto">
      <table className="border-collapse text-[12.5px]">
        <thead>
          <tr>
            {entry.columns.map((column, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a column's place is its identity.
              <th key={i} scope="col" className="border border-line bg-inset px-2 py-0.5 text-left font-semibold">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {entry.rows.map((row, rowIndex) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a row's place is its identity.
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a cell's place is its identity.
                <td key={cellIndex} className="border border-line px-2 py-0.5 align-top whitespace-pre-wrap">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {(entry.hiddenRows > 0 || entry.hiddenColumns > 0) && (
        <p className="mt-1 text-muted">
          {[
            entry.hiddenRows > 0 && t(ROWS_CUT(MAX_TABLE_ROWS)),
            entry.hiddenColumns > 0 && t(COLUMNS_CUT(MAX_TABLE_COLUMNS)),
          ]
            .filter(Boolean)
            .join(' ')}
        </p>
      )}
    </div>
  )
}

function Entry({ entry }: { entry: ShownEntry }) {
  const { t } = useLingui()
  if (entry.t === 'figure') return <Figure figure={entry} />
  if (entry.t === 'figure_cut')
    return (
      <p className="my-1 text-muted" data-testid="run-figure-cut">
        {t(figureCutText(entry.reason))}
      </p>
    )
  if (entry.t === 'table') return <TableEntry entry={entry} />
  const level = MARKED_LEVELS[entry.level]
  return (
    <div
      className={cn('flex gap-1.5 py-px whitespace-pre-wrap [overflow-wrap:anywhere]', level?.tone)}
      style={entry.indent ? { paddingLeft: `${entry.indent * 1.25}em` } : undefined}
      data-level={entry.level}
    >
      {level && <level.Icon className="mt-[3px] size-3.5 shrink-0" aria-hidden />}
      <span className="min-w-0">
        {level && <span className="sr-only">{t(level.label)} </span>}
        {entry.text}
      </span>
    </div>
  )
}

/** Stop, Reset and Restart: the buttons beside Run. */
const secondaryButton =
  'inline-flex h-11 items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[14.5px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel'

function RunToolbar({
  busy,
  lang,
  mac,
  hasAbove,
  isModified,
  runOrStopRef,
  onRun,
  onStop,
  onRunAbove,
  onReset,
  onRestart,
}: {
  busy: boolean
  lang: RunLang
  mac: boolean
  hasAbove: boolean
  isModified: boolean
  runOrStopRef: RefObject<HTMLButtonElement | null>
  onRun: () => void
  onStop: () => void
  onRunAbove: () => void
  onReset: () => void
  onRestart: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="flex flex-wrap items-center gap-2">
      {busy ? (
        <button ref={runOrStopRef} type="button" data-testid="run-stop" onClick={onStop} className={secondaryButton}>
          <Square className="size-4" aria-hidden />
          {t`Stop`}
        </button>
      ) : (
        <button
          ref={runOrStopRef}
          type="button"
          data-testid="run-start"
          onClick={onRun}
          aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent-fill px-4 text-[14.5px] font-semibold text-on-accent transition hover:brightness-105"
        >
          <Play className="size-4" aria-hidden />
          {t`Run`}
          <kbd className="ml-1 rounded border border-current/25 px-1.5 font-sans text-[12px] font-medium opacity-80">
            {shortcutText(mac)}
          </kbd>
        </button>
      )}
      {hasAbove && !busy && (
        <button
          type="button"
          data-testid="run-above"
          onClick={() => {
            /** This button goes while it works, so the focus moves to the one that becomes Stop. */
            runOrStopRef.current?.focus()
            onRunAbove()
          }}
          className={secondaryButton}
        >
          <ListStart className="size-4" aria-hidden />
          {t(RUN_ABOVE)}
        </button>
      )}
      <button
        type="button"
        data-testid="run-reset"
        disabled={!isModified}
        onClick={onReset}
        className={`${secondaryButton} disabled:cursor-not-allowed disabled:opacity-50`}
      >
        <RotateCcw className="size-4" aria-hidden />
        {t`Reset`}
      </button>
      {isSessionLang(lang) && (
        <button type="button" data-testid="run-restart" onClick={onRestart} className={secondaryButton}>
          <RefreshCw className="size-4" aria-hidden />
          {t`Restart`}
        </button>
      )}
    </div>
  )
}

function RunStatusFooter({
  lang,
  mac,
  sessionPlace,
  runner,
}: {
  lang: RunLang
  mac: boolean
  sessionPlace: RunSession['place']
  runner: Pick<RunnerState, 'status' | 'output' | 'error' | 'hints' | 'ms' | 'packages' | 'above'>
}) {
  const { t, i18n } = useLingui()
  const { status, output, error, hints, ms, packages, above } = runner
  const aboveErrors = above?.t === 'ran' ? above.errors : []
  return (
    <div className="space-y-1">
      <p role="status" data-testid="run-status" className="text-[14px] text-body">
        {runText(
          { status, lang, mac, ms, empty: output.count === 0, line: error?.line, packages },
          above,
          sessionPlace,
          i18n.locale,
        )
          .map((sentence) => t(sentence))
          .join(' ')}
      </p>
      {aboveErrors.length > 0 && (
        <ul
          aria-label={t(ABOVE_ERRORS)}
          data-testid="run-above-errors"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls must be reachable by keyboard.
          tabIndex={0}
          className="max-h-[4.5lh] overflow-auto text-[14px] text-body [overflow-wrap:anywhere]"
        >
          {aboveErrors.map((failed) => (
            <li key={`${failed.page}#${failed.number}`}>{t(aboveErrorText(failed))}</li>
          ))}
        </ul>
      )}
      {hints.length > 0 && (
        <p data-testid="run-hint" className="text-[14px] text-muted">
          {hints.map((hint) => t(hint)).join(' ')}
        </p>
      )}
      {isSessionLang(lang) && (
        <p data-testid="run-shared" className="text-[14px] text-muted">
          {t(sharedText(lang, sessionPlace))}
        </p>
      )}
    </div>
  )
}

function RunOutput({ output, status }: { output: RunnerState['output']; status: RunnerState['status'] }) {
  const { t } = useLingui()
  return (
    <section
      aria-label={t`Output`}
      data-testid="run-output"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a region that scrolls must be reachable by keyboard.
      tabIndex={0}
      className={cn(
        'min-h-[calc(6lh+1.5rem)] flex-1 overflow-auto rounded-lg border border-line bg-surface p-3 font-mono text-[13px] leading-snug text-ink',
        output.figures > 0 && 'max-sm:min-h-[50vh]',
      )}
    >
      {output.shown.length === 0 && status === 'idle' ? (
        <p className="font-sans text-muted">{t(OUTPUT_EMPTY)}</p>
      ) : (
        output.shown.map((entry, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: output only grows during a run, and starts again with the next.
          <Entry key={i} entry={entry} />
        ))
      )}
    </section>
  )
}

function SignedOutNotice({ code, here }: { code: string; here: string }) {
  const { t } = useLingui()
  return (
    <div className="min-h-0 overflow-auto">
      <div className="rounded-xl border border-line bg-inset p-4 text-[14.5px] leading-relaxed">
        <p data-testid="run-signed-out">{t(SIGNED_OUT_TEXT)}</p>
        <Link
          to="/login"
          search={{ next: here }}
          data-testid="run-sign-in"
          className="mt-3 inline-flex h-11 items-center rounded-xl bg-accent-fill px-5 font-semibold text-on-accent transition hover:brightness-105"
        >
          {t`Sign in`}
        </Link>
      </div>
      <ReadOnlyCode code={code} />
    </div>
  )
}

function RunPanel({ target, edits, session }: { target: RunTarget; edits: RunEdits; session: RunSession }) {
  const { t } = useLingui()
  const { lang, code: original, key, noteScope } = target
  /** Only Python and SQL keep what an earlier example made, so only they have a reason to run those first. */
  const above = isSessionLang(lang) ? target.above : undefined
  const [code, setCode] = useState(() => edits.get(key) ?? original)
  const runner = useRunner(lang, session, { noteScope, offersAbove: above !== undefined })
  const editor = useRef<HTMLTextAreaElement>(null)
  const runOrStop = useRef<HTMLButtonElement>(null)
  const [mac, setMac] = useState(false)
  useEffect(() => setMac(isMac()), [])

  const change = (next: string) => {
    setCode(next)
    if (next === original) edits.delete(key)
    else edits.set(key, next)
  }
  const start = () => void runner.run(code, key)
  const { status, output, busy } = runner

  return (
    /** It scrolls when a small screen can't fit it all. The margins keep the scroll box off the focus rings. */
    <div className="-m-1 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-1">
      <label htmlFor="run-editor" className="text-[13px] font-semibold text-muted">
        {t`Code`}
      </label>
      <textarea
        id="run-editor"
        ref={editor}
        data-autofocus
        data-testid="run-editor"
        value={code}
        maxLength={MAX_RUN_CODE}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        wrap="off"
        rows={8}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            if (!busy) start()
          }
        }}
        className="-mt-2 max-h-[45%] min-h-[calc(8lh+1.5rem)] w-full shrink-0 resize-y overflow-auto rounded-lg border border-line bg-inset p-3 font-mono text-[13.5px] leading-relaxed text-ink [tab-size:2] focus-visible:outline-2 focus-visible:outline-accent max-sm:min-h-[calc(6lh+1.5rem)]"
      />
      <RunToolbar
        busy={busy}
        lang={lang}
        mac={mac}
        hasAbove={above !== undefined}
        isModified={code !== original}
        runOrStopRef={runOrStop}
        onRun={start}
        onStop={runner.stop}
        onRunAbove={() => {
          if (above) void runner.runAbove({ load: above, edits, code, key })
        }}
        onReset={() => {
          change(original)
          editor.current?.focus()
        }}
        onRestart={() => {
          runner.restart()
          editor.current?.focus()
        }}
      />
      {lang === 'typescript' && (
        <p className="text-[13.5px] text-muted" data-testid="run-note">
          {t(TYPESCRIPT_NOTE)}
        </p>
      )}
      <RunOutput output={output} status={status} />
      <RunStatusFooter lang={lang} mac={mac} sessionPlace={session.place} runner={runner} />
    </div>
  )
}

export function RunDialog({
  target,
  access,
  edits,
  session,
  onClose,
}: {
  target: RunTarget | null
  access: RunAccess
  edits: RunEdits
  session: RunSession
  onClose: () => void
}) {
  const { t } = useLingui()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current
    if (!el || !target) return
    if (!el.open) el.showModal()
    el.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    const opener = target.opener
    return () => {
      if (el.open) el.close()
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [target])

  const here = typeof window === 'undefined' ? '/' : `${window.location.pathname}${window.location.search}`

  return (
    <dialog
      ref={dialog}
      data-testid="run-dialog"
      aria-labelledby="run-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
      }}
      className="m-auto h-dvh max-h-none w-screen max-w-none overflow-hidden bg-surface p-0 font-sans text-ink shadow-2xl backdrop:bg-black/50 sm:h-auto sm:max-h-[90vh] sm:w-[min(56rem,calc(100vw-2rem))] sm:rounded-2xl sm:border sm:border-line"
    >
      {target && (
        <div className="flex h-full max-h-[inherit] flex-col p-4 sm:max-h-[90vh] sm:p-6">
          <header className="mb-3 flex items-center justify-between gap-3">
            <h2
              id="run-title"
              data-testid="run-title"
              className="font-display text-[20px] leading-tight font-bold tracking-[-0.01em]"
            >
              {t(titleText(target.lang))}
            </h2>
            <button
              type="button"
              data-testid="run-close"
              aria-label={t`Close`}
              onClick={onClose}
              className="grid size-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-inset hover:text-ink"
            >
              <X className="size-5" aria-hidden />
            </button>
          </header>
          {access === 'signed_in' ? (
            <RunPanel key={target.key} target={target} edits={edits} session={session} />
          ) : (
            <SignedOutNotice code={target.code} here={here} />
          )}
        </div>
      )}
    </dialog>
  )
}
