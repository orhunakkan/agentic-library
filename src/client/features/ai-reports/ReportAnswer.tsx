import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Check, Flag } from 'lucide-react'
import { createContext, type FormEvent, useContext, useEffect, useId, useRef, useState } from 'react'
import { useToast } from '~/client/components/Toast'
import { Button, Notice } from '~/client/features/account/ui'
import { DialogTitle, Modal } from '~/client/features/admin/ConfirmDialog'
import { type CallFailure, call } from '~/client/lib/call'
import { cn } from '~/client/lib/cn'
import {
  AI_REPORT,
  AI_REPORT_REASONS,
  type AiReportErrorAnswer,
  type AiReportReason,
  type AiReportSurface,
  REPORT_ANSWER_MAX,
  REPORT_COMMENT_MAX,
} from '~/shared/ai-reports/contract'
import { cutAtWord } from '~/shared/lib/cut-at-word'

const AiReportsContext = createContext(false)

/** Whether this site can take reports of AI answers: the root sets it, and without it no Report button shows. */
export const AiReportsProvider = AiReportsContext.Provider

const REASON_TEXT: Record<AiReportReason, MessageDescriptor> = {
  harmful: msg`Harmful or dangerous`,
  hateful: msg`Hateful or abusive`,
  sexual: msg({ message: 'Sexual', comment: 'Why an AI answer is reported: it has sexual content.' }),
  false: msg`False or misleading`,
  other: msg`Something else`,
}

/** Why a report wasn't sent; a code the endpoint doesn't send, such as a proxy's, is a failure. */
function problemText(refusal: AiReportErrorAnswer | CallFailure): MessageDescriptor {
  switch (refusal.error) {
    case 'offline':
      return msg`Folio couldn’t be reached. Check your connection and try again.`
    case 'signed_out':
      return msg`You’ve been signed out. Sign in and try again.`
    case 'limited':
      return msg`You’ve sent a lot of reports. Try again in an hour.`
    default:
      return msg`Couldn’t send the report. Try again.`
  }
}

/** What the dialog keeps from the page and the sheets behind it, which turn pages, close and swipe on them. */
const OWN_EVENTS = ['keydown', 'pointerdown', 'touchstart'] as const

