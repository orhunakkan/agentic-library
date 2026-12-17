import { Trans, useLingui } from '@lingui/react/macro'
import {
  AudioLines,
  BookA,
  Highlighter,
  Languages,
  Lightbulb,
  MessagesSquare,
  NotebookPen,
  PenLine,
} from 'lucide-react'
import { type RefObject, useEffect, useState } from 'react'
import { QUOTE_MAX } from '~/client/features/ask/ask-client'
import type { LookupTarget } from '~/client/features/lookup/lookup-answers'
import type { PageRoot } from '~/client/features/reader/Page'
import { cn } from '~/client/lib/cn'
import { MAX_PASSAGE } from '~/shared/highlights/limits'
import { codePointCount } from '~/shared/lib/code-point-count'
import { contextFor } from '~/shared/lookup/context'
import { lookupTerm, selectionKind } from '~/shared/lookup/term'
import { readPage, spanOf } from './dom-text'

export interface Selected {
  start: number
  end: number
  text: string
}

interface Spot {
  quote: string
  lookup: LookupTarget | null
  passage: Selected | null
  path: string | null
  tooLong: boolean
  top: number
  left: number
  width: number
}

const BAR_H = 40
const GAP = 8

export function toolbarTop(
  rect: { top: number; bottom: number },
  { touch, viewportHeight, playerHeight }: { touch: boolean; viewportHeight: number; playerHeight: number },
): number {
  const above = rect.top - BAR_H - GAP
  const floor = viewportHeight - playerHeight - BAR_H - GAP
  if (!touch && above >= GAP) return above
  const below = rect.bottom + GAP
  if (below <= floor) return below
  return above >= GAP ? Math.min(above, floor) : floor
}

export function toolbarWidth(
  {
    passage,
    readAloud,
    lookup,
    write = false,
  }: { passage: boolean; readAloud: boolean; lookup: boolean; write?: boolean },
  viewportWidth: number,
) {
  let widest = 280
  if (passage) widest = readAloud ? 660 : 460
  if (lookup) widest += 110
  if (passage && write) widest += 90
  return Math.min(widest, viewportWidth - 2 * GAP)
}

const BLOCKS = 'p, li, blockquote, dd, dt, td, th, figcaption, h1, h2, h3, h4, h5, h6'

function sentenceOf(range: Range, root: HTMLElement, lang: string): string | null {
  const start = range.startContainer
  const block = (start.nodeType === Node.ELEMENT_NODE ? (start as Element) : start.parentElement)?.closest<HTMLElement>(
    BLOCKS,
  )
  if (!block || !root.contains(block)) return null
  /** Read as the page's text is, so a note shown in the text is no part of the sentence. */
  const page = readPage(block)
  const span = spanOf(page, range)
  return span && contextFor(page.text, span.start, span.end, lang)
}

/**
 * Where the toolbar and the look-up card point: the whole selection, or in vertical text the last of its lines, as there
 * the selection is often as tall as the page.
 */
function anchorOf(range: Range): DOMRect {
  const end = range.endContainer
  const element = end.nodeType === Node.ELEMENT_NODE ? (end as Element) : end.parentElement
  const isVertical = element !== null && getComputedStyle(element).writingMode.startsWith('vertical')
  const lines = isVertical ? [...range.getClientRects()].filter((box) => box.width > 0 && box.height > 0) : []
  return lines.at(-1) ?? range.getBoundingClientRect()
}

function inCode(range: Range): boolean {
  const node = range.commonAncestorContainer
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  return el?.closest('pre, code') != null
}

export function selectionIn(area: HTMLElement | null, selection: Selection | null): string | null {
  if (!area || !selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!area.contains(range.commonAncestorContainer)) return null
  const text = selection.toString().replace(/\s+/g, ' ').trim()
  return text ? [...text].slice(0, QUOTE_MAX).join('') : null
}

