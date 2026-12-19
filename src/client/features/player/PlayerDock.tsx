import { useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { RotateCcw, RotateCw, SkipBack, SkipForward, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { SpeechDock } from '~/client/features/read-aloud/SpeechDock'
import { SpeechSheet } from '~/client/features/read-aloud/SpeechSheet'
import { formatClock, lengthText } from '~/client/lib/format'
import { BookmarkMomentButton } from './BookmarkMomentButton'
import { ChaptersMenu } from './ChaptersMenu'
import { HighlightSentenceButton } from './HighlightSentenceButton'
import { ListeningBookmarks } from './ListeningBookmarks'
import { PlayerAsk, PlayerAskButton, useAskSheet } from './PlayerAsk'
import {
  DockFrame,
  DockSummary,
  dockButton,
  PlayButton,
  ProgressSlider,
  pill,
  roundButton,
  SheetFrame,
  SheetSettings,
  SheetTitle,
  SleepBadge,
} from './PlayerFrames'
import { usePlayer } from './PlayerProvider'
import { readHref, readLabel } from './read-link'
import { SleepMenu } from './SleepMenu'
import { SpeedMenu } from './SpeedMenu'

export function PlayerDock() {
  const player = usePlayer()
  const { expanded } = player
  const { source } = player.now
  const [askOpen, setAskOpen] = useState(false)
  const askOpener = useRef<HTMLButtonElement | null>(null)
  const audiobook = source === 'audiobook' ? player.now.book.slug : null
  // biome-ignore lint/correctness/useExhaustiveDependencies: another book, or none, closes the last one's Ask
  useEffect(() => setAskOpen(false), [audiobook])
  const closeAsk = () => setAskOpen(false)
  const askSheet = useAskSheet(askOpen, closeAsk)
  const askLoading = askOpen && askSheet === null
  const openAsk = (button: HTMLButtonElement) => {
    askOpener.current = button
    setAskOpen(true)
  }
  return (
    <>
      <AnimatePresence>
        {source === 'audiobook' && !expanded && <AudioDock key="audiobook" onAsk={openAsk} askLoading={askLoading} />}
        {source === 'read-aloud' && !expanded && <SpeechDock key="read-aloud" />}
      </AnimatePresence>
      <AnimatePresence>
        {source === 'audiobook' && expanded && (
          <ExpandedPlayer key="audiobook-sheet" onAsk={openAsk} asking={askOpen} askLoading={askLoading} />
        )}
        {source === 'read-aloud' && expanded && <SpeechSheet key="read-aloud-sheet" />}
      </AnimatePresence>
      <PlayerAsk Sheet={askSheet} open={askOpen && audiobook !== null} opener={askOpener} onClose={closeAsk} />
    </>
  )
}

/** Opens Ask over the player, from the button given. */
type OnAsk = (button: HTMLButtonElement) => void

function AudioDock({ onAsk, askLoading }: { onAsk: OnAsk; askLoading: boolean }) {
  const { t } = useLingui()
  const player = usePlayer()
  const { current, book } = player
  if (!current || !book) return null
  const { number } = current
  const bookTitle = book.title
  const ratio = player.durationMs > 0 ? Math.min(1, player.positionMs / player.durationMs) : 0
  return (
    <DockFrame label={t`Audio player`} ratio={ratio}>
      <DockSummary
        onOpen={() => player.setExpanded(true)}
        cover={book}
        title={current.title}
        subtitle={t`Chapter ${number} · ${bookTitle}`}
      />
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => player.skip(-15_000)}
          aria-label={t`Back 15 seconds`}
          className={dockButton}
          data-testid="player-back"
        >
          <RotateCcw className="size-5" aria-hidden />
        </button>
        <PlayButton size="sm" playing={player.playing} onClick={player.toggle} />
        <button
          type="button"
          onClick={() => player.skip(15_000)}
          aria-label={t`Forward 15 seconds`}
          className={dockButton}
          data-testid="player-forward"
        >
          <RotateCw className="size-5" aria-hidden />
        </button>
      </div>
      <BookmarkMomentButton variant="dock" book={book.slug} />
      <HighlightSentenceButton variant="dock" className="max-sm:hidden" />
      <PlayerAskButton variant="dock" className="max-sm:hidden" loading={askLoading} onOpen={onAsk} />
      <SleepBadge sleep={player.sleep} part="episode" />
      <span
        className="hidden min-w-[96px] text-right text-[13px] text-subtle tabular sm:block"
        data-testid="player-time"
      >
        {formatClock(player.positionMs)} / {formatClock(player.durationMs)}
      </span>
      <button
        type="button"
        onClick={player.close}
        aria-label={t`Close player`}
        className={dockButton}
        data-testid="player-close"
      >
        <X className="size-5" />
      </button>
    </DockFrame>
  )
}

function AudiobookTransport({
  playing,
  hasPrev,
  hasNext,
  onPrev,
  onSkip,
  onToggle,
  onNext,
}: {
  playing: boolean
  hasPrev: boolean
  hasNext: boolean
  onPrev: () => void
  onSkip: (deltaMs: number) => void
  onToggle: () => void
  onNext: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="mt-6 flex items-center gap-3 max-[359px]:flex-wrap max-[359px]:justify-center sm:gap-5">
      <button
        type="button"
        onClick={onPrev}
        disabled={!hasPrev}
        aria-label={t`Previous`}
        className={roundButton}
        data-testid="player-previous"
      >
        <SkipBack className="size-5" fill="currentColor" />
      </button>
      <button
        type="button"
        onClick={() => onSkip(-15_000)}
        className={pill}
        aria-label={t`Back 15s`}
        data-testid="player-back"
      >
        <RotateCcw className="size-4" aria-hidden />
        {t`15s`}
      </button>
      <PlayButton size="lg" playing={playing} onClick={onToggle} />
      <button
        type="button"
        onClick={() => onSkip(15_000)}
        className={pill}
        aria-label={t`Forward 15s`}
        data-testid="player-forward"
      >
        {t`15s`}
        <RotateCw className="size-4" aria-hidden />
      </button>
      <button
        type="button"
        onClick={onNext}
        disabled={!hasNext}
        aria-label={t`Next`}
        className={roundButton}
        data-testid="player-next"
      >
        <SkipForward className="size-5" fill="currentColor" />
      </button>
    </div>
  )
}

function ExpandedPlayer({ onAsk, asking, askLoading }: { onAsk: OnAsk; asking: boolean; askLoading: boolean }) {
  const { t, i18n } = useLingui()
  const player = usePlayer()
  const router = useRouter()
  const { current, book } = player
  if (!current || !book) return null
  const open = (href: string) => {
    player.setExpanded(false)
    void router.navigate({ href })
  }
  const { pageHref } = current
  /** The saved place is read when the button is pressed, so a page read since the sheet opened counts. */
  const goToPage = pageHref ? () => open(readHref(pageHref)) : undefined
  const goToLabel = pageHref ? t(readLabel(pageHref, book.slug)) : undefined
  const { number } = current
  const position = formatClock(player.positionMs)
  const duration = formatClock(player.durationMs)

  return (
    <SheetFrame cover={book} onClose={player.close} onToggle={player.toggle} covered={asking && !askLoading}>
      <p className="eyebrow text-accent" data-testid="player-chapter-number">
        {t`Chapter ${number}`}
      </p>
      <SheetTitle onClick={goToPage ?? (() => open(book.href))}>{current.title}</SheetTitle>
      <p className="mt-3 text-[15px] text-muted tabular" data-testid="player-duration">
        {lengthText(i18n, current.durationMs)}
      </p>

      <ProgressSlider
        value={player.positionMs}
        max={player.durationMs}
        step={1000}
        valueText={t`${position} of ${duration}`}
        onChange={player.seek}
      />
      <div className="mt-2 flex justify-between text-[13px] text-muted tabular">
        <span data-testid="player-elapsed">{formatClock(player.positionMs)}</span>
        <span data-testid="player-remaining">
          {formatClock(Math.max(0, player.durationMs - player.positionMs), { remaining: true })}
        </span>
      </div>

      <AudiobookTransport
        playing={player.playing}
        hasPrev={player.hasPrev}
        hasNext={player.hasNext}
        onPrev={player.prev}
        onSkip={player.skip}
        onToggle={player.toggle}
        onNext={player.next}
      />

      <SheetSettings onGoToPage={goToPage} goToLabel={goToLabel}>
        <ChaptersMenu />
        <SpeedMenu speed={player.speed} onChange={player.setSpeed} />
        <SleepMenu part="episode" />
        <BookmarkMomentButton variant="sheet" book={book.slug} />
        <HighlightSentenceButton variant="sheet" />
        <PlayerAskButton variant="sheet" loading={askLoading} onOpen={onAsk} />
      </SheetSettings>
      <ListeningBookmarks book={book.slug} />
    </SheetFrame>
  )
}
