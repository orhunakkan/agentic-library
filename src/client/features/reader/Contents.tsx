import { Drawer } from '@base-ui/react/drawer'
import { Tabs } from '@base-ui/react/tabs'
import { useLingui } from '@lingui/react/macro'
import { ArrowLeft, Bookmark, BookUser, ChevronsLeft, Highlighter, List, X } from 'lucide-react'
import { useReducedMotionConfig } from 'motion/react'
import { useEffect, useRef } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { cn } from '~/client/lib/cn'
import { pad2 } from '~/client/lib/format'
import type { ReaderView } from '~/shared/content/reader-view'
import { ReaderSearch } from './ReaderSearch'

export type TocTab = 'contents' | 'highlights' | 'bookmarks' | 'xray'

export function ContentsDrawer({
  view,
  open,
  onOpenChange,
  ...tabs
}: {
  view: ReaderView
  open: boolean
  onOpenChange: (open: boolean) => void
} & TabProps) {
  const { t } = useLingui()
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} swipeDirection="left">
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-[70] bg-black/35 backdrop-blur-[2px] transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Drawer.Viewport className="fixed inset-0 z-[71] pointer-events-none">
          <Drawer.Popup
            data-tone={view.book.tone}
            data-testid="contents-drawer"
            initialFocus={() => document.querySelector<HTMLElement>('[data-note-editor] textarea') ?? true}
            className="pointer-events-auto flex h-full w-[86%] max-w-[330px] flex-col bg-r-page text-r-ink shadow-2xl outline-none [transform:translateX(var(--drawer-swipe-movement-x))] transition-transform duration-300 ease-[cubic-bezier(.32,.72,0,1)] data-ending-style:[transform:translateX(-100%)] data-starting-style:[transform:translateX(-100%)]"
          >
            <Drawer.Title className="sr-only">{t`Contents`}</Drawer.Title>
            <TocPanel view={view} onClose={() => onOpenChange(false)} {...tabs} />
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

interface TabProps {
  tab: TocTab
  onTab: (tab: TocTab) => void
  highlights: React.ReactNode | null
  highlightCount: number
  bookmarks: React.ReactNode | null
  bookmarkCount: number
  /** The X-Ray tab, or null where it is hidden: offline, and in embedded readers. */
  xray: React.ReactNode | null
  /** Whether the reader is open from this device's copy, with no connection, so search reads only that copy. */
  offline?: boolean
}

const tabClass =
  'relative -mb-px flex min-h-14 flex-col items-center justify-center gap-1 border-b-2 border-transparent px-1 text-r-muted transition hover:text-r-ink data-[active]:border-r-accent data-[active]:text-r-ink'
/** The Highlights, X-Ray and Bookmarks tabs' panels, each a list that scrolls on its own. */
const panelClass = 'min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 outline-none'

function Segment({
  icon: Icon,
  label,
  tab,
  count = 0,
}: {
  icon: typeof List
  label: string
  tab: TocTab
  count?: number
}) {
  return (
    <>
      <Icon className="size-[18px]" aria-hidden />
      <span className="text-[12px] leading-4 font-semibold">{label}</span>{' '}
      {count > 0 && (
        <span
          data-testid="contents-tab-count"
          data-key={tab}
          className="absolute top-1.5 left-[calc(50%+3px)] min-w-[18px] rounded-full bg-r-accent px-1 text-center text-[10.5px] leading-4 font-semibold text-r-paper tabular"
        >
          {count}
        </span>
      )}
    </>
  )
}

