import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Download } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Button, Notice } from '~/client/features/account/ui'
import { DialogTitle, Modal } from '~/client/features/admin/ConfirmDialog'
import { downloadFile } from '~/client/features/highlights/share-image'
import { type ExportFormat, exportFileName } from '~/shared/notes/export'
import { EMPTY_PAGE, type NotePage, notePageOf } from '~/shared/notes/format'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import type { PageColor } from '~/shared/notes/palette'
import { notePdf } from '~/shared/notes/pdf'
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

/**
 * The note's Export button and its dialog. The file is made here, on the device, from the pages the editor shows,
 * so strokes not saved yet are in it and nothing is sent to Folio. The browser-only work (canvas, Blob, download link)
 * stays in this component, as only the component tests can run a canvas.
 */
export function ExportNote({
  pages,
  pageColor,
  name,
}: {
  /** The pages as the editor holds them, saved or not. */
  pages: readonly Pick<EditorPage, 'strokes' | 'template'>[]
  /** The page colour in use, which the export is drawn on. */
  pageColor: PageColor
  /** The note's name, its title or the day it was made, which the file is named for. */
  name: string
}) {
  const { t } = useLingui()
  const titleId = useId()
  const pageId = useId()
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<ExportFormat>('pdf')
  const [pageIndex, setPageIndex] = useState(0)
  const [making, setMaking] = useState(false)
  const [failed, setFailed] = useState(false)

  /**
   * Counts the dialog's closes and downloads, so a file still being made when the reader closes the dialog is
   * dropped instead of downloading after all.
   */
  const attempt = useRef(0)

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

  /** The file, named for the note: every page for a PDF, the chosen page for PNG and SVG. */
  const makeFile = async (): Promise<File> => {
    const notePages = pages.map((page) => notePageOf(page.strokes, page.template))
    if (format === 'pdf') {
      const pdf = await notePdf(notePages, { pageColor, title: name })
      return new File([pdf], exportFileName(name, format), { type: 'application/pdf' })
    }
    const page = notePages[pageIndex] ?? EMPTY_PAGE
    const fileName = exportFileName(name, format, pageIndex + 1)
    if (format === 'svg') return new File([pageSvg(page, { pageColor })], fileName, { type: 'image/svg+xml' })
    return new File([await pagePng(page, pageColor)], fileName, { type: 'image/png' })
  }

  const exportFile = async () => {
    attempt.current += 1
    const mine = attempt.current
    setMaking(true)
    setFailed(false)
    try {
      const file = await makeFile()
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
                  onChange={() => setFormat(option.format)}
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
        {format !== 'pdf' && pages.length > 1 && (
          <div className="mt-3">
            <label htmlFor={pageId} className="block text-[14px] font-medium text-ink">
              {t`Page`}
            </label>
            <select
              id={pageId}
              value={pageIndex}
              onChange={(event) => setPageIndex(Number(event.target.value))}
              className={SELECT}
              data-testid="note-export-page"
            >
              {pages.map((_, index) => {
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
