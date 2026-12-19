import { useLingui } from '@lingui/react/macro'
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '~/client/components/Toast'
import { QUOTE_MAX } from '~/client/features/ask/ask-client'
import { readPage } from '~/client/features/highlights/dom-text'
import { HighlightPopover } from '~/client/features/highlights/HighlightPopover'
import { clearPaint, hitTest, paintPages } from '~/client/features/highlights/paint'
import { type Selected, SelectionToolbar } from '~/client/features/highlights/SelectionToolbar'
import type { RepoView } from '~/shared/github-repos/contract'
import { newRepoHighlight, type Placed, placeInFile } from './repo-highlight-list'
import type { RepoHighlights } from './use-repo-highlights'

/** The file on the page: its path, and whether its Markdown preview shows, the only view highlights are made in. */
export interface MarkedFile {
  path: string
  preview: boolean
}

/** The root `readPage` reads a Markdown preview from: MdView's, whose text is the file's `mdText`. */
export const previewRootIn = (body: HTMLElement | null) =>
  body?.querySelector<HTMLElement>('[data-testid="repo-file"] .repo-md') ?? null

const previewRootOf = (body: RefObject<HTMLDivElement | null>, preview: string | null) =>
  preview ? previewRootIn(body.current) : null

/** Where a painted highlight's first line is, for its popover. */
function paintedRect(ranges: readonly { key: string; range: Range }[], key: string): DOMRect | null {
  return ranges.find((r) => r.key === key)?.range.getClientRects()[0] ?? null
}

/** Paints placed highlights onto the Markdown preview, repaints on DOM mutations, and opens the popover on tap. */
function usePaintedRepoHighlights({
  body,
  preview,
  items,
  popoverKey,
  onPlaced,
  onOpenPopover,
}: {
  body: RefObject<HTMLDivElement | null>
  preview: string | null
  items: RepoHighlights['items']
  popoverKey: string | null
  onPlaced: (placed: ReadonlyMap<string, Placed>) => void
  onOpenPopover: (popover: { key: string; rect: DOMRect }) => void
}) {
  const ranges = useRef<{ key: string; range: Range }[]>([])
  const placedNow = useRef<ReadonlyMap<string, Placed>>(new Map())
  const [drawn, setDrawn] = useState(0)

  /** A re-render of the preview, such as its pictures shown, replaces the nodes the painted ranges were in. */
  useEffect(() => {
    const root = previewRootOf(body, preview)
    if (!root) return
    const observer = new MutationObserver(() => setDrawn((n) => n + 1))
    observer.observe(root, { childList: true, subtree: true, characterData: true })
    return () => observer.disconnect()
  }, [body, preview])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `drawn` is how a re-rendered preview asks to be painted again.
  useEffect(() => {
    const root = previewRootOf(body, preview)
    if (!root || !preview) {
      ranges.current = []
      placedNow.current = new Map()
      clearPaint()
      return
    }
    const page = readPage(root)
    const placed = placeInFile(items, preview, page.text)
    placedNow.current = placed
    onPlaced(placed)
    const paintable = items.flatMap((item) => {
      const place = placed.get(item.key)
      return place ? [{ ...item, place }] : []
    })
    ranges.current = paintPages([{ page, items: paintable }], popoverKey, null)
  }, [body, preview, items, popoverKey, drawn, onPlaced])
  useEffect(() => clearPaint, [])

  useEffect(() => {
    const area = body.current
    if (!area) return
    const onClick = (event: MouseEvent) => {
      if (document.getSelection()?.isCollapsed === false) return
      if ((event.target as HTMLElement).closest?.('a, button, input, textarea')) return
      const key = hitTest(ranges.current, event.clientX, event.clientY)
      const rect = key && paintedRect(ranges.current, key)
      if (key && rect) onOpenPopover({ key, rect })
    }
    area.addEventListener('click', onClick)
    return () => area.removeEventListener('click', onClick)
  }, [body, onOpenPopover])

  return { ranges, placedNow }
}