export function TocPanel({
  view,
  onCollapse,
  onClose,
  tab: chosen,
  onTab,
  highlights,
  highlightCount,
  bookmarks,
  bookmarkCount,
  xray,
  offline,
}: { view: ReaderView; onCollapse?: () => void; onClose?: () => void } & TabProps) {
  const { t } = useLingui()
  const listRef = useRef<HTMLElement>(null)
  const tab = highlights === null || (chosen === 'xray' && xray === null) ? 'contents' : chosen

  /** At once when the device asks for reduced motion, or on an e-ink display, as the site's MotionConfig says. */
  const reduce = useReducedMotionConfig()
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-centre per page.
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const active =
      list.querySelector<HTMLElement>('[data-active-leaf="true"]') ??
      list.querySelector<HTMLElement>('[aria-current="page"]')
    if (!active) return
    const top = active.offsetTop - list.clientHeight / 2 + active.clientHeight / 2
    list.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' })
  }, [view.canonicalPath, tab])

  return (
    <>
      <div className="flex min-h-[57px] items-center justify-between gap-2 border-b border-r-line py-1.5 pr-3 pl-5">
        <AppLink
          href={view.book.href}
          data-testid="contents-book-link"
          className="inline-flex min-w-0 items-center gap-1.5 text-[13.5px] text-r-muted transition hover:text-r-ink"
        >
          <ArrowLeft className="size-4 shrink-0" aria-hidden />
          <span className="line-clamp-1">{view.book.title}</span>
        </AppLink>
        {onCollapse && (
          <button
            type="button"
            data-testid="contents-hide"
            onClick={onCollapse}
            aria-label={t`Hide contents panel`}
            title={t`Hide contents panel`}
            className="grid size-11 shrink-0 place-items-center rounded-full text-r-muted transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink eink:size-12"
          >
            <ChevronsLeft className="size-4" />
          </button>
        )}
        {onClose && (
          <button
            type="button"
            data-testid="contents-close"
            onClick={onClose}
            aria-label={t`Close`}
            className="grid size-11 shrink-0 place-items-center rounded-full transition hover:bg-r-line/60 eink:hover:bg-transparent eink:size-12"
          >
            <X className="size-5" />
          </button>
        )}
      </div>
      <Tabs.Root value={tab} onValueChange={(value) => onTab(value as TocTab)} className="flex min-h-0 flex-1 flex-col">
        {highlights === null ? (
          <p className="eyebrow px-5 pt-5 pb-2 text-r-muted">{t`Contents`}</p>
        ) : (
          <Tabs.List className={cn('mb-2 grid border-b border-r-line', xray === null ? 'grid-cols-3' : 'grid-cols-4')}>
            <Tabs.Tab value="contents" data-testid="contents-tab" data-key="contents" className={tabClass}>
              <Segment icon={List} label={t`Contents`} tab="contents" />
            </Tabs.Tab>
            <Tabs.Tab value="highlights" data-testid="contents-tab" data-key="highlights" className={tabClass}>
              <Segment icon={Highlighter} label={t`Highlights`} tab="highlights" count={highlightCount} />
            </Tabs.Tab>
            <Tabs.Tab value="bookmarks" data-testid="contents-tab" data-key="bookmarks" className={tabClass}>
              <Segment icon={Bookmark} label={t`Bookmarks`} tab="bookmarks" count={bookmarkCount} />
            </Tabs.Tab>
            {xray !== null && (
              <Tabs.Tab value="xray" data-testid="contents-tab" data-key="xray" className={tabClass}>
                <Segment icon={BookUser} label={t`X-Ray`} tab="xray" />
              </Tabs.Tab>
            )}
          </Tabs.List>
        )}
        <Tabs.Panel value="contents" className="flex min-h-0 flex-1 flex-col outline-none">
          <ReaderSearch slug={view.book.slug} paged={view.page.kind === 'paged'} offline={offline} onNavigate={onClose}>
            <nav
              ref={listRef}
              aria-label={t`Contents`}
              className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-6"
            >
              <ol>
                {view.toc.map((chapter, i) => {
                  const current = i === view.chapterIndex
                  return (
                    <li key={chapter.id}>
                      <AppLink
                        href={chapter.href}
                        data-testid="contents-chapter"
                        data-key={chapter.id}
                        preload={false}
                        aria-current={current ? 'page' : undefined}
                        className={cn(
                          'flex gap-3 rounded-r-md border-l-2 py-2 pr-2 pl-3 text-[14px] leading-snug transition',
                          current
                            ? 'border-r-accent bg-r-paper font-medium text-r-ink shadow-sm'
                            : 'border-transparent text-r-muted hover:text-r-ink',
                        )}
                      >
                        <span className="w-5 shrink-0 text-[12px] leading-[21px] tabular">{pad2(i + 1)}</span>
                        <span dir="auto">{chapter.title}</span>
                      </AppLink>
                      {current && chapter.children.length > 0 && (
                        <ol className="mt-1 mb-2 ml-8 border-l border-r-line">
                          {chapter.children.map((child) => (
                            <li key={child.id}>
                              <AppLink
                                href={child.href}
                                data-testid="contents-section"
                                data-key={child.id}
                                preload={false}
                                data-active-leaf={child.onPage}
                                className={cn(
                                  '-ml-px block border-l-2 py-1.5 pr-2 pl-3 text-[13px] leading-snug transition',
                                  child.onPage
                                    ? 'border-r-accent font-medium text-r-accent'
                                    : 'border-transparent text-r-muted hover:text-r-ink',
                                )}
                              >
                                {child.title}
                              </AppLink>
                            </li>
                          ))}
                        </ol>
                      )}
                    </li>
                  )
                })}
              </ol>
            </nav>
          </ReaderSearch>
        </Tabs.Panel>
        {highlights !== null && (
          <Tabs.Panel value="highlights" className={panelClass}>
            {highlights}
          </Tabs.Panel>
        )}
        {xray !== null && highlights !== null && (
          <Tabs.Panel value="xray" className={panelClass}>
            {xray}
          </Tabs.Panel>
        )}
        {bookmarks !== null && (
          <Tabs.Panel value="bookmarks" className={panelClass}>
            {bookmarks}
          </Tabs.Panel>
        )}
      </Tabs.Root>
      <div className="border-t border-r-line px-5 py-3.5 font-serif text-[14px] text-r-muted">
        <span className="line-clamp-1">{view.chapterTitle}</span>
      </div>
    </>
  )
}
