import { useLingui } from '@lingui/react/macro'
import { Link, useRouter } from '@tanstack/react-router'
import { RotateCw, SkipBack, SkipForward, StepBack, StepForward } from 'lucide-react'
import { useState } from 'react'
import { UpNext } from '~/client/features/listen-queue/UpNext'
import { BookmarkMomentButton } from '~/client/features/player/BookmarkMomentButton'
import { ChaptersMenu } from '~/client/features/player/ChaptersMenu'
import { HighlightSentenceButton } from '~/client/features/player/HighlightSentenceButton'
import { ListeningBookmarks } from '~/client/features/player/ListeningBookmarks'
import {
  PlayButton,
  ProgressSlider,
  roundButton,
  SheetFrame,
  SheetSettings,
  SheetTitle,
} from '~/client/features/player/PlayerFrames'
import { usePlayer } from '~/client/features/player/PlayerProvider'
import { SleepMenu } from '~/client/features/player/SleepMenu'
import { SpeedMenu } from '~/client/features/player/SpeedMenu'
import { DEVICE_MAX_SPEED, playedSpeed } from '~/client/features/player/speed'
import { pageLabelText } from '~/client/lib/page-label'
import type { Problem } from './controller'
import { FolioOffer } from './FolioOffer'
import { isMemorySpeechKey } from './memory-speech'
import { DEVICE_SPEED_NOTE, keysSection, offersDeviceVoice, problemMessage, timeLeft } from './messages'
import { VoiceMenu } from './VoiceMenu'

function SpeechProblemBanner({
  message,
  problem,
  onUseDeviceVoice,
  onRetry,
}: {
  message: string | null
  problem: Problem | null
  onUseDeviceVoice: () => void
  onRetry: () => void
}) {
  const { t } = useLingui()
  const section = keysSection(problem)
  return (
    <div role="status" data-testid="speech-problem" className="min-h-6 pt-3 text-[14px] text-body">
      {message}
      {section && (
        <Link
          to="/account/api-keys"
          hash={section}
          className="ml-3 font-semibold text-accent"
          data-testid="speech-api-keys"
        >
          {t`API keys`}
        </Link>
      )}
      {offersDeviceVoice(problem) && (
        <button
          type="button"
          onClick={onUseDeviceVoice}
          className="ml-3 font-semibold text-accent"
          data-testid="speech-use-device-voice"
        >
          {t`Use device voice`}
        </button>
      )}
      {problem?.kind === 'load-failed' && (
        <button
          type="button"
          onClick={onRetry}
          data-testid="speech-retry"
          className="ml-3 inline-flex items-center gap-1.5 font-semibold text-accent"
        >
          <RotateCw className="size-4" aria-hidden />
          {t`Retry`}
        </button>
      )}
    </div>
  )
}

function SpeechTransport({
  playing,
  chapterIndex,
  chapterCount,
  onPrevChapter,
  onPrevSentence,
  onToggle,
  onNextSentence,
  onNextChapter,
}: {
  playing: boolean
  chapterIndex: number
  chapterCount: number
  onPrevChapter: () => void
  onPrevSentence: () => void
  onToggle: () => void
  onNextSentence: () => void
  onNextChapter: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="mt-3 flex items-center gap-3 sm:gap-5">
      <button
        type="button"
        onClick={onPrevChapter}
        disabled={chapterIndex === 0}
        aria-label={t`Previous chapter`}
        className={roundButton}
        data-testid="speech-previous-chapter"
      >
        <SkipBack className="size-5" fill="currentColor" />
      </button>
      <button
        type="button"
        onClick={onPrevSentence}
        aria-label={t`Previous sentence`}
        className={roundButton}
        data-testid="speech-previous-sentence"
      >
        <StepBack className="size-5" />
      </button>
      <PlayButton size="lg" playing={playing} onClick={onToggle} />
      <button
        type="button"
        onClick={onNextSentence}
        aria-label={t`Next sentence`}
        className={roundButton}
        data-testid="speech-next-sentence"
      >
        <StepForward className="size-5" />
      </button>
      <button
        type="button"
        onClick={onNextChapter}
        disabled={chapterIndex + 1 >= chapterCount}
        aria-label={t`Next chapter`}
        className={roundButton}
        data-testid="speech-next-chapter"
      >
        <SkipForward className="size-5" fill="currentColor" />
      </button>
    </div>
  )
}

export function SpeechSheet() {
  const { t, i18n } = useLingui()
  const { readAloud, setExpanded } = usePlayer()
  const router = useRouter()
  const [dragging, setDragging] = useState<number | null>(null)
  const { book, chapter, page } = readAloud
  if (!book || !chapter) return null
  const percent = dragging ?? Math.round(readAloud.fraction * 100)
  const goToPage = () => {
    setExpanded(false)
    readAloud.setFollowing(true)
    if (page) void router.navigate({ href: page.href })
  }
  const message = readAloud.problem ? t(problemMessage(readAloud.problem, i18n.locale)) : null
  /** A repository file or a daily review read aloud keeps no listening bookmarks: the server has no place for one. */
  const bookmarkable = !isMemorySpeechKey(book.slug)
  const chapterNumber = chapter.index + 1

  return (
    <SheetFrame cover={book} onClose={readAloud.close} onToggle={readAloud.toggle}>
      <p className="eyebrow text-accent" data-testid="speech-chapter-number">
        {t`Chapter ${chapterNumber}`}
      </p>
      <SheetTitle onClick={goToPage}>{chapter.title}</SheetTitle>
      <p className="mt-3 text-[15px] text-muted" data-testid="speech-time-left">
        {t(timeLeft(readAloud.minutesLeft))}
      </p>

      <ProgressSlider
        value={percent}
        max={100}
        step={1}
        valueText={t`${percent}% of the chapter`}
        onChange={setDragging}
        onCommit={(value) => {
          setDragging(null)
          readAloud.seekFraction(value / 100)
        }}
      />
      <div className="mt-2 flex justify-between text-[13px] text-muted tabular">
        <span data-testid="speech-page-label">{page && pageLabelText(i18n, page.label)}</span>
        <span data-testid="speech-percent">{percent}%</span>
      </div>

      <SpeechProblemBanner
        message={message}
        problem={readAloud.problem}
        onUseDeviceVoice={readAloud.useDeviceVoice}
        onRetry={readAloud.retry}
      />

      <SpeechTransport
        playing={readAloud.status === 'playing'}
        chapterIndex={chapter.index}
        chapterCount={chapter.chapterCount}
        onPrevChapter={readAloud.prevChapter}
        onPrevSentence={readAloud.prevSentence}
        onToggle={readAloud.toggle}
        onNextSentence={readAloud.nextSentence}
        onNextChapter={readAloud.nextChapter}
      />

      <FolioOffer />
      <SheetSettings onGoToPage={goToPage}>
        <ChaptersMenu />
        <SpeedMenu
          speed={playedSpeed(readAloud.rate, readAloud.engine)}
          max={readAloud.engine === 'device' ? DEVICE_MAX_SPEED : undefined}
          onChange={readAloud.setRate}
          note={readAloud.engine === 'device' ? t(DEVICE_SPEED_NOTE) : null}
        />
        <VoiceMenu />
        <SleepMenu part="chapter" />
        {bookmarkable && (
          <>
            <BookmarkMomentButton variant="sheet" book={book.slug} />
            <HighlightSentenceButton variant="sheet" />
          </>
        )}
      </SheetSettings>
      <UpNext />
      {bookmarkable && <ListeningBookmarks book={book.slug} />}
    </SheetFrame>
  )
}
