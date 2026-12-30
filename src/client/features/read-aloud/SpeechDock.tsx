import { useLingui } from '@lingui/react/macro'
import { Link, useRouter, useRouterState } from '@tanstack/react-router'
import { KeyRound, LocateFixed, RotateCw, Smartphone, StepBack, StepForward, X } from 'lucide-react'
import { BookmarkMomentButton } from '~/client/features/player/BookmarkMomentButton'
import { HighlightSentenceButton } from '~/client/features/player/HighlightSentenceButton'
import { DockFrame, DockSummary, dockButton, PlayButton, SleepBadge } from '~/client/features/player/PlayerFrames'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import { pageLabelText } from '~/client/lib/page-label'
import type { Problem } from './controller'
import { isMemorySpeechKey } from './memory-speech'
import { keysSection, offersDeviceVoice, problemMessage } from './messages'
import { engineName } from './voices'

const wideButton =
  'inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-2.5 text-[14px] font-medium text-body transition hover:bg-panel hover:text-ink sm:border sm:border-line sm:px-3.5'

function DockProblemActions({
  problem,
  onUseDeviceVoice,
  onRetry,
}: {
  problem: Problem | null
  onUseDeviceVoice: () => void
  onRetry: () => void
}) {
  const { t } = useLingui()
  const section = keysSection(problem)
  return (
    <>
      {section && (
        <Link
          to="/account/api-keys"
          hash={section}
          className={dockButton}
          aria-label={t`API keys page`}
          data-testid="speech-api-keys"
        >
          <KeyRound className="size-5" aria-hidden />
        </Link>
      )}
      {offersDeviceVoice(problem) && (
        <button type="button" onClick={onUseDeviceVoice} className={wideButton} data-testid="speech-use-device-voice">
          <Smartphone className="size-5 sm:size-4" aria-hidden />
          <span className="max-sm:sr-only">{t`Use device voice`}</span>
        </button>
      )}
      {problem?.kind === 'load-failed' && (
        <button type="button" onClick={onRetry} className={dockButton} aria-label={t`Retry`} data-testid="speech-retry">
          <RotateCw className="size-5" aria-hidden />
        </button>
      )}
    </>
  )
}

export function SpeechDock() {
  const { t, i18n } = useLingui()
  const player = usePlayer()
  const { readAloud } = player
  const router = useRouter()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { book, page } = readAloud
  if (!book) return null
  const inBook = pathname.startsWith(`/read/${book.slug}/`)
  const showFollow = page !== null && (!readAloud.following || !inBook)
  const follow = () => {
    readAloud.setFollowing(true)
    const column = inBook && document.documentElement.getAttribute('data-reader-layout') === 'scroll'
    if (page) void router.navigate({ href: page.href, resetScroll: !column })
  }
  const message = readAloud.problem ? t(problemMessage(readAloud.problem, i18n.locale)) : null
  return (
    <DockFrame label={t`Read aloud`} ratio={readAloud.fraction}>
      <DockSummary
        onOpen={() => player.setExpanded(true)}
        cover={book}
        title={book.title}
        subtitle={
          message ??
          [page && pageLabelText(i18n, page.label), t(engineName(readAloud.voice))].filter(Boolean).join(' · ')
        }
      />
      <p role="status" className="sr-only" data-testid="speech-problem">
        {message}
      </p>
      <DockProblemActions
        problem={readAloud.problem}
        onUseDeviceVoice={readAloud.useDeviceVoice}
        onRetry={readAloud.retry}
      />
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={readAloud.prevSentence}
          aria-label={t`Previous sentence`}
          className={dockButton}
          data-testid="speech-previous-sentence"
        >
          <StepBack className="size-5" aria-hidden />
        </button>
        <PlayButton size="sm" playing={readAloud.status === 'playing'} onClick={readAloud.toggle} />
        <button
          type="button"
          onClick={readAloud.nextSentence}
          aria-label={t`Next sentence`}
          className={dockButton}
          data-testid="speech-next-sentence"
        >
          <StepForward className="size-5" aria-hidden />
        </button>
      </div>
      {!isMemorySpeechKey(book.slug) && (
        <>
          {/** A phone's dock has no room for both: there Bookmark is the sheet's, one tap away. */}
          <BookmarkMomentButton variant="dock" book={book.slug} className="max-sm:hidden" />
          <HighlightSentenceButton variant="dock" />
        </>
      )}
      {showFollow && (
        <button type="button" onClick={follow} className={wideButton} data-testid="speech-follow">
          <LocateFixed className="size-5 sm:size-4" aria-hidden />
          <span className="max-sm:sr-only">{t`Follow the voice`}</span>
        </button>
      )}
      <SleepBadge sleep={player.sleep} part="chapter" />
      <button
        type="button"
        onClick={readAloud.close}
        aria-label={t`Close player`}
        className={dockButton}
        data-testid="player-close"
      >
        <X className="size-5" />
      </button>
    </DockFrame>
  )
}
