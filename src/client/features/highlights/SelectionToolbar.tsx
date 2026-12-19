import { Trans, useLingui } from '@lingui/react/macro'
import {
  AudioLines,
  BookA,
  Highlighter,
  Languages,
  Lightbulb,
  type LucideIcon,
  MessagesSquare,
  NotebookPen,
  PenLine,
} from 'lucide-react'
import { type MouseEvent, type ReactNode, type RefObject, useEffect, useState } from 'react'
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

function elementOf(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
}

function sentenceOf(range: Range, root: HTMLElement, lang: string): string | null {
  const block = elementOf(range.startContainer)?.closest<HTMLElement>(BLOCKS)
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
  const element = elementOf(range.endContainer)
  const isVertical = element !== null && getComputedStyle(element).writingMode.startsWith('vertical')
  const lines = isVertical ? [...range.getClientRects()].filter((box) => box.width > 0 && box.height > 0) : []
  return lines.at(-1) ?? range.getBoundingClientRect()
}

function inCode(range: Range): boolean {
  return elementOf(range.commonAncestorContainer)?.closest('pre, code') != null
}

export function selectionIn(area: HTMLElement | null, selection: Selection | null): string | null {
  if (!area || !selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!area.contains(range.commonAncestorContainer)) return null
  const text = selection.toString().replace(/\s+/g, ' ').trim()
  return text ? [...text].slice(0, QUOTE_MAX).join('') : null
}

function passageFor(
  range: Range,
  rootOf: (node: Node) => PageRoot | null,
  highlighting: boolean,
): { root: PageRoot | null; passage: Selected | null; path: string | null } {
  const root = highlighting ? (rootOf(range.startContainer) ?? rootOf(range.endContainer)) : null
  if (!root?.el.isConnected) return { root, passage: null, path: null }
  const page = readPage(root.el)
  const span = spanOf(page, range)
  if (!span) return { root, passage: null, path: null }
  return { root, passage: { ...span, text: page.text.slice(span.start, span.end) }, path: root.path }
}

