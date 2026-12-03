import { X } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useId, useRef } from 'react'
import { cn } from '~/client/lib/cn'

export type PanelTab = 'ask' | 'highlights'

const TABS: { tab: PanelTab; label: string }[] = [
  { tab: 'ask', label: 'Ask' },
  { tab: 'highlights', label: 'Highlights' },
]

/**
 * The repository page's side panel: Ask and Highlights as tabs, as the WAI-ARIA tabs pattern has them (arrow keys move
 * between the tabs). Both stay mounted, so an answer keeps streaming while the reader looks at their highlights.
 */
export function RepoPanel({
  tab,
  onTab,
  onClose,
  ask,
  highlights,
}: {
  tab: PanelTab
  onTab: (tab: PanelTab) => void
  onClose: () => void
  ask: ReactNode
  highlights: ReactNode
}) {
  const id = useId()
  const buttons = useRef(new Map<PanelTab, HTMLButtonElement>())
  const move = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const next = tab === 'ask' ? 'highlights' : 'ask'
    onTab(next)
    buttons.current.get(next)?.focus()
  }
  return (
    <div data-tone="default" className="flex h-full min-h-0 flex-col bg-surface text-ink">
      <div className="flex items-center gap-1 border-b border-line py-1.5 pr-2 pl-3">
        <div role="tablist" aria-label="Repository panel" className="flex flex-1 gap-1" onKeyDown={move}>
          {TABS.map(({ tab: each, label }) => (
            <button
              key={each}
              ref={(el) => {
                if (el) buttons.current.set(each, el)
              }}
              type="button"
              role="tab"
              id={`${id}-${each}`}
              aria-selected={tab === each}
              aria-controls={`${id}-${each}-panel`}
              tabIndex={tab === each ? 0 : -1}
              onClick={() => onTab(each)}
              data-testid={`repo-panel-tab-${each}`}
              className={cn(
                'inline-flex h-10 items-center rounded-lg px-3 text-[14px] font-semibold transition',
                tab === each ? 'bg-inset text-ink' : 'text-muted hover:text-ink',
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the panel"
          data-testid="repo-ask-close"
          className="grid size-11 shrink-0 place-items-center rounded-full text-muted transition hover:bg-panel hover:text-ink"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      {TABS.map(({ tab: each }) => (
        <div
          key={each}
          role="tabpanel"
          id={`${id}-${each}-panel`}
          aria-labelledby={`${id}-${each}`}
          hidden={tab !== each}
          className={cn('min-h-0 flex-1 flex-col', tab === each && 'flex')}
        >
          {each === 'ask' ? ask : highlights}
        </div>
      ))}
    </div>
  )
}
