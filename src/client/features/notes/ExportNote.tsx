import { Download } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Button, Notice } from '~/client/features/account/ui'
import { DialogTitle, Modal } from '~/client/features/admin/ConfirmDialog'
import { type ExportFormat, exportFileName } from '~/shared/notes/export'
import type { NotePage } from '~/shared/notes/format'
import { PAGE_HEIGHT, PAGE_WIDTH } from '~/shared/notes/page'
import type { PageColor } from '~/shared/notes/palette'
import { notePdf } from '~/shared/notes/pdf'
import { pageSvg } from '~/shared/notes/svg'
import { renderPage } from './canvas/render'
import type { EditorPage } from './history'

/** The formats the dialog offers, in its order, each with what it holds. */
const FORMATS: { format: ExportFormat; name: string; holds: string }[] = [
  { format: 'pdf', name: 'PDF', holds: 'Every page, for printing or sharing' },
  { format: 'png', name: 'PNG', holds: 'One page, as an image' },
  { format: 'svg', name: 'SVG', holds: 'One page, as a vector drawing' },
]

/**
 * How long a downloaded file's object URL is kept before it is let go. Some browsers read the file after the click
 * has returned, so it isn't revoked at once; 40 seconds is what FileSaver.js waits.
 */
const REVOKE_AFTER_MS = 40_000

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

/** Hands a file to the browser to save, through a temporary download link. */
function save(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS)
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
  pages: readonly Pick<EditorPage, 'strokes'>[]
  /** The page colour in use, which the export is drawn on. */
  pageColor: PageColor
  /** The note's name, its title or the day it was made, which the file is named for. */
  name: string
}) {
  const titleId = useId()
  const pageId = useId()
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<ExportFormat>('pdf')
  const [pageIndex, setPageIndex] = useState(0)
  const [making, setMaking] = useState(false)
  const [failed, setFailed] = useState(false)
  /** A page deleted while the dialog was closed can leave the choice past the end. */
  const chosen = Math.min(pageIndex, pages.length - 1)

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

  /** The file and its name: every page for a PDF, the chosen page for PNG and SVG. */
  const makeFile = async (): Promise<[Blob, string]> => {
    const notePages: NotePage[] = pages.map((page) => ({ version: 1, strokes: [...page.strokes] }))
    if (format === 'pdf') {
      const pdf = await notePdf(notePages, { pageColor, title: name })
      return [new Blob([pdf], { type: 'application/pdf' }), exportFileName(name, format)]
    }
    const page = notePages[chosen] ?? { version: 1, strokes: [] }
    const blob =
      format === 'png'
        ? await pagePng(page, pageColor)
        : new Blob([pageSvg(page, { pageColor })], { type: 'image/svg+xml' })
    return [blob, exportFileName(name, format, chosen + 1)]
  }

  const exportFile = async () => {
    attempt.current += 1
    const mine = attempt.current
    setMaking(true)
    setFailed(false)
    try {
      const file = await makeFile()
      if (attempt.current !== mine) return
      save(...file)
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
        aria-label="Export note"
        title="Export note"
        className="inline-flex size-10 items-center justify-center rounded-full text-muted transition hover:bg-panel hover:text-ink"
        onClick={show}
        data-testid="note-export"
      >
        <Download className="size-[18px]" aria-hidden />
      </button>
      <Modal open={open} labelledBy={titleId} onClose={close}>
        <DialogTitle id={titleId}>Export note</DialogTitle>
        <fieldset className="mt-4">
          <legend className="text-[14px] font-medium text-ink">Format</legend>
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
                  <span className="text-muted"> · {option.holds}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {format !== 'pdf' && pages.length > 1 && (
          <div className="mt-3">
            <label htmlFor={pageId} className="block text-[14px] font-medium text-ink">
              Page
            </label>
            <select
              id={pageId}
              value={chosen}
              onChange={(event) => setPageIndex(Number(event.target.value))}
              className={SELECT}
              data-testid="note-export-page"
            >
              {pages.map((_, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a page's place is what the option names
                <option key={index} value={index}>
                  Page {index + 1}
                </option>
              ))}
            </select>
          </div>
        )}
        <p className="mt-4 text-[14px] leading-relaxed text-muted">
          Exports the page as you see it, with its grid, on your page colour. It’s made on this device; nothing is sent
          to Folio.
        </p>
        {failed && (
          <Notice kind="error" data-testid="note-export-error">
            The file couldn’t be made. Try again, or export one page as SVG.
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
            Download
          </Button>
          <Button type="button" variant="secondary" onClick={close} data-testid="note-export-cancel">
            Cancel
          </Button>
        </div>
      </Modal>
    </>
  )
}
