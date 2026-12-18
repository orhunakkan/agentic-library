import type { MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { BookUp, Download, Layers, Minus, Plus } from 'lucide-react'
import { cn } from '~/client/lib/cn'
import {
  DEFAULT_PREFS,
  FONT_SIZES,
  LEADING_OPTIONS,
  type Leading,
  type ReaderTheme,
  THEME_NAMES,
  THEME_OPTIONS,
} from '../reader/prefs'
import { Chip, PreviewCard } from './previews'
import { BOOK_FILE, CHAPTER_COUNT, FLASHCARD, HIGHLIGHTS, label } from './sample'

/** Black on e-ink, where every highlight colour is white. */
const DOT = { yellow: 'bg-r-hl-yellow eink:bg-r-ink', pink: 'bg-r-hl-pink eink:bg-r-ink' } as const

/** The reader themes the settings card shows: three tiles in one row, however many themes the reader offers. */
const PREVIEW_THEMES: readonly ReaderTheme[] = ['light', 'sepia', 'dark']

/** The reader's spacing choices, named as its settings name them. */
const LEADING_NAMES: Record<Leading, MessageDescriptor> = {
  compact: msg`Compact`,
  normal: msg`Normal`,
  relaxed: msg`Relaxed`,
}

export function HighlightsPreview() {
  const { t } = useLingui()
  const count = HIGHLIGHTS.count
  return (
    <PreviewCard className="text-[14px]">
      <p className="font-display text-[16px] font-semibold text-ink">
        <Trans>
          Highlights <span className="ml-1 rounded-full bg-panel px-2 py-0.5 text-[12.5px] text-body">{count}</span>
        </Trans>
      </p>
      <ul className="mt-4 flex flex-col gap-4">
        {HIGHLIGHTS.items.map((highlight) => (
          <li key={highlight.passage.text} className="flex gap-3">
            <span className={cn('mt-1 w-1 shrink-0 self-stretch rounded-full', DOT[highlight.color])} />
            <div className="min-w-0">
              <p lang="en" className="line-clamp-3 font-serif text-[14.5px] leading-relaxed text-ink">
                {highlight.passage.text}
              </p>
              {highlight.note && <p className="mt-1.5 text-body">{t(highlight.note)}</p>}
              <p className="mt-2">
                <Chip accent>{t(label(highlight.passage))}</Chip>
              </p>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-5 rounded-xl bg-inset px-4 py-3">
        <p className="flex items-center justify-between gap-3 text-[12.5px] text-muted">
          <span className="flex items-center gap-1.5 font-semibold">
            <Layers className="size-3.5" />
            {t`Flashcard`}
          </span>
          {t`Due now`}
        </p>
        <p className="mt-2 font-medium text-ink">{t(FLASHCARD.question)}</p>
        <p className="mt-3 flex flex-wrap items-center gap-2">
          <Chip>{t`Show answer`}</Chip>
          <Chip accent>{t(label(FLASHCARD.source))}</Chip>
        </p>
      </div>
      <div className="mt-5 flex flex-wrap gap-2 border-t border-line-soft pt-4">
        <Chip>
          <Download className="size-3.5" />
          {t`Export as Markdown`}
        </Chip>
        <Chip>{t`All highlights`}</Chip>
      </div>
    </PreviewCard>
  )
}

export function ImportPreview() {
  const { t } = useLingui()
  const chapters = CHAPTER_COUNT
  return (
    <PreviewCard className="text-[14px]">
      <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line px-4 py-6 text-center">
        <BookUp className="size-6 text-hue-pink-ink" />
        <p className="font-semibold text-ink">{t`Drop a book here`}</p>
        <p className="text-[13px] text-muted">{t`EPUB, PDF, Markdown, M4B or MP3`}</p>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-inset px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium text-ink">{BOOK_FILE}</p>
          <p className="text-[13px] text-muted">
            {t(
              msg`${plural(chapters, { one: '# chapter found · ready to review', other: '# chapters found · ready to review' })}`,
            )}
          </p>
        </div>
        <span className="rounded-full bg-accent-fill px-3.5 py-2 text-[13px] font-semibold whitespace-nowrap text-on-accent">
          {t`Save to My shelf`}
        </span>
      </div>
    </PreviewCard>
  )
}

export function SettingsPreview() {
  const size = DEFAULT_PREFS.fontSize
  const { t } = useLingui()
  return (
    <PreviewCard className="flex flex-col gap-5 text-[13px]">
      <div className="grid grid-cols-3 gap-2">
        {THEME_OPTIONS.filter((theme) => PREVIEW_THEMES.includes(theme.value)).map((theme) => (
          <span
            key={theme.value}
            className={cn(
              'flex flex-col items-center gap-1 rounded-xl border px-2 py-3',
              theme.swatch,
              theme.value === 'dark' && 'ring-2 ring-accent ring-offset-2 ring-offset-surface',
            )}
          >
            <span className="font-serif text-[20px] leading-none">Aa</span>
            <span className="text-[12.5px] font-medium">{t(THEME_NAMES[theme.value])}</span>
          </span>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <span className="grid size-8 place-items-center rounded-full border border-line text-ink">
          <Minus className="size-3.5" />
        </span>
        <div className="flex flex-1 items-end justify-between">
          {FONT_SIZES.map((s) => (
            <span key={s} className={cn('rounded-full', s === size ? 'size-2.5 bg-accent' : 'size-1.5 bg-faint')} />
          ))}
        </div>
        <span className="grid size-8 place-items-center rounded-full border border-line text-ink">
          <Plus className="size-3.5" />
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {LEADING_OPTIONS.map((leading) => (
          <span
            key={leading.value}
            className={cn(
              'rounded-full border py-1.5 text-center font-medium',
              leading.value === DEFAULT_PREFS.leading
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-line text-body',
            )}
          >
            {t(LEADING_NAMES[leading.value])}
          </span>
        ))}
      </div>
    </PreviewCard>
  )
}
