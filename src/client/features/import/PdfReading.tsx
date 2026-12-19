import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '~/client/features/account/ui'
import { shownStyles } from '~/shared/import/pdf/styles'
import type { PdfLayoutReport, PdfOverrides, PdfStyle, StyleKind } from '~/shared/import/pdf/types'
import {
  bodyOf,
  chapterSource,
  fontText,
  KIND_LABELS,
  kindOf,
  readingSummary,
  sampleScale,
  shareText,
  withKind,
} from './pdf-reading'
import { StatusLine } from './StatusLine'

export interface PdfReadingProps {
  styles: readonly PdfStyle[]
  report: PdfLayoutReport
  overrides: PdfOverrides
  edited: boolean
  rereading: boolean
  disabled: boolean
  onReread: (overrides: PdfOverrides) => void
}

export function PdfReading({ styles, report, overrides, edited, rereading, disabled, onReread }: PdfReadingProps) {
  const { t } = useLingui()
  const id = useId()
  const [pending, setPending] = useState<PdfOverrides | null>(null)

  const change = (next: PdfOverrides) => {
    if (edited) setPending(next)
    else onReread(next)
  }

  const confirmReread = () => {
    const next = pending
    setPending(null)
    if (next) onReread(next)
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      aria-busy={rereading || undefined}
      className="relative rounded-xl border border-line p-4 sm:p-5"
      data-testid="pdf-reading"
    >
      <h4 id={`${id}-title`} className="text-[16px] font-semibold text-ink">
        <Trans>How the PDF was read</Trans>
      </h4>
      <p className="mt-1 text-[13.5px] leading-relaxed text-muted" data-testid="pdf-summary">
        {`${readingSummary(report)
          .map((part) => t(part))
          .join(' · ')}.`}
      </p>

      <fieldset disabled={disabled || rereading} className="mt-4 min-w-0 space-y-4">
        <legend className="sr-only">
          <Trans>Corrections</Trans>
        </legend>
        {report.hasOutline && (
          <ChaptersFromGroup
            id={id}
            selected={chapterSource(report)}
            onSelect={(chapters) => change({ ...overrides, chapters })}
          />
        )}

        <TextStylesTable id={id} styles={styles} overrides={overrides} onChange={change} />
      </fieldset>

      {rereading && (
        <div className="absolute inset-0 grid place-items-center rounded-xl bg-surface/80">
          <StatusLine testId="pdf-rereading">
            <Trans>Reading again…</Trans>
          </StatusLine>
        </div>
      )}

      <RereadConfirmDialog
        id={id}
        open={pending !== null}
        onConfirm={confirmReread}
        onCancel={() => setPending(null)}
      />
    </section>
  )
}

function ChaptersFromGroup({
  id,
  selected,
  onSelect,
}: {
  id: string
  selected: 'outline' | 'headings'
  onSelect: (chapters: 'outline' | 'headings') => void
}) {
  const { t } = useLingui()
  return (
    <div
      role="radiogroup"
      aria-labelledby={`${id}-from`}
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
      data-testid="pdf-chapters-from"
    >
      <span id={`${id}-from`} className="text-[14px] font-medium text-ink">
        <Trans>Chapters from:</Trans>
      </span>
      {(
        [
          ['outline', t`The PDF’s bookmarks`],
          ['headings', t`The headings`],
        ] as const
      ).map(([value, label]) => (
        <label key={value} className="inline-flex min-h-11 items-center gap-2 text-[14px] text-ink">
          <input
            type="radio"
            name={`${id}-chapters`}
            value={value}
            checked={selected === value}
            onChange={() => onSelect(value)}
            className="size-4 accent-accent"
            data-testid="pdf-chapters-source"
            data-key={value}
          />
          {label}
        </label>
      ))}
    </div>
  )
}

