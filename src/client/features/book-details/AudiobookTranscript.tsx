import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { type ReactNode, useEffect, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { Button, mutedText } from '~/client/features/account/ui'
import { getTranscript } from '~/server/account-functions'
import type { TranscribeProblem, TranscriptSource, TranscriptView } from '~/shared/audiobooks/transcript'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { formatNumber } from '~/shared/i18n/intl-format'
import { SectionTitle } from './PrivateBookPage'

/** How often a page left open asks how far the transcript got. */
export const ASK_EVERY_MS = 15_000

const link = 'font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent'
const line = 'text-[16px] text-body'

type Started = Exclude<TranscriptView, { state: 'none' }>

const SOURCES: Record<TranscriptSource, { name: MessageDescriptor; about: MessageDescriptor }> = {
  server: {
    name: msg`This server`,
    about: msg`The audio goes to the transcription service that this Folio’s operator set up. A long book can take hours.`,
  },
  openai: {
    name: msg`OpenAI, on your key`,
    about: msg`The audio goes to OpenAI. OpenAI bills you by the minute, and sentence marks are less exact.`,
  },
}

/** Why a piece wasn't transcribed, for each thing that can make a transcript where it reads differently. */
const PROBLEMS: Record<TranscribeProblem, MessageDescriptor | Record<TranscriptSource, MessageDescriptor>> = {
  key_rejected: {
    server: msg`The transcription service refused this Folio.`,
    openai: msg`OpenAI didn’t accept your key.`,
  },
  billing: {
    server: msg`The transcription service asked to be paid.`,
    openai: msg`Your OpenAI account has no credit left.`,
  },
  no_key: {
    server: msg`This Folio no longer has a transcription service.`,
    openai: msg`Your OpenAI key is gone. Add it again under API keys.`,
  },
  no_model: {
    server: msg`The transcription service doesn’t have the model, or isn’t at the address this Folio has for it.`,
    openai: msg`Your OpenAI key can’t use the transcription model.`,
  },
  no_times: msg`The transcription service doesn’t say when each word is said, which Folio needs.`,
  bad_audio: msg`Part of the audio couldn’t be read.`,
  file_missing: msg`An audio file is missing from this Folio.`,
  busy: {
    server: msg`The transcription service is busy.`,
    openai: msg`OpenAI is busy, or your key has reached its limit for now.`,
  },
  unreachable: {
    server: msg`The transcription service couldn’t be reached.`,
    openai: msg`OpenAI couldn’t be reached.`,
  },
  failed: msg`Something went wrong.`,
}

function problemText(problem: TranscribeProblem, source: TranscriptSource): MessageDescriptor {
  const text = PROBLEMS[problem]
  return 'server' in text ? text[source] : text
}

/** A plain form of one button, which works without JavaScript. */
function Act({
  intent,
  variant = 'secondary',
  children,
}: {
  intent: 'transcript-stop' | 'transcript-resume' | 'transcript-delete' | 'transcript-match'
  variant?: 'primary' | 'secondary' | 'danger'
  children: ReactNode
}) {
  return (
    <form method="post">
      <input type="hidden" name="intent" value={intent} />
      <Button variant={variant} data-testid={`audiobook-${intent}`}>
        {children}
      </Button>
    </form>
  )
}

const DeleteTranscript = () => (
  <Act intent="transcript-delete" variant="danger">
    <Trans>Delete transcript</Trans>
  </Act>
)

function Start({ sources }: { sources: readonly TranscriptSource[] }) {
  const { t } = useLingui()
  if (!sources.length)
    return (
      <p className={mutedText} data-testid="audiobook-transcript-unset">
        <Trans>
          To transcribe it, add your OpenAI key under{' '}
          <AppLink href="/account/api-keys" data-testid="audiobook-transcript-keys" className={link}>
            API keys
          </AppLink>
          . Whoever runs this Folio can also set up a transcription service for everyone on it.
        </Trans>
      </p>
    )
  return (
    <form method="post">
      <input type="hidden" name="intent" value="transcribe" />
      <fieldset>
        <legend className="text-[14px] font-medium text-ink">
          <Trans>Transcribe it with</Trans>
        </legend>
        {sources.map((source, i) => (
          <div key={source} className="mt-3 flex max-w-[60ch] items-start gap-3">
            <input
              type="radio"
              id={`transcribe-${source}`}
              name="source"
              value={source}
              defaultChecked={i === 0}
              required
              aria-describedby={`transcribe-${source}-about`}
              className="mt-0.5 size-6 shrink-0 accent-accent"
            />
            <div>
              <label
                htmlFor={`transcribe-${source}`}
                className="block cursor-pointer text-[16px] font-semibold text-ink"
              >
                {t(SOURCES[source].name)}
              </label>
              <p id={`transcribe-${source}-about`} className="text-[14px] text-muted">
                {t(SOURCES[source].about)}
              </p>
            </div>
          </div>
        ))}
      </fieldset>
      <div className="mt-5">
        <Button data-testid="audiobook-transcribe">
          <Trans>Transcribe</Trans>
        </Button>
      </div>
    </form>
  )
}

function Running({ transcript: { done, pieces, problem, source } }: { transcript: Started }) {
  const { t, i18n } = useLingui()
  const doneText = formatNumber(i18n.locale, done)
  return (
    <>
      <p className={line} data-testid="audiobook-transcript-progress">
        <Trans>
          Transcribed {doneText} of <Plural value={pieces} one="# part" other="# parts" />
        </Trans>
      </p>
      <progress
        aria-label={t`Transcribing the audiobook`}
        max={pieces}
        value={done}
        className="h-2 w-full max-w-[60ch] overflow-hidden rounded-full accent-accent"
      />
      {problem && (
        <p className={mutedText} data-testid="audiobook-transcript-problem">
          {t(problemText(problem, source))} <Trans>Folio tries again by itself.</Trans>
        </p>
      )}
      <div>
        <Act intent="transcript-stop">
          <Trans>Stop</Trans>
        </Act>
      </div>
    </>
  )
}

function Halted({ transcript: { state, done, pieces, problem, source } }: { transcript: Started }) {
  const { t, i18n } = useLingui()
  const doneText = formatNumber(i18n.locale, done)
  return (
    <>
      <p className={line} data-testid="audiobook-transcript-progress">
        {state === 'failed' ? (
          <Trans>
            Failed after {doneText} of <Plural value={pieces} one="# part" other="# parts" />.
          </Trans>
        ) : (
          <Trans>
            Stopped after {doneText} of <Plural value={pieces} one="# part" other="# parts" />.
          </Trans>
        )}
        {problem && <> {t(problemText(problem, source))}</>}
      </p>
      <div className="flex flex-wrap gap-3">
        <Act intent="transcript-resume" variant="primary">
          <Trans>Continue</Trans>
        </Act>
        <DeleteTranscript />
      </div>
    </>
  )
}

/** What a finished transcript did for the ebook the audiobook is paired with, if any. */
function Marks({ marks, paired }: { marks: Started['marks']; paired: boolean }) {
  const { i18n } = useLingui()
  if (!paired) return <Trans>Transcribed. Pair an ebook, and its sentences are marked as the narrator reads.</Trans>
  if (!marks) return <Trans>Transcribed. The ebook’s sentences aren’t marked yet.</Trans>
  const { matched, sentences } = marks
  if (!matched)
    return (
      <Trans>
        The transcript doesn’t match this ebook, so no sentence is marked. It may be another book, or another
        translation.
      </Trans>
    )
  const matchedText = formatNumber(i18n.locale, matched)
  return (
    <Trans>
      Marks {matchedText} of <Plural value={sentences} one="# sentence" other="# sentences" /> as the narrator reads.
    </Trans>
  )
}

function Done({ transcript: { marks }, paired }: { transcript: Started; paired: boolean }) {
  return (
    <>
      <p className={line} data-testid="audiobook-transcript-marks">
        <Marks marks={marks} paired={paired} />
      </p>
      <div className="flex flex-wrap gap-3">
        {paired && !marks && (
          <Act intent="transcript-match">
            <Trans>Match again</Trans>
          </Act>
        )}
        <DeleteTranscript />
      </div>
    </>
  )
}

/** What the section shows for the transcript's state. */
function Stage({ transcript, paired }: { transcript: TranscriptView; paired: boolean }) {
  switch (transcript.state) {
    case 'none':
      return (
        <>
          <p className={mutedText}>
            <Trans>
              With a transcript, Folio marks each sentence of the paired ebook as the narrator reads it, and can start
              listening from any of them.
            </Trans>
          </p>
          <Start sources={transcript.sources} />
        </>
      )
    case 'waiting':
      return <Running transcript={transcript} />
    case 'done':
      return <Done transcript={transcript} paired={paired} />
    default:
      return <Halted transcript={transcript} />
  }
}

/** Whether something is under way that a page left open should show: the work, or the matching just after it. */
const isMoving = (transcript: TranscriptView | null | undefined, paired: boolean) =>
  transcript?.state === 'waiting' || (transcript?.state === 'done' && paired && !transcript.marks)

/**
 * The page's transcript, kept up to date while something is under way and the tab is in view. It asks for the transcript
 * alone, and an answer that doesn't come changes nothing: loading the whole page again could put the offline or the
 * error page in its place, over a restart of the server in the hours a book takes. Only once the work is over does the
 * page load again, for the chapters it matched.
 */
function useTranscript(page: PrivateAudiobookPage): TranscriptView | null | undefined {
  const router = useRouter()
  const [answer, setAnswer] = useState<{ of: PrivateAudiobookPage; transcript: TranscriptView } | null>(null)
  const paired = page.ebook !== null
  /** An answer is newer only than the page it was asked for. */
  const transcript = answer?.of === page ? answer.transcript : page.transcript
  const moving = isMoving(transcript, paired)
  useEffect(() => {
    if (!moving) return
    let left = false
    const ask = async () => {
      const latest = await getTranscript({ data: { id: page.id } })
      if (left || !latest) return
      setAnswer({ of: page, transcript: latest })
      if (!isMoving(latest, paired)) void router.invalidate()
    }
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') ask().catch(() => {})
    }, ASK_EVERY_MS)
    return () => {
      left = true
      clearInterval(timer)
    }
  }, [moving, page, paired, router])
  return transcript
}

/**
 * The audiobook's transcript, which marks the paired ebook's sentences as the narrator reads: a form to make one, how
 * far it got, or what it found. Nothing for an audiobook that came with timings of its own.
 */
export function AudiobookTranscript({ page }: { page: PrivateAudiobookPage }) {
  const { t } = useLingui()
  const transcript = useTranscript(page)
  const paired = page.ebook !== null
  if (!transcript) return null
  return (
    <section
      id="transcript"
      aria-labelledby="transcript-title"
      data-testid="audiobook-transcript"
      className="scroll-mt-24"
    >
      <SectionTitle id="transcript-title">{t`Transcript`}</SectionTitle>
      <div className="mt-4 grid gap-4">
        <Stage transcript={transcript} paired={paired} />
      </div>
    </section>
  )
}