function spotFor(
  area: HTMLElement | null,
  selection: Selection | null,
  {
    rootOf,
    highlighting,
    canAsk,
    canReadAloud,
    canLookUp,
    canWrite,
    lang,
    touch,
  }: {
    rootOf: (node: Node) => PageRoot | null
    highlighting: boolean
    canAsk: boolean
    canReadAloud: boolean
    canLookUp: boolean
    canWrite: boolean
    lang: string
    touch: boolean
  },
): Spot | null {
  const quote = selectionIn(area, selection)
  if (!quote || !selection) return null
  const range = selection.getRangeAt(0)
  let passage: Selected | null = null
  let path: string | null = null
  const root = highlighting ? (rootOf(range.startContainer) ?? rootOf(range.endContainer)) : null
  if (root?.el.isConnected) {
    const page = readPage(root.el)
    const span = spanOf(page, range)
    if (span) {
      passage = { ...span, text: page.text.slice(span.start, span.end) }
      path = root.path
    }
  }
  const tooLong = passage !== null && codePointCount(passage.text) > MAX_PASSAGE
  const rect = anchorOf(range)
  const selectedText = selection.toString().trim()
  const kind = canLookUp && !inCode(range) ? selectionKind(selectedText) : null
  const lookup: LookupTarget | null = kind
    ? {
        kind,
        text: selectedText,
        term: kind === 'term' ? lookupTerm(selectedText) : null,
        context: kind === 'term' && passage && root ? sentenceOf(range, root.el, lang) : null,
        path: root?.path ?? null,
        rect,
      }
    : null
  if (!canAsk && !passage && !lookup) return null
  const width = toolbarWidth(
    { passage: passage !== null, readAloud: canReadAloud, lookup: lookup !== null, write: canWrite },
    window.innerWidth,
  )
  const left = Math.min(Math.max(GAP, rect.left + rect.width / 2 - width / 2), window.innerWidth - width - GAP)
  const playerHeight = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--player-h')) || 0
  const top = toolbarTop(rect, { touch, viewportHeight: window.innerHeight, playerHeight })
  return { quote, lookup, passage, path, tooLong, top, left, width }
}