function ReportForm({
  titleId,
  surface,
  text,
  onSent,
  onCancel,
}: {
  titleId: string
  surface: AiReportSurface
  text: string
  onSent: () => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const firstReason = useRef<HTMLInputElement>(null)
  const [reason, setReason] = useState<AiReportReason | null>(null)
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<MessageDescriptor | null>(null)

  /** Native listeners, as React's own run only once an event has reached the document. */
  useEffect(() => {
    const el = form.current
    if (!el) return
    const keep = (event: Event) => event.stopPropagation()
    for (const name of OWN_EVENTS) el.addEventListener(name, keep, { passive: true })
    return () => {
      for (const name of OWN_EVENTS) el.removeEventListener(name, keep)
    }
  }, [])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (sending) return
    if (!reason) {
      setProblem(msg`Choose a reason.`)
      firstReason.current?.focus()
      return
    }
    setSending(true)
    setProblem(null)
    const result = await call(AI_REPORT, {
      surface,
      reason,
      answer: cutAtWord(text.trim(), REPORT_ANSWER_MAX),
      ...(comment.trim() ? { comment } : {}),
    })
    setSending(false)
    if (result.ok) onSent()
    else setProblem(problemText(result.refusal))
  }

  return (
    <form ref={form} onSubmit={submit} className="text-left font-sans text-[15px] leading-relaxed text-ink">
      <DialogTitle id={titleId}>{t`Report this answer`}</DialogTitle>
      <p className="mt-3 text-muted">
        {t`This sends the answer and your comment by email to the people who run this site. It doesn’t include your name, the book or your question.`}
      </p>
      <fieldset className="mt-4">
        <legend className="text-[14px] font-medium">{t`What’s wrong with it?`}</legend>
        <div className="mt-1">
          {AI_REPORT_REASONS.map((choice, i) => (
            <label key={choice} className="flex min-h-11 items-center gap-2.5">
              <input
                ref={i === 0 ? firstReason : undefined}
                type="radio"
                name={`${id}-reason`}
                value={choice}
                checked={reason === choice}
                onChange={() => setReason(choice)}
                className="size-4 shrink-0 accent-accent"
                data-testid="ai-report-reason"
                data-key={choice}
              />
              {t(REASON_TEXT[choice])}
            </label>
          ))}
        </div>
      </fieldset>
      <label htmlFor={`${id}-comment`} className="mt-3 block text-[14px] font-medium">
        {t`Comment (optional)`}
      </label>
      <textarea
        id={`${id}-comment`}
        value={comment}
        rows={3}
        maxLength={REPORT_COMMENT_MAX}
        onChange={(event) => setComment(event.target.value)}
        className="mt-1.5 block w-full rounded-xl border border-line bg-page px-4 py-3 text-[16px] outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
        data-testid="ai-report-comment"
      />
      {problem && (
        <Notice kind="error" data-testid="ai-report-problem">
          {t(problem)}
        </Notice>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        {/** Not disabled, which would drop the focus, and the reader's next key with it, onto the page behind. */}
        <Button
          type="submit"
          aria-disabled={sending || undefined}
          aria-busy={sending || undefined}
          data-testid="ai-report-send"
        >
          {sending ? t`Sending…` : t({ message: 'Send', context: 'a report of an AI answer' })}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel} data-testid="ai-report-cancel">
          {t`Cancel`}
        </Button>
      </div>
    </form>
  )
}

interface ReportProps {
  /** Where the answer is shown. */
  surface: AiReportSurface
  /** The answer as plain text; a long one is cut at a word. */
  text: string
  /** What the answer is about, said to a screen reader where a page has many, such as an article's title. */
  about?: string
  /** On the site's own pages, in their colours; otherwise in the reader's. */
  site?: boolean
}

/**
 * The button and its dialog. The dialog is a native modal, not Base UI's: some of these answers are in a native modal
 * already, which would cover any dialog outside it.
 */
function ReportButton({ surface, text, about, site = false }: ReportProps) {
  const { t } = useLingui()
  const toast = useToast()
  const titleId = useId()
  const [open, setOpen] = useState(false)
  /** The text that was reported, so an answer that takes its place, or gains more, can be reported too. */
  const [reportedText, setReportedText] = useState<string | null>(null)
  const reported = reportedText === text
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(!reported)}
        aria-disabled={reported || undefined}
        aria-haspopup="dialog"
        data-testid="ai-report"
        data-key={surface}
        className={cn(
          'inline-flex min-h-9 items-center gap-1 rounded-full px-2 font-sans text-[12.5px] transition',
          site
            ? 'text-muted hover:bg-panel hover:text-ink'
            : 'text-r-muted hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink',
        )}
      >
        {reported ? <Check className="size-3.5" aria-hidden /> : <Flag className="size-3.5" aria-hidden />}
        {reported ? t`Reported` : t({ message: 'Report', context: 'the button that reports an AI answer' })}
        {about && <span className="sr-only"> {about}</span>}
      </button>
      <Modal open={open} labelledBy={titleId} onClose={() => setOpen(false)}>
        <ReportForm
          titleId={titleId}
          surface={surface}
          text={text}
          onSent={() => {
            setOpen(false)
            setReportedText(text)
            toast(t`Report sent. Thank you.`)
          }}
          onCancel={() => setOpen(false)}
        />
      </Modal>
    </>
  )
}

/** "Report" beside an answer AI wrote, which emails it to the people who run the site; nothing where they take none. */
export function ReportAnswer(props: ReportProps) {
  return useContext(AiReportsContext) ? <ReportButton {...props} /> : null
}
