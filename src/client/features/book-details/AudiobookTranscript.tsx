import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { type ReactNode, useEffect } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { Button, mutedText } from '~/client/features/account/ui'
import type { TranscribeProblem, TranscriptSource, TranscriptView } from '~/shared/audiobooks/transcript'
import type { PrivateAudiobookPage } from '~/shared/content/private-book'
import { formatNumber } from '~/shared/i18n/intl-format'
import { SectionTitle } from './PrivateBookPage'

/** How often a page left open asks how far the transcript got. */
export const RELOAD_EVERY_MS = 15_000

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
  intent: 'transcript-stop' | 'transcript-resume' | 'transcript-delete' | 'rematch'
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
          <Act intent="rematch">
            <Trans>Match again</Trans>
          </Act>
        )}
        <DeleteTranscript />
      </div>
    </>
  )
}

/** Loads the page's data again every so often while something is under way, as long as the tab is in view. */
function useReloading(on: boolean) {
  const router = useRouter()
  useEffect(() => {
    if (!on) return
    const timer = setInterval(() => {
      /** Without a connection the loader would put the offline page in this one's place. */
      if (document.visibilityState === 'visible' && navigator.onLine) void router.invalidate()
    }, RELOAD_EVERY_MS)
    return () => clearInterval(timer)
  }, [on, router])
}

/**
 * The audiobook's transcript, which marks the paired ebook's sentences as the narrator reads: a form to make one, how
 * far it got, or what it found. Nothing for an audiobook that came with timings of its own.
 */
export function AudiobookTranscript({ page }: { page: PrivateAudiobookPage }) {
  const { t } = useLingui()
  const { transcript } = page
  const paired = page.ebook !== null
  useReloading(transcript?.state === 'waiting' || (transcript?.state === 'done' && paired && !transcript.marks))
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
        {transcript.state === 'none' && (
          <p className={mutedText}>
            <Trans>
              With a transcript, Folio marks each sentence of the paired ebook as the narrator reads it, and can start
              listening from any of them.
            </Trans>
          </p>
        )}
        {transcript.state === 'none' ? (
          <Start sources={transcript.sources} />
        ) : transcript.state === 'waiting' ? (
          <Running transcript={transcript} />
        ) : transcript.state === 'done' ? (
          <Done transcript={transcript} paired={paired} />
        ) : (
          <Halted transcript={transcript} />
        )}
      </div>
    </section>
  )
}
