import { useLingui } from '@lingui/react/macro'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { cn } from '~/client/lib/cn'
import type { Block, Footnote, Inline } from '~/shared/content/schema'

interface Props {
  blocks: Block[]
  footnotes: Footnote[]
  onFootnote: (id: string) => void
  highlightRoot?: React.Ref<HTMLDivElement>
}

interface GlossTooltip {
  key: string
  meaning: string
  left: number
  top: number
}

function useGlossTooltip(blocks: Block[], rootRef: React.RefObject<HTMLDivElement | null>) {
  const [open, setOpen] = useState<GlossTooltip | null>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest?.('[data-gloss]')) setOpen(null)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(null)
    }
    const onResize = () => setOpen(null)
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [open])

  // biome-ignore lint/correctness/useExhaustiveDependencies: blocks identity changes per page.
  useEffect(() => setOpen(null), [blocks])

  const showGloss = (key: string, meaning: string, target: HTMLElement) => {
    if (open?.key === key) {
      setOpen(null)
      return
    }
    const root = rootRef.current
    if (!root) return
    /**
     * In two columns the page is split across them, so the meaning is placed in the columns' flow, which it is then
     * positioned in, as the flow scrolls: across the spread shown, below the word in whichever column it is.
     */
    const flow = root.closest<HTMLElement>('.reader-spread')
    const box = (flow ?? root).getBoundingClientRect()
    const scrolled = flow?.scrollLeft ?? 0
    const rect = target.getBoundingClientRect()
    const width = Math.min(280, box.width)
    const center = rect.left + rect.width / 2 - box.left
    setOpen({
      key,
      meaning,
      left: scrolled + Math.max(0, Math.min(box.width - width, center - width / 2)),
      top: rect.bottom - box.top + 8,
    })
  }

  return { open, showGloss }
}

interface InlineRenderContext {
  openGlossKey: string | null
  tipId: string
  footnoteLabel: (mark: string) => string
  onFootnote: (id: string) => void
  onShowGloss: (key: string, meaning: string, target: HTMLElement) => void
}

function renderInline(inline: Inline, key: string, context: InlineRenderContext): ReactNode {
  if (inline.type === 'arabic') {
    return (
      <span key={key} lang="ar" dir="rtl" className="arabic">
        {inline.text}
      </span>
    )
  }
  if (inline.type === 'footnoteRef') {
    return (
      <button
        key={key}
        type="button"
        data-highlight-skip
        data-testid="reader-footnote-ref"
        data-key={inline.refId}
        onClick={() => context.onFootnote(inline.refId)}
        aria-label={context.footnoteLabel(inline.text)}
        className="mx-0.5 inline-grid min-w-[1.35em] -translate-y-[0.45em] place-items-center rounded-[5px] bg-r-accent/12 px-1 align-baseline font-sans text-[0.62em] leading-[1.5] font-semibold text-r-accent transition hover:bg-r-accent hover:text-r-paper eink:bg-r-paper eink:ring-1 eink:ring-r-ink"
      >
        {inline.text}
      </button>
    )
  }
  let node: ReactNode = inline.text
  if (inline.italic) node = <em>{node}</em>
  if (inline.bold) node = <strong>{node}</strong>
  if (inline.gloss) {
    const meaning = inline.gloss
    return (
      <button
        key={key}
        type="button"
        data-gloss
        data-testid="reader-gloss"
        data-key={key}
        aria-expanded={context.openGlossKey === key}
        aria-describedby={context.openGlossKey === key ? context.tipId : undefined}
        onClick={(event) => context.onShowGloss(key, meaning, event.currentTarget)}
        className="gloss inline p-0 text-inherit [font:inherit]"
      >
        {node}
      </button>
    )
  }
  return <span key={key}>{node}</span>
}

function PageFootnotes({ footnotes, onFootnote }: { footnotes: Footnote[]; onFootnote: (id: string) => void }) {
  const { t } = useLingui()
  const footnotesId = useId()
  return (
    <aside aria-labelledby={footnotesId} className="mt-10 border-t border-r-line pt-5">
      <h2 id={footnotesId} className="eyebrow mb-3 font-sans text-r-muted">
        {t`Footnotes`}
      </h2>
      <ol className="space-y-1.5 font-sans text-[14px] leading-snug text-r-muted">
        {footnotes.map((footnote, i) => (
          <li key={footnote.id}>
            <button
              type="button"
              data-testid="reader-footnote"
              data-key={footnote.id}
              onClick={() => onFootnote(footnote.id)}
              className="flex gap-2 text-left transition hover:text-r-ink"
            >
              <span className="font-semibold text-r-accent">{i + 1}.</span>
              <span className="line-clamp-2">{footnote.content.map((c) => c.text).join('')}</span>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  )
}

export function PagedContent({ blocks, footnotes, onFootnote, highlightRoot }: Props) {
  const { t } = useLingui()
  const rootRef = useRef<HTMLDivElement>(null)
  const tipId = useId()
  const { open, showGloss } = useGlossTooltip(blocks, rootRef)
  const inlineContext: InlineRenderContext = {
    openGlossKey: open?.key ?? null,
    tipId,
    footnoteLabel: (mark) => t`Footnote ${mark}`,
    onFootnote,
    onShowGloss: showGloss,
  }

  return (
    <div ref={rootRef} className="relative [.reader-spread_&]:static">
      <div ref={highlightRoot} data-highlight-root={highlightRoot ? '' : undefined}>
        {blocks.map((block) => {
          const children = block.content.map((inline, i) => renderInline(inline, `${block.id}:${i}`, inlineContext))
          if (block.type === 'heading') {
            const shallow = (block.depth ?? 2) <= 2
            const Tag = shallow ? 'h2' : 'h3'
            return (
              <Tag key={block.id} className={shallow ? 'text-[1.12em]' : 'text-[1em]'}>
                {children}
              </Tag>
            )
          }
          const onlyArabic = block.content.length > 0 && block.content.every((inline) => inline.type === 'arabic')
          return (
            <p
              key={block.id}
              className={cn(block.alignment === 'center' && 'center', onlyArabic && 'my-6 text-center')}
            >
              {children}
            </p>
          )
        })}
      </div>

      {open && (
        <div
          id={tipId}
          role="tooltip"
          data-testid="reader-gloss-meaning"
          className="absolute z-20 w-[min(280px,100%)] animate-[fade-in_150ms_ease-out] rounded-lg border border-r-line bg-r-paper px-4 py-3 font-reader text-[15px] leading-snug text-r-ink shadow-[0_18px_40px_-14px_rgba(18,28,58,.35)]"
          style={{ left: open.left, top: open.top }}
        >
          {open.meaning}
        </div>
      )}

      {footnotes.length > 0 && <PageFootnotes footnotes={footnotes} onFootnote={onFootnote} />}
    </div>
  )
}

export function FootnoteBody({ footnote }: { footnote: Footnote }) {
  return (
    <PagedContent
      blocks={[{ id: `${footnote.id}-body`, type: 'paragraph', alignment: 'justify', content: footnote.content }]}
      footnotes={[]}
      onFootnote={() => {}}
    />
  )
}