function lookupFor(
  selection: Selection,
  range: Range,
  rect: DOMRect,
  {
    canLookUp,
    passage,
    root,
    lang,
  }: { canLookUp: boolean; passage: Selected | null; root: PageRoot | null; lang: string },
): LookupTarget | null {
  const selectedText = selection.toString().trim()
  const kind = canLookUp && !inCode(range) ? selectionKind(selectedText) : null
  if (!kind) return null
  return {
    kind,
    text: selectedText,
    term: kind === 'term' ? lookupTerm(selectedText) : null,
    context: kind === 'term' && passage && root ? sentenceOf(range, root.el, lang) : null,
    path: root?.path ?? null,
    rect,
  }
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
  const { root, passage, path } = passageFor(range, rootOf, highlighting)
  const tooLong = passage !== null && codePointCount(passage.text) > MAX_PASSAGE
  const rect = anchorOf(range)
  const lookup = lookupFor(selection, range, rect, { canLookUp, passage, root, lang })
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

/** Tracks the current text selection's toolbar anchor across selectionchange, scroll, and resize events. */
function useSelectionSpot({
  area,
  rootOf,
  highlighting,
  canAsk,
  canReadAloud,
  canLookUp,
  canWrite,
  lang,
}: {
  area: RefObject<HTMLElement | null>
  rootOf: (node: Node) => PageRoot | null
  highlighting: boolean
  canAsk: boolean
  canReadAloud: boolean
  canLookUp: boolean
  canWrite: boolean
  lang: string
}) {
  const [spot, setSpot] = useState<Spot | null>(null)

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

  return [spot, setSpot] as const
}

const TOOLBAR_BUTTON =
  'inline-flex h-10 min-w-0 items-center justify-center gap-2 rounded-full px-3.5 max-[559px]:gap-1.5 max-[559px]:px-2.5 font-sans text-[13.5px] font-medium text-r-ink transition hover:bg-r-line/60 eink:hover:bg-transparent focus-visible:outline-2 focus-visible:outline-r-accent disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent'

/** Prevents mouse-down on a toolbar button from collapsing the active text selection before click runs. */
const keepSelection = (event: MouseEvent) => event.preventDefault()

function ToolbarButton({
  icon: Icon,
  testId,
  title,
  disabled,
  className,
  onClick,
  children,
}: {
  icon: LucideIcon
  testId: string
  title?: string
  disabled?: boolean
  className?: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onMouseDown={keepSelection}
      disabled={disabled}
      title={title}
      data-testid={testId}
      onClick={onClick}
      className={cn(TOOLBAR_BUTTON, className)}
    >
      <Icon className="size-4 shrink-0 text-r-accent" aria-hidden />
      {children}
    </button>
  )
}

function PassageActions({
  passage,
  path,
  tooLong,
  onHighlight,
  onWrite,
  onAct,
}: {
  passage: Selected
  path: string
  tooLong: boolean
  onHighlight: (passage: Selected, withNote: boolean, path: string) => void
  onWrite?: (end: number, path: string) => void
  onAct: (action: () => void) => () => void
}) {
  const { t } = useLingui()
  const tooLongTitle = tooLong ? t`Select less than about a page to highlight it` : undefined

  return (
    <>
      <ToolbarButton
        icon={Highlighter}
        disabled={tooLong}
        title={tooLongTitle}
        testId="selection-highlight"
        onClick={onAct(() => onHighlight(passage, false, path))}
      >
        {t`Highlight`}
      </ToolbarButton>
      <ToolbarButton
        icon={NotebookPen}
        disabled={tooLong}
        title={tooLongTitle}
        testId="selection-note"
        onClick={onAct(() => onHighlight(passage, true, path))}
      >
        <span className="max-[419px]:sr-only">{t`Note`}</span>
      </ToolbarButton>
      {onWrite && (
        <ToolbarButton
          icon={PenLine}
          title={t`Write below this paragraph`}
          testId="selection-write"
          onClick={onAct(() => onWrite(passage.end, path))}
          className="max-[559px]:hidden"
        >
          <span className="max-[899px]:sr-only">{t`Write`}</span>
        </ToolbarButton>
      )}
    </>
  )
}

function AskActions({
  quote,
  explainDisabled,
  onAsk,
  onExplain,
  onAct,
}: {
  quote: string
  explainDisabled: boolean
  onAsk: (quote: string) => void
  onExplain: (quote: string) => void
  onAct: (action: () => void) => () => void
}) {
  const { t } = useLingui()

  return (
    <>
      <ToolbarButton
        icon={MessagesSquare}
        testId="selection-ask"
        onClick={onAct(() => onAsk(quote))}
        className="whitespace-nowrap"
      >
        <span>
          <Trans>
            Ask<span className="max-[559px]:sr-only"> about this</span>
          </Trans>
        </span>
      </ToolbarButton>
      <ToolbarButton
        icon={Lightbulb}
        disabled={explainDisabled}
        title={explainDisabled ? t`Wait for the current answer to finish` : t`Explain`}
        testId="selection-explain"
        onClick={onAct(() => onExplain(quote))}
        className="whitespace-nowrap"
      >
        <span className="max-[419px]:sr-only">{t`Explain`}</span>
      </ToolbarButton>
    </>
  )
}

function AudioAction({
  passage,
  path,
  listensAt,
  onListen,
  onReadAloud,
  onAct,
}: {
  passage: Selected | null
  path: string
  listensAt?: (path: string) => boolean
  onListen?: (start: number, path: string) => void
  onReadAloud?: (start: number, path: string) => void
  onAct: (action: () => void) => () => void
}) {
  const { t } = useLingui()
  if (!passage) return null

  const listen = onListen && listensAt?.(path)
  if (!listen && !onReadAloud) return null

  const label = listen ? t`Listen from here` : t`Read aloud from here`
  const testId = listen ? 'selection-listen' : 'selection-read-aloud'
  const onClick = listen ? onAct(() => onListen(passage.start, path)) : onAct(() => onReadAloud?.(passage.start, path))

  return (
    <ToolbarButton icon={AudioLines} title={label} testId={testId} onClick={onClick} className="whitespace-nowrap">
      <span className="max-[559px]:sr-only">{label}</span>
    </ToolbarButton>
  )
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
  const [spot, setSpot] = useSelectionSpot({
    area,
    rootOf,
    highlighting,
    canAsk: onAsk !== undefined,
    canReadAloud: onReadAloud !== undefined,
    canLookUp: onLookUp !== undefined,
    canWrite: onWrite !== undefined,
    lang,
  })

  if (!spot) return null
  const passage = spot.passage
  const path = spot.path ?? ''
  const act = (action: () => void) => () => {
    action()
    setSpot(null)
  }

  return (
    <div
      data-chrome
      data-testid="selection-toolbar"
      style={{ top: spot.top, left: spot.left, maxWidth: spot.width }}
      className="fixed z-[60] flex items-center gap-0.5 rounded-full border border-r-line bg-r-paper p-0.5 shadow-[0_12px_30px_-12px_rgba(9,13,27,.45)] embed:hidden"
    >
      {passage && (
        <PassageActions
          passage={passage}
          path={path}
          tooLong={spot.tooLong}
          onHighlight={onHighlight}
          onWrite={onWrite}
          onAct={act}
        />
      )}
      {onAsk && onExplain && (
        <AskActions
          quote={spot.quote}
          explainDisabled={explainDisabled}
          onAsk={onAsk}
          onExplain={onExplain}
          onAct={act}
        />
      )}
      {spot.lookup && onLookUp && (
        <ToolbarButton
          icon={spot.lookup.kind === 'term' ? BookA : Languages}
          testId={spot.lookup.kind === 'term' ? 'selection-look-up' : 'selection-translate'}
          onClick={() => {
            const selected = spot.lookup
            setSpot(null)
            if (selected) onLookUp(selected)
          }}
          className="whitespace-nowrap"
        >
          <span className="max-[419px]:sr-only">{spot.lookup.kind === 'term' ? t`Look up` : t`Translate`}</span>
        </ToolbarButton>
      )}
      <AudioAction
        passage={passage}
        path={path}
        listensAt={listensAt}
        onListen={onListen}
        onReadAloud={onReadAloud}
        onAct={act}
      />
    </div>
  )
}
