import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { Download } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Button, Notice } from '~/client/features/account/ui'
import { DialogTitle, Modal } from '~/client/features/admin/ConfirmDialog'
import { downloadFile } from '~/client/lib/share-file'
import { type ExportFormat, exportFileName } from '~/shared/notes/export'
import { EMPTY_PAGE, type NotePage, notePageOf } from '~/shared/notes/format'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import type { PageColor } from '~/shared/notes/palette'
import { notePdf } from '~/shared/notes/pdf'
import { hasWords } from '~/shared/notes/pdf-text'
import { pageSvg } from '~/shared/notes/svg'
import { renderPage } from './canvas/render'
import type { EditorPage } from './history'

/** The formats the dialog offers, in its order, each by the name of its file type, with what it holds. */
const FORMATS: { format: ExportFormat; name: string; holds: MessageDescriptor }[] = [
  { format: 'pdf', name: 'PDF', holds: msg`Every page, for printing or sharing` },
  { format: 'png', name: 'PNG', holds: msg`One page, as an image` },
  { format: 'svg', name: 'SVG', holds: msg`One page, as a vector drawing` },
]

const SELECT =
  'mt-1.5 h-11 rounded-xl border border-line bg-page px-3 text-[15px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15'

/** One page as a PNG, a pixel per page unit (2,100 × 2,970, about 254 dpi on A4), drawn as the editor draws it. */
function pagePng(page: NotePage, pageColor: PageColor): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = PAGE_WIDTH
  canvas.height = PAGE_HEIGHT
  const context = canvas.getContext('2d')
  if (!context) return Promise.reject(new Error('No 2D canvas'))
  renderPage(context, page, { pageColor, scale: 1 })
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The canvas gave no PNG'))), 'image/png')
  })
}

/** Builds the export file named for the note: every page for a PDF, or the chosen page for PNG and SVG. */
async function buildExportFile({
  pages,
  texts,
  format,
  pageIndex,
  includeText,
  pageColor,
  name,
}: {
  pages: readonly Pick<EditorPage, 'strokes' | 'template'>[]
  texts: readonly (string | null)[]
  format: ExportFormat
  pageIndex: number
  includeText: boolean
  pageColor: PageColor
  name: string
}): Promise<File> {
  const notePages = pages.map((page) => notePageOf(page.strokes, page.template))
  if (format === 'pdf') {
    const pdf = await notePdf(notePages, { pageColor, title: name, texts: includeText ? texts : undefined })
    return new File([pdf], exportFileName(name, format), { type: 'application/pdf' })
  }
  const page = notePages[pageIndex] ?? EMPTY_PAGE
  const fileName = exportFileName(name, format, pageIndex + 1)
  if (format === 'svg') return new File([pageSvg(page, { pageColor })], fileName, { type: 'image/svg+xml' })
  return new File([await pagePng(page, pageColor)], fileName, { type: 'image/png' })
}

