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
import { FolioOffer } from './FolioOffer'
import { isMemorySpeechKey } from './memory-speech'
import { DEVICE_SPEED_NOTE, keysSection, offersDeviceVoice, problemMessage, timeLeft } from './messages'
import { VoiceMenu } from './VoiceMenu'

export function SpeechSheet() {
  const { t, i18n } = useLingui()
  const { readAloud: ra, setExpanded } = usePlayer()
  const router = useRouter()
  const [dragging, setDragging] = useState<number | null>(null)
  const { book, chapter, page } = ra
  if (!book || !chapter) return null
  const percent = dragging ?? Math.round(ra.fraction * 100)
  const goToPage = () => {
    setExpanded(false)
    ra.setFollowing(true)
    if (page) void router.navigate({ href: page.href })
  }
  const message = ra.problem ? t(problemMessage(ra.problem, i18n.locale)) : null
  const section = keysSection(ra.problem)
  /** A repository file or a daily review read aloud keeps no listening bookmarks: the server has no place for one. */
  const bookmarkable = !isMemorySpeechKey(book.slug)
  const chapterNumber = chapter.index + 1

  return (
    <SheetFrame cover={book} onClose={ra.close} onToggle={ra.toggle}>
      <p className="eyebrow text-accent" data-testid="speech-chapter-number">
        {t`Chapter ${chapterNumber}`}
      </p>
      <SheetTitle onClick={goToPage}>{chapter.title}</SheetTitle>
      <p className="mt-3 text-[15px] text-muted" data-testid="speech-time-left">
        {t(timeLeft(ra.minutesLeft))}
      </p>

      <ProgressSlider
        value={percent}
        max={100}
        step={1}
        valueText={t`${percent}% of the chapter`}
        onChange={setDragging}
        onCommit={(value) => {
          setDragging(null)
          ra.seekFraction(value / 100)
        }}
      />
      <div className="mt-2 flex justify-between text-[13px] text-muted tabular">
        <span data-testid="speech-page-label">{page && pageLabelText(i18n, page.label)}</span>
        <span data-testid="speech-percent">{percent}%</span>
      </div>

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
        {offersDeviceVoice(ra.problem) && (
          <button
            type="button"
            onClick={ra.useDeviceVoice}
            className="ml-3 font-semibold text-accent"
            data-testid="speech-use-device-voice"
          >
            {t`Use device voice`}
          </button>
        )}
        {ra.problem?.kind === 'load-failed' && (
          <button
            type="button"
            onClick={ra.retry}
            data-testid="speech-retry"
            className="ml-3 inline-flex items-center gap-1.5 font-semibold text-accent"
          >
            <RotateCw className="size-4" aria-hidden />
            {t`Retry`}
          </button>
        )}
      </div>

      <div className="mt-3 flex items-center gap-3 sm:gap-5">
        <button
          type="button"
          onClick={ra.prevChapter}
          disabled={chapter.index === 0}
          aria-label={t`Previous chapter`}
          className={roundButton}
          data-testid="speech-previous-chapter"
        >
          <SkipBack className="size-5" fill="currentColor" />
        </button>
        <button
          type="button"
          onClick={ra.prevSentence}
          aria-label={t`Previous sentence`}
          className={roundButton}
          data-testid="speech-previous-sentence"
        >
          <StepBack className="size-5" />
        </button>
        <PlayButton size="lg" playing={ra.status === 'playing'} onClick={ra.toggle} />
        <button
          type="button"
          onClick={ra.nextSentence}
          aria-label={t`Next sentence`}
          className={roundButton}
          data-testid="speech-next-sentence"
        >
          <StepForward className="size-5" />
        </button>
        <button
          type="button"
          onClick={ra.nextChapter}
          disabled={chapter.index + 1 >= chapter.chapterCount}
          aria-label={t`Next chapter`}
          className={roundButton}
          data-testid="speech-next-chapter"
        >
          <SkipForward className="size-5" fill="currentColor" />
        </button>
      </div>

      <FolioOffer />
      <SheetSettings onGoToPage={goToPage}>
        <ChaptersMenu />
        <SpeedMenu
          speed={playedSpeed(ra.rate, ra.engine)}
          max={ra.engine === 'device' ? DEVICE_MAX_SPEED : undefined}
          onChange={ra.setRate}
          note={ra.engine === 'device' ? t(DEVICE_SPEED_NOTE) : null}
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
