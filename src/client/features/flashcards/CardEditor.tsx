import { Trans, useLingui } from '@lingui/react/macro'
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from 'react'
import { BACK_MAX, FRONT_MAX } from '~/shared/flashcards/limits'
import { formatNumber } from '~/shared/i18n/intl-format'
import { codePointCount } from '~/shared/lib/code-point-count'
import { saveProblemMessage } from './flashcard-problems'
import type { FlashcardProblem } from './flashcards-client'

export interface CardText {
  front: string
  back: string
}

/** The editor's colours: the account pages' own, or the reader's, which follow its theme. */
export type CardEditorLook = 'page' | 'reader'

const LOOKS = {
  page: {
    label: 'text-[13px] font-medium text-ink',
    field:
      'block w-full resize-none rounded-xl border border-line bg-page px-3 py-2 text-[15px] leading-[22px] text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15',
    count: 'text-[12px] text-muted',
    over: 'text-[12px] font-medium text-red-700 dark:text-red-300',
    save: 'bg-accent-fill text-on-accent hover:brightness-105',
    cancel: 'text-ink hover:bg-panel/60',
    problem: 'text-[13px] text-ink',
  },
  reader: {
    label: 'text-[12.5px] font-medium text-r-ink',
    field:
      'block w-full resize-none rounded-lg border border-r-line bg-r-paper px-3 py-2 font-sans text-[14px] leading-[22px] text-r-ink outline-none focus:border-r-accent/70',
    count: 'text-[12px] text-r-muted',
    over: 'text-[12px] font-medium text-r-emph',
    save: 'bg-r-accent text-r-paper hover:brightness-105',
    cancel: 'text-r-muted hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink',
    problem: 'text-[13px] text-r-ink',
  },
} as const

function CardSideField({
  id,
  side,
  value,
  max,
  count,
  rows,
  classes,
  textareaRef,
  onKeyDown,
  onChange,
}: {
  id: string
  side: keyof CardText
  value: string
  max: number
  count: number
  rows: number
  classes: (typeof LOOKS)[CardEditorLook]
  textareaRef?: RefObject<HTMLTextAreaElement | null>
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  onChange: (value: string) => void
}) {
  const { t, i18n } = useLingui()
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={`${id}-${side}`} className={classes.label}>
          {side === 'front'
            ? t({ message: 'Front', context: 'flashcard side' })
            : t({ message: 'Back', context: 'flashcard side' })}
        </label>
        <p id={`${id}-${side}-count`} className={count > max ? classes.over : classes.count}>
          {formatNumber(i18n.locale, count)} / {formatNumber(i18n.locale, max)}
        </p>
      </div>
      <textarea
        ref={textareaRef}
        id={`${id}-${side}`}
        data-testid={`card-editor-${side}`}
        value={value}
        rows={rows}
        aria-describedby={`${id}-${side}-count`}
        aria-invalid={count > max}
        onKeyDown={onKeyDown}
        onChange={(event) => onChange(event.target.value)}
        className={classes.field}
      />
    </div>
  )
}

/**
 * A card's front and back, with their character counts, Save and Cancel. `onSave` answers the problem that stopped the
 * save, shown under the fields, or null once the card is saved. Ctrl or Cmd with Enter saves, and Escape cancels.
 */
export function CardEditor({
  initial,
  look,
  saveLabel,
  onSave,
  onCancel,
}: {
  initial: CardText
  look: CardEditorLook
  saveLabel?: string
  onSave: (text: CardText) => Promise<FlashcardProblem | null>
  onCancel: () => void
}) {
  const { t, i18n } = useLingui()
  const id = useId()
  const front = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<FlashcardProblem | null>(null)
  const classes = LOOKS[look]
  const frontCount = codePointCount(text.front)
  const backCount = codePointCount(text.back)
  const ready = text.front.trim() !== '' && text.back.trim() !== '' && frontCount <= FRONT_MAX && backCount <= BACK_MAX

  useEffect(() => {
    const frame = requestAnimationFrame(() => front.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  const save = async () => {
    if (saving || !ready) return
    setSaving(true)
    setProblem(null)
    const answered = await onSave(text)
    setSaving(false)
    setProblem(answered)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      void save()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    }
  }

  return (
    <div data-card-editor className="space-y-3">
      <CardSideField
        id={id}
        side="front"
        value={text.front}
        max={FRONT_MAX}
        count={frontCount}
        rows={2}
        classes={classes}
        textareaRef={front}
        onKeyDown={onKeyDown}
        onChange={(frontText) => setText((now) => ({ ...now, front: frontText }))}
      />
      <CardSideField
        id={id}
        side="back"
        value={text.back}
        max={BACK_MAX}
        count={backCount}
        rows={4}
        classes={classes}
        onKeyDown={onKeyDown}
        onChange={(backText) => setText((now) => ({ ...now, back: backText }))}
      />
      {problem && (
        <p role="alert" data-testid="card-editor-problem" className={classes.problem}>
          {t(saveProblemMessage(problem, i18n.locale))}
        </p>
      )}
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="card-editor-save"
          onClick={() => void save()}
          disabled={saving || !ready}
          className={`inline-flex min-h-9 items-center rounded-full px-4 text-[13px] font-semibold transition disabled:opacity-50 ${classes.save}`}
        >
          {saveLabel ?? t`Save`}
        </button>
        <button
          type="button"
          data-testid="card-editor-cancel"
          onClick={onCancel}
          className={`inline-flex min-h-9 items-center rounded-full px-3 text-[13px] font-medium transition ${classes.cancel}`}
        >
          <Trans>Cancel</Trans>
        </button>
      </div>
    </div>
  )
}