export function SelectionToolbar({
  area,
  rootOf,
  highlighting,
  onAsk,
  onExplain,
  explainDisabled,
  onHighlight,
  onReadAloud,
  listensAt,
  onListen,
  lang,
  onLookUp,
  onWrite,
}: {
  area: RefObject<HTMLElement | null>
  rootOf: (node: Node) => PageRoot | null
  highlighting: boolean
  /** Left out where Ask can't run, such as offline: the toolbar then offers neither Ask nor Explain. */
  onAsk?: (quote: string) => void
  onExplain?: (quote: string) => void
  explainDisabled: boolean
  onHighlight: (passage: Selected, withNote: boolean, path: string) => void
  onReadAloud?: (start: number, path: string) => void
  /** Whether a page has narration from a read-along audiobook, so "Listen from here" takes read aloud's place. */
  listensAt?: (path: string) => boolean
  onListen?: (start: number, path: string) => void
  lang: string
  onLookUp?: (selection: LookupTarget) => void
  /** Opens a strip of paper below the block holding the selection's last character, which is just before `end`. */
  onWrite?: (end: number, path: string) => void
}) {
  const { t } = useLingui()
  const [spot, setSpot] = useState<Spot | null>(null)
  const canAsk = onAsk !== undefined
  const canReadAloud = onReadAloud !== undefined
  const canLookUp = onLookUp !== undefined
  const canWrite = onWrite !== undefined

  useEffect(() => {
    let timer = 0
    const touch = window.matchMedia('(pointer: coarse)').matches
    const place = () =>
      setSpot(
        spotFor(area.current, document.getSelection(), {
          rootOf,
          highlighting,
          canAsk,
          canReadAloud,
          canLookUp,
          canWrite,
          lang,
          touch,
        }),
      )
    const onChange = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(place, 120)
    }
    document.addEventListener('selectionchange', onChange)
    window.addEventListener('scroll', onChange, { passive: true, capture: true })
    window.addEventListener('resize', onChange)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('selectionchange', onChange)
      window.removeEventListener('scroll', onChange, { capture: true })
      window.removeEventListener('resize', onChange)
    }
  }, [area, rootOf, highlighting, canAsk, canReadAloud, canLookUp, canWrite, lang])

  if (!spot) return null
  const button =
    'inline-flex h-10 min-w-0 items-center justify-center gap-2 rounded-full px-3.5 max-[559px]:gap-1.5 max-[559px]:px-2.5 font-sans text-[13.5px] font-medium text-r-ink transition hover:bg-r-line/60 eink:hover:bg-transparent focus-visible:outline-2 focus-visible:outline-r-accent disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent'
  const keep = (e: React.MouseEvent) => e.preventDefault()
  const passage = spot.passage
  const path = spot.path ?? ''
  const tooLongTitle = spot.tooLong ? t`Select less than about a page to highlight it` : undefined
  return (
    <div
      data-chrome
      data-testid="selection-toolbar"
      style={{ top: spot.top, left: spot.left, maxWidth: spot.width }}
      className="fixed z-[60] flex items-center gap-0.5 rounded-full border border-r-line bg-r-paper p-0.5 shadow-[0_12px_30px_-12px_rgba(9,13,27,.45)] embed:hidden"
    >
      {passage && (
        <>
          <button
            type="button"
            onMouseDown={keep}
            disabled={spot.tooLong}
            title={tooLongTitle}
            data-testid="selection-highlight"
            onClick={() => {
              onHighlight(passage, false, path)
              setSpot(null)
            }}
            className={button}
          >
            <Highlighter className="size-4 shrink-0 text-r-accent" aria-hidden />
            {t`Highlight`}
          </button>
          <button
            type="button"
            onMouseDown={keep}
            disabled={spot.tooLong}
            title={tooLongTitle}
            data-testid="selection-note"
            onClick={() => {
              onHighlight(passage, true, path)
              setSpot(null)
            }}
            className={button}
          >
            <NotebookPen className="size-4 shrink-0 text-r-accent" aria-hidden />
            <span className="max-[419px]:sr-only">{t`Note`}</span>
          </button>
          {onWrite && (
            <button
              type="button"
              onMouseDown={keep}
              title={t`Write below this paragraph`}
              data-testid="selection-write"
              onClick={() => {
                onWrite(passage.end, path)
                setSpot(null)
              }}
              className={cn(button, 'max-[559px]:hidden')}
            >
              <PenLine className="size-4 shrink-0 text-r-accent" aria-hidden />
              <span className="max-[899px]:sr-only">{t`Write`}</span>
            </button>
          )}
        </>
      )}
      {onAsk && onExplain && (
        <>
          <button
            type="button"
            onMouseDown={keep}
            data-testid="selection-ask"
            onClick={() => {
              onAsk(spot.quote)
              setSpot(null)
            }}
            className={cn(button, 'whitespace-nowrap')}
          >
            <MessagesSquare className="size-4 shrink-0 text-r-accent" aria-hidden />
            <span>
              <Trans>
                Ask<span className="max-[559px]:sr-only"> about this</span>
              </Trans>
            </span>
          </button>
          <button
            type="button"
            onMouseDown={keep}
            disabled={explainDisabled}
            title={explainDisabled ? t`Wait for the current answer to finish` : t`Explain`}
            data-testid="selection-explain"
            onClick={() => {
              onExplain(spot.quote)
              setSpot(null)
            }}
            className={cn(button, 'whitespace-nowrap')}
          >
            <Lightbulb className="size-4 shrink-0 text-r-accent" aria-hidden />
            <span className="max-[419px]:sr-only">{t`Explain`}</span>
          </button>
        </>
      )}
      {spot.lookup && onLookUp && (
        <button
          type="button"
          onMouseDown={keep}
          data-testid={spot.lookup.kind === 'term' ? 'selection-look-up' : 'selection-translate'}
          onClick={() => {
            const selected = spot.lookup
            setSpot(null)
            if (selected) onLookUp(selected)
          }}
          className={cn(button, 'whitespace-nowrap')}
        >
          {spot.lookup.kind === 'term' ? (
            <BookA className="size-4 shrink-0 text-r-accent" aria-hidden />
          ) : (
            <Languages className="size-4 shrink-0 text-r-accent" aria-hidden />
          )}
          <span className="max-[419px]:sr-only">{spot.lookup.kind === 'term' ? t`Look up` : t`Translate`}</span>
        </button>
      )}
      {passage && onListen && listensAt?.(path) ? (
        <button
          type="button"
          onMouseDown={keep}
          title={t`Listen from here`}
          data-testid="selection-listen"
          onClick={() => {
            onListen(passage.start, path)
            setSpot(null)
          }}
          className={cn(button, 'whitespace-nowrap')}
        >
          <AudioLines className="size-4 shrink-0 text-r-accent" aria-hidden />
          <span className="max-[559px]:sr-only">{t`Listen from here`}</span>
        </button>
      ) : (
        passage &&
        onReadAloud && (
          <button
            type="button"
            onMouseDown={keep}
            title={t`Read aloud from here`}
            data-testid="selection-read-aloud"
            onClick={() => {
              onReadAloud(passage.start, path)
              setSpot(null)
            }}
            className={cn(button, 'whitespace-nowrap')}
          >
            <AudioLines className="size-4 shrink-0 text-r-accent" aria-hidden />
            <span className="max-[559px]:sr-only">{t`Read aloud from here`}</span>
          </button>
        )
      )}
    </div>
  )
}
