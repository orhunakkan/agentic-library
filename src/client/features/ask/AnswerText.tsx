import { PreviewCard } from '@base-ui/react/preview-card'
import { useLingui } from '@lingui/react/macro'
import { Fragment } from 'react'
import { AppLink, isPlainClick } from '~/client/components/AppLink'
import { pageLabelText } from '~/client/lib/page-label'
import type { ThreadCitation } from '~/shared/ask/thread'
import { type Block, type Inline, parseAnswer, readableCitation } from './answer-format'

/** What follows a citation: `onCite` when it says it did, such as by playing a time, and else its link. */
interface CiteHandlers {
  onNavigate?: () => void
  onCite?: (href: string) => boolean
}

function CitationChip({ citation, onNavigate, onCite }: { citation: ThreadCitation } & CiteHandlers) {
  const { t, i18n } = useLingui()
  const label = pageLabelText(i18n, citation.label)
  return (
    <PreviewCard.Root>
      <PreviewCard.Trigger
        delay={150}
        closeDelay={100}
        render={
          <AppLink
            href={citation.pageHref}
            preload={false}
            onClick={(event) => {
              /** A click that opens a new tab leaves this page, and Ask, as they are. */
              if (!isPlainClick(event)) return
              if (onCite?.(citation.pageHref)) event.preventDefault()
              else onNavigate?.()
            }}
            data-testid="ask-citation"
            data-key={citation.label}
            aria-label={t`Source: ${label}`}
            className="mx-0.5 inline-flex items-center rounded-full border border-r-line bg-r-page px-2 py-px align-baseline font-sans text-[11.5px] font-medium whitespace-nowrap text-r-accent no-underline transition hover:border-r-accent/60 focus-visible:outline-2 focus-visible:outline-r-accent"
          />
        }
      >
        {label}
      </PreviewCard.Trigger>
      <PreviewCard.Portal>
        <PreviewCard.Positioner side="top" sideOffset={8} collisionPadding={12} className="z-[100]">
          <PreviewCard.Popup
            data-testid="ask-citation-preview"
            className="max-w-[min(340px,calc(100vw-24px))] rounded-xl border border-r-line bg-r-paper px-3.5 py-2.5 font-serif text-[13.5px] leading-relaxed whitespace-pre-line text-r-ink shadow-[0_18px_40px_-18px_rgba(9,13,27,.45)] transition duration-100 data-ending-style:opacity-0 data-starting-style:opacity-0"
          >
            {readableCitation(citation.citedText)}
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  )
}

function Inlines({
  inlines,
  citations,
  onNavigate,
  onCite,
}: {
  inlines: Inline[]
  citations: readonly ThreadCitation[]
} & CiteHandlers) {
  return inlines.map((inline, i) => {
    const key = `${inline.kind}-${i}`
    switch (inline.kind) {
      case 'text':
        return <Fragment key={key}>{inline.text}</Fragment>
      case 'strong':
        return <strong key={key}>{inline.text}</strong>
      case 'code':
        return (
          <code
            key={key}
            className="rounded bg-r-line/50 px-1 py-px font-mono text-[0.9em] eink:bg-transparent eink:ring-1 eink:ring-r-ink"
          >
            {inline.text}
          </code>
        )
      case 'cite': {
        const citation = citations[inline.index]
        return citation ? <CitationChip key={key} citation={citation} onNavigate={onNavigate} onCite={onCite} /> : null
      }
    }
    return null
  })
}

function BlockView({
  block,
  citations,
  onNavigate,
  onCite,
}: {
  block: Block
  citations: readonly ThreadCitation[]
} & CiteHandlers) {
  if (block.kind === 'code') {
    return (
      <pre className="overflow-x-auto rounded-lg bg-r-line/40 eink:bg-transparent eink:ring-1 eink:ring-r-ink px-3 py-2.5 font-mono text-[12.5px] leading-relaxed">
        <code>{block.text}</code>
      </pre>
    )
  }
  if (block.kind === 'list') {
    const List = block.ordered ? 'ol' : 'ul'
    return (
      <List className={block.ordered ? 'list-decimal space-y-1 pl-5' : 'list-disc space-y-1 pl-5'}>
        {block.items.map((item, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: items have no identity beyond their place in the answer
          <li key={i}>
            <Inlines inlines={item} citations={citations} onNavigate={onNavigate} onCite={onCite} />
          </li>
        ))}
      </List>
    )
  }
  return (
    <p>
      <Inlines inlines={block.inlines} citations={citations} onNavigate={onNavigate} onCite={onCite} />
    </p>
  )
}

export function AnswerText({
  text,
  citations,
  onNavigate,
  onCite,
}: {
  text: string
  citations: readonly ThreadCitation[]
} & CiteHandlers) {
  return (
    <div className="space-y-2.5 text-[14.5px] leading-relaxed [overflow-wrap:anywhere]">
      {parseAnswer(text).map((block, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: blocks are re-parsed from the text on every render
        <BlockView key={i} block={block} citations={citations} onNavigate={onNavigate} onCite={onCite} />
      ))}
    </div>
  )
}