interface RepoMarksProps {
  repo: RepoView
  body: RefObject<HTMLDivElement | null>
  file: MarkedFile | null
  highlights: RepoHighlights
  onAsk: (quote: string) => void
  onExplain: (quote: string) => void
  onNote: (key: string) => void
  onPlaced: (placed: ReadonlyMap<string, Placed>) => void
  /** Reads the preview aloud from an offset in its text; left out where read aloud can't run. */
  onReadAloud?: (offset: number) => void
}

/**
 * The selection toolbar over a file's body, and, on a Markdown preview, the reader's highlights in it: placed by
 * their text in the preview as it shows now, painted, and opened in a popover by a tap. `onPlaced` hears where each of
 * the file's highlights is now, or that it isn't there, for the Highlights tab.
 */
export function RepoMarks({
  repo,
  body,
  file,
  highlights,
  onAsk,
  onExplain,
  onNote,
  onPlaced,
  onReadAloud,
}: RepoMarksProps) {
  const { t } = useLingui()
  const toast = useToast()
  const [popover, setPopover] = useState<{ key: string; rect: DOMRect } | null>(null)
  /** The highlight whose note opens once the popover has closed, so the note box keeps the focus it takes. */
  const noteNext = useRef<string | null>(null)
  const preview = file?.preview ? file.path : null
  const { items, list } = highlights
  const { ranges, placedNow } = usePaintedRepoHighlights({
    body,
    preview,
    items,
    popoverKey: popover?.key ?? null,
    onPlaced,
    onOpenPopover: setPopover,
  })

  const rootOf = useCallback(
    (node: Node) => {
      const root = previewRootOf(body, preview)
      if (root?.contains(node) && preview) return { el: root, path: preview }
      return body.current?.contains(node) ? { el: body.current, path: file?.path ?? '' } : null
    },
    [body, preview, file?.path],
  )

  const highlight = (passage: Selected, withNote: boolean) => {
    document.getSelection()?.removeAllRanges()
    const root = previewRootOf(body, preview)
    if (!root || !preview) return
    const twin = [...placedNow.current].find(([, at]) => at?.start === passage.start && at.end === passage.end)?.[0]
    if (twin) {
      if (withNote) onNote(twin)
      else {
        const rect = paintedRect(ranges.current, twin)
        if (rect) setPopover({ key: twin, rect })
      }
      return
    }
    const text = readPage(root).text
    const key = list.create(newRepoHighlight(preview, repo.commit, text, passage.start, passage.end))
    if (withNote) onNote(key)
    else toast(t`Highlighted`)
  }

  const item = (popover && items.find((h) => h.key === popover.key)) || null
  const quote = () => (item ? [...item.text.replace(/\s+/g, ' ')].slice(0, QUOTE_MAX).join('') : null)
  const fromPopover = (act: (quote: string) => void) => () => {
    const text = quote()
    setPopover(null)
    if (text) act(text)
  }

  const copyPassage = async () => {
    const text = item?.text ?? ''
    setPopover(null)
    try {
      await navigator.clipboard.writeText(text)
      toast(t`Copied`)
    } catch {
      toast(t`Couldn’t copy the passage`)
    }
  }

  return (
    <>
      <SelectionToolbar
        area={body}
        rootOf={rootOf}
        highlighting={preview !== null && highlights.state === 'ready'}
        onAsk={onAsk}
        onExplain={onExplain}
        explainDisabled={false}
        onHighlight={highlight}
        onReadAloud={onReadAloud}
        lang="en"
      />
      <HighlightPopover
        item={item}
        rect={popover?.rect ?? null}
        tone="default"
        onClose={() => setPopover(null)}
        onColor={(color) => item && list.recolor(item.key, color)}
        onNote={() => {
          noteNext.current = item?.key ?? null
          setPopover(null)
        }}
        onAsk={fromPopover(onAsk)}
        onExplain={fromPopover(onExplain)}
        explainDisabled={false}
        onCopy={copyPassage}
        onDelete={() => {
          setPopover(null)
          if (item) void list.remove(item.key)
        }}
        onClosed={() => {
          const key = noteNext.current
          noteNext.current = null
          if (key) onNote(key)
        }}
      />
    </>
  )
}
