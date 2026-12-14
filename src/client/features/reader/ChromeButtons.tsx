import { useLingui } from '@lingui/react/macro'
import { AudioLines, Headphones, type LucideIcon, MessagesSquare, Pause } from 'lucide-react'
import { cn } from '~/client/lib/cn'

const pillClass = (compact: boolean | undefined) =>
  cn(
    'shrink-0 items-center gap-2 text-r-ink transition embed:hidden',
    compact
      ? 'inline-grid size-11 place-items-center rounded-full hover:bg-r-line/60 eink:hover:bg-transparent eink:size-12'
      : 'inline-flex h-11 rounded-full border border-r-line bg-r-paper/90 eink:bg-r-paper px-3.5 text-[13.5px] shadow-sm backdrop-blur hover:border-r-accent/50 eink:h-12',
  )

export function AskButton({
  onClick,
  expanded,
  compact,
  ref,
}: {
  onClick: () => void
  expanded: boolean
  compact?: boolean
  ref?: React.Ref<HTMLButtonElement>
}) {
  const { t } = useLingui()
  return (
    <button
      ref={ref}
      type="button"
      data-testid="reader-ask"
      onClick={onClick}
      aria-expanded={expanded}
      aria-label={compact ? t`Ask this book` : undefined}
      title={t`Ask this book`}
      className={cn(pillClass(compact), !compact && 'aria-expanded:border-r-accent/60')}
    >
      <MessagesSquare className="size-[18px]" aria-hidden />
      {!compact && <span>{t`Ask`}</span>}
    </button>
  )
}

/** What a press on a play button does, and whether the button shows its icon alone. */
interface PlayProps {
  onClick: () => void
  compact?: boolean
}

export function ReadAloudButton({ reading, ...play }: PlayProps & { reading: boolean }) {
  const { t } = useLingui()
  return (
    <PlayPill
      testId="reader-read-aloud"
      label={reading ? t`Pause reading` : t`Read aloud`}
      icon={reading ? Pause : AudioLines}
      {...play}
    />
  )
}

/** Plays the recording of the chapter on the page: the book's own, or a paired audiobook's. */
export function ListenButton({ listening, ...play }: PlayProps & { listening: boolean }) {
  const { t } = useLingui()
  return (
    <PlayPill
      testId="reader-listen"
      label={listening ? t`Pause listening` : t`Listen`}
      icon={listening ? Pause : Headphones}
      {...play}
    />
  )
}

/** A pill that plays or pauses: its label shows beside the icon, or is the button's name alone when `compact`. */
function PlayPill({
  testId,
  label,
  icon: Icon,
  onClick,
  compact,
}: PlayProps & { testId: string; label: string; icon: LucideIcon }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      aria-label={compact ? label : undefined}
      title={label}
      className={pillClass(compact)}
    >
      <Icon className="size-[18px]" aria-hidden />
      {!compact && <span>{label}</span>}
    </button>
  )
}

export function IconButton({
  label,
  title,
  onClick,
  children,
  expanded,
  bordered,
  dot,
  'data-testid': testId,
}: {
  label: string
  title?: string
  onClick: () => void
  children: React.ReactNode
  expanded?: boolean
  bordered?: boolean
  /** A dot in the corner, when there is something to see; say so in `label` too. */
  dot?: boolean
  'data-testid': string
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      title={title ?? label}
      aria-expanded={expanded}
      aria-haspopup={expanded === undefined ? undefined : 'dialog'}
      onClick={onClick}
      className={cn(
        'relative grid size-11 shrink-0 place-items-center rounded-full text-r-ink transition eink:size-12',
        bordered
          ? 'border border-r-line bg-r-paper/90 eink:bg-r-paper shadow-sm backdrop-blur hover:border-r-accent/50'
          : 'hover:bg-r-line/60 eink:hover:bg-transparent',
      )}
    >
      {children}
      {dot && (
        <span
          className="absolute top-2 right-2 size-2 rounded-full bg-r-accent ring-2 ring-r-paper"
          data-testid={`${testId}-dot`}
          aria-hidden
        />
      )}
    </button>
  )
}