function FormatFieldset({ format, onChange }: { format: ExportFormat; onChange: (next: ExportFormat) => void }) {
  const { t } = useLingui()
  return (
    <fieldset className="mt-4">
      <legend className="text-[14px] font-medium text-ink">{t`Format`}</legend>
      <div className="mt-1 flex flex-col">
        {FORMATS.map((option) => (
          <label key={option.format} className="flex min-h-11 items-center gap-2.5 text-[15px] text-ink">
            <input
              type="radio"
              name="note-export-format"
              value={option.format}
              checked={format === option.format}
              onChange={() => onChange(option.format)}
              className="size-4 accent-[var(--color-accent)]"
              data-testid="note-export-format"
            />
            <span>
              <span className="font-medium">{option.name}</span>
              <span className="text-muted"> · {t(option.holds)}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** Page selector for single-page export formats (PNG and SVG). */
function PagePicker({
  pageCount,
  pageIndex,
  onPageIndex,
}: {
  pageCount: number
  pageIndex: number
  onPageIndex: (index: number) => void
}) {
  const { t } = useLingui()
  const pageId = useId()
  if (pageCount <= 1) return null
  return (
    <div className="mt-3">
      <label htmlFor={pageId} className="block text-[14px] font-medium text-ink">
        {t`Page`}
      </label>
      <select
        id={pageId}
        value={pageIndex}
        onChange={(event) => onPageIndex(Number(event.target.value))}
        className={SELECT}
        data-testid="note-export-page"
      >
        {Array.from({ length: pageCount }, (_, index) => {
          const number = index + 1
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: a page's place is what the option names
            <option key={index} value={index}>
              {t`Page ${number}`}
            </option>
          )
        })}
      </select>
    </div>
  )
}

/** Searchable text checkbox for PDF exports, or a hint to read handwriting first when no page text exists yet. */
function PdfTextOption({
  inked,
  withText,
  includeText,
  onIncludeText,
}: {
  inked: number
  withText: number
  includeText: boolean
  onIncludeText: (checked: boolean) => void
}) {
  const textId = useId()
  if (withText > 0) {
    return (
      <div className="mt-3">
        <label className="flex min-h-11 items-center gap-2.5 text-[15px] text-ink">
          <input
            type="checkbox"
            checked={includeText}
            onChange={(event) => onIncludeText(event.target.checked)}
            aria-describedby={textId}
            className="size-4 shrink-0 accent-[var(--color-accent)]"
            data-testid="note-export-text"
          />
          <span>
            <Plural
              value={inked}
              one="Include the page’s text, so the PDF can be searched"
              other={`Include the text of ${withText} of # pages, so the PDF can be searched`}
            />
          </span>
        </label>
        <p id={textId} className="text-[13.5px] leading-relaxed text-muted">
          <Trans>A word found is marked near where it’s written, not exactly on it.</Trans>
        </p>
      </div>
    )
  }
  if (inked > 0) {
    return (
      <p className="mt-3 text-[14px] leading-relaxed text-muted" data-testid="note-export-no-text">
        <Trans>Read the handwriting first to make the PDF searchable.</Trans>
      </p>
    )
  }
  return null
}

/**
 * The note's Export button and its dialog. The file is made here, on the device, from the pages the editor shows,
 * so strokes not saved yet are in it and nothing is sent to Folio. The browser-only work (canvas, Blob, download link)
 * stays in this component, as only the component tests can run a canvas.
 */
export function ExportNote({
  pages,
  texts,
  pageColor,
  name,
}: {
  /** The pages as the editor holds them, saved or not. */
  pages: readonly Pick<EditorPage, 'strokes' | 'template'>[]
  /** The text of each page that has one matching its ink now, or null: what a PDF can be searched by. */
  texts: readonly (string | null)[]
  /** The page colour in use, which the export is drawn on. */
  pageColor: PageColor
  /** The note's name, its title or the day it was made, which the file is named for. */
  name: string
}) {
  const { t } = useLingui()
  const titleId = useId()
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<ExportFormat>('pdf')
  const [pageIndex, setPageIndex] = useState(0)
  const [includeText, setIncludeText] = useState(true)
  const [making, setMaking] = useState(false)
  const [failed, setFailed] = useState(false)

  /**
   * Counts the dialog's closes and downloads, so a file still being made when the reader closes the dialog is
   * dropped instead of downloading after all.
   */
  const attempt = useRef(0)

  const inked = pages.filter((page) => page.strokes.length > 0).length
  const withText = pages.filter((page, i) => page.strokes.length > 0 && hasWords(texts[i] ?? '')).length

  const show = () => {
    setPageIndex(0)
    setFailed(false)
    setOpen(true)
  }

  const close = () => {
    attempt.current += 1
    setMaking(false)
    setOpen(false)
  }

  const exportFile = async () => {
    attempt.current += 1
    const mine = attempt.current
    setMaking(true)
    setFailed(false)
    try {
      const file = await buildExportFile({ pages, texts, format, pageIndex, includeText, pageColor, name })
      if (attempt.current !== mine) return
      downloadFile(file)
      close()
    } catch {
      if (attempt.current !== mine) return
      setFailed(true)
      setMaking(false)
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label={t`Export note`}
        title={t`Export note`}
        className="inline-flex size-10 items-center justify-center rounded-full text-muted transition hover:bg-panel hover:text-ink"
        onClick={show}
        data-testid="note-export"
      >
        <Download className="size-[18px]" aria-hidden />
      </button>
      <Modal open={open} labelledBy={titleId} onClose={close}>
        <DialogTitle id={titleId}>{t`Export note`}</DialogTitle>
        <FormatFieldset format={format} onChange={setFormat} />
        {format === 'pdf' ? (
          <PdfTextOption inked={inked} withText={withText} includeText={includeText} onIncludeText={setIncludeText} />
        ) : (
          <PagePicker pageCount={pages.length} pageIndex={pageIndex} onPageIndex={setPageIndex} />
        )}
        <p className="mt-4 text-[14px] leading-relaxed text-muted">
          <Trans>
            Exports the page as you see it, with its template, on your page colour. It’s made on this device; nothing is
            sent to Folio.
          </Trans>
        </p>
        {failed && (
          <Notice kind="error" data-testid="note-export-error">
            <Trans>The file couldn’t be made. Try again, or export one page as SVG.</Trans>
          </Notice>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          <Button
            type="button"
            onClick={exportFile}
            disabled={making}
            aria-busy={making || undefined}
            data-testid="note-export-download"
          >
            <Download className="size-[18px]" aria-hidden />
            {t`Download`}
          </Button>
          <Button type="button" variant="secondary" onClick={close} data-testid="note-export-cancel">
            {t`Cancel`}
          </Button>
        </div>
      </Modal>
    </>
  )
}
