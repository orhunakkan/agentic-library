import { Trans, useLingui } from '@lingui/react/macro'
import { useId, useRef } from 'react'
import { Button } from '~/client/features/account/ui'
import { useFocusOnOpen } from '~/client/features/highlights/NoteEditor'
import { cn } from '~/client/lib/cn'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { codePointCount } from '~/shared/lib/code-point-count'
import { PAGE_TEXT_MAX } from '~/shared/notes/limits'
import { cleanPageText } from '~/shared/notes/page-text'

/** How long a text is before its count shows. */
const COUNT_FROM = 4_500

/**
 * The box a page's text is corrected or typed in, with Save and Cancel. It counts past 4,500 characters and, past the
 * 5,000 a page keeps, refuses to save rather than cut what was typed. Text typed stays in it while a save is under way
 * and when one is refused.
 */
export function PageTextEditor({
  number,
  typed,
  had,
  stale,
  saving,
  canCancel,
  autoFocus,
  onType,
  onSave,
  onCancel,
}: {
  number: number
  typed: string
  /** Whether the page has a text already, which saving an empty one removes. */
  had: boolean
  /** Whether the page changed after the text it has, which saving says it matches again. */
  stale: boolean
  saving: boolean
  /** False once a save is sent, as the server may have kept the text already. */
  canCancel: boolean
  /** Whether the reader just opened it, so it takes focus; not when it shows again after its text was hidden. */
  autoFocus: boolean
  onType: (typed: string) => void
  onSave: () => void
  onCancel: () => void
}) {
  const { t, i18n } = useLingui()
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  useFocusOnOpen(box, autoFocus, typed.length)
  const clean = cleanPageText(typed)
  const count = codePointCount(clean)
  const over = count > PAGE_TEXT_MAX
  const counted = count > COUNT_FROM
  const removes = had && clean === ''
  const numbers = new Intl.NumberFormat(intlLocale(i18n.locale))
  const length = numbers.format(count)
  const limit = numbers.format(PAGE_TEXT_MAX)
  const describedBy = [stale && `${id}-stale`, removes && `${id}-removes`, counted && `${id}-count`].filter(Boolean)
  return (
    <div>
      <label htmlFor={id} className="block text-[14px] font-medium text-ink">
        {t`Your text for page ${number}`}
      </label>
      <textarea
        ref={box}
        id={id}
        value={typed}
        rows={8}
        readOnly={saving}
        aria-invalid={over || undefined}
        aria-describedby={describedBy.join(' ') || undefined}
        onChange={(event) => onType(event.target.value)}
        className="mt-1.5 block w-full rounded-xl border border-line bg-page px-4 py-3 text-[16px] leading-relaxed text-ink outline-none transition focus:border-accent focus:ring-4 focus:ring-accent/15"
        data-testid="note-page-text-input"
      />
      {stale && (
        <p id={`${id}-stale`} className="mt-1.5 text-[13.5px] text-muted" data-testid="note-page-text-hint">
          <Trans>Saving marks the text as matching the page as it is now.</Trans>
        </p>
      )}
      {removes && (
        <p id={`${id}-removes`} className="mt-1.5 text-[13.5px] text-muted" data-testid="note-page-text-removes">
          <Trans>Saving an empty text removes it.</Trans>
        </p>
      )}
      {counted && (
        <p
          id={`${id}-count`}
          role="status"
          className={cn('mt-1.5 text-[13.5px]', over ? 'font-medium text-red-700 dark:text-red-300' : 'text-muted')}
          data-testid="note-page-text-count"
        >
          {over
            ? t`${length} of ${limit} characters. Shorten the text to save it.`
            : t`${length} of ${limit} characters`}
        </p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          className="h-10 px-4 text-[14px]"
          onClick={onSave}
          disabled={over || (clean === '' && !had)}
          aria-busy={saving || undefined}
          data-testid="note-page-text-save"
        >
          {saving ? t`Saving…` : t`Save`}
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="h-10 px-4 text-[14px]"
          onClick={onCancel}
          disabled={!canCancel}
          data-testid="note-page-text-cancel"
        >
          {t`Cancel`}
        </Button>
      </div>
    </div>
  )
}