function StyleRow({
  id,
  style,
  styles,
  body,
  kind,
  onChangeKind,
}: {
  id: string
  style: PdfStyle
  styles: readonly PdfStyle[]
  body: PdfStyle | undefined
  kind: StyleKind
  onChangeKind: (next: StyleKind) => void
}) {
  const { t, i18n } = useLingui()
  const selectId = `${id}-${style.key}`
  const font = t(fontText(style, i18n.locale))
  return (
    <tr className="block py-3 sm:table-row sm:py-0" data-testid="pdf-style" data-key={style.key}>
      <td className="block max-w-full truncate sm:table-cell sm:max-w-[22ch] sm:py-2 sm:pr-3">
        <span
          className="text-ink"
          style={{ fontFamily: 'var(--font-reader)', fontSize: `${sampleScale(style, body)}em` }}
        >
          {style.sample}
        </span>
      </td>
      <td className="inline sm:table-cell sm:py-2 sm:pr-3 text-muted">{font}</td>
      <td className="inline pl-2 sm:table-cell sm:py-2 sm:pr-3 sm:pl-0 text-muted tabular">
        <span className="sm:hidden" aria-hidden>
          ·{' '}
        </span>
        {shareText(style, styles, i18n.locale)}
      </td>
      <td className="mt-2 block sm:mt-0 sm:table-cell sm:py-2">
        <label htmlFor={selectId} className="sr-only">
          <Trans>Read {font} as</Trans>
        </label>
        <select
          id={selectId}
          value={kind}
          onChange={(event) => onChangeKind(event.target.value as StyleKind)}
          className="h-11 w-full rounded-xl border border-line bg-page px-3 text-[15px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15 sm:w-auto"
          data-testid="pdf-style-kind"
          data-key={style.key}
        >
          {KIND_LABELS.map(({ kind: optionKind, label }) => (
            <option key={optionKind} value={optionKind}>
              {t(label)}
            </option>
          ))}
        </select>
      </td>
    </tr>
  )
}

function TextStylesTable({
  id,
  styles,
  overrides,
  onChange,
}: {
  id: string
  styles: readonly PdfStyle[]
  overrides: PdfOverrides
  onChange: (next: PdfOverrides) => void
}) {
  const shown = shownStyles(styles)
  const body = bodyOf(styles)

  return (
    <div>
      <p id={`${id}-styles`} className="text-[14px] font-medium text-ink">
        <Trans>Text styles</Trans>
      </p>
      <table aria-labelledby={`${id}-styles`} className="mt-2 block w-full text-left text-[13.5px] sm:table">
        <thead className="sr-only sm:not-sr-only sm:table-header-group">
          <tr className="text-muted">
            <th scope="col" className="py-2 pr-3 font-medium">
              <Trans>Sample</Trans>
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              <Trans>Font</Trans>
            </th>
            <th scope="col" className="py-2 pr-3 font-medium">
              <Trans context="the part of the text in a style">Share</Trans>
            </th>
            <th scope="col" className="py-2 font-medium">
              <Trans>Read as</Trans>
            </th>
          </tr>
        </thead>
        <tbody className="block divide-y divide-line sm:table-row-group">
          {shown.map((style) => (
            <StyleRow
              key={style.key}
              id={id}
              style={style}
              styles={styles}
              body={body}
              kind={kindOf(style, overrides)}
              onChangeKind={(next) => onChange(withKind(overrides, style, next))}
            />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function RereadConfirmDialog({
  id,
  open,
  onConfirm,
  onCancel,
}: {
  id: string
  open: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-confirm`}
      data-testid="pdf-reread-dialog"
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
      className="m-auto max-w-[min(420px,calc(100vw-32px))] rounded-[22px] border border-line bg-surface p-6 text-ink backdrop:bg-black/40"
    >
      <p id={`${id}-confirm`} className="text-[15px] leading-relaxed">
        <Trans>Reading the PDF again undoes your chapter changes.</Trans>
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Button type="button" data-testid="pdf-reread-confirm" onClick={onConfirm}>
          <Trans>Read again</Trans>
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel} data-testid="pdf-reread-cancel">
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </dialog>
  )
}
