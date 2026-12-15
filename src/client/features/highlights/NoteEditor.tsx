import { useLingui } from '@lingui/react/macro'
import { type RefObject, useEffect, useId, useRef, useState } from 'react'
import { MAX_NOTE, NOTE_COUNT_FROM } from '~/shared/highlights/limits'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { codePointCount } from '~/shared/lib/code-point-count'

/** Focuses `box` once, when it opens with `autoFocus`, with the caret after its first `length` characters. */
export function useFocusOnOpen(
  box: RefObject<HTMLInputElement | HTMLTextAreaElement | null>,
  autoFocus: boolean,
  length: number,
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus once, when it opens
  useEffect(() => {
    if (!autoFocus) return
    const frame = requestAnimationFrame(() => {
      box.current?.focus()
      box.current?.setSelectionRange(length, length)
    })
    return () => cancelAnimationFrame(frame)
  }, [])
}

/** The editor's colours, as `CardEditor`'s: the app's own pages', or the reader's, which follow its theme. */
const LOOKS = {
  page: {
    field: 'border-line bg-page text-ink focus:border-accent',
    save: 'bg-accent-fill text-on-accent',
    cancel: 'text-ink hover:bg-panel/60',
    count: 'text-muted',
    over: 'text-red-700 dark:text-red-300',
  },
  reader: {
    field: 'border-r-line bg-r-paper text-r-ink focus:border-r-accent/70',
    save: 'bg-r-accent text-r-paper',
    cancel: 'text-r-muted hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink',
    count: 'text-r-muted',
    over: 'text-r-emph',
  },
} as const

export function NoteEditor({
  initial,
  look = 'reader',
  autoFocus,
  onSave,
  onCancel,
}: {
  initial: string
  look?: keyof typeof LOOKS
  autoFocus: boolean
  onSave: (note: string) => Promise<boolean>
  onCancel: () => void
}) {
  const { t, i18n } = useLingui()
  const classes = LOOKS[look]
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(initial)
  const [saving, setSaving] = useState(false)
  const count = codePointCount(text)
  const over = count > MAX_NOTE
  const numbers = new Intl.NumberFormat(intlLocale(i18n.locale))
  const typed = numbers.format(count)
  const limit = numbers.format(MAX_NOTE)

  useFocusOnOpen(box, autoFocus, text.length)

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the text changes
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 22
    el.style.height = `${Math.min(el.scrollHeight, line * 8 + 18)}px`
  }, [text])

  const save = async () => {
    if (saving || over) return
    setSaving(true)
    const ok = await onSave(text)
    setSaving(false)
    if (!ok) box.current?.focus()
  }

  return (
    <div data-note-editor className="mt-2 space-y-2">
      <label htmlFor={id} className="sr-only">
        {t`Note`}
      </label>
      <textarea
        ref={box}
        id={id}
        data-testid="note-input"
        value={text}
        rows={2}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            void save()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onCancel()
          }
        }}
        aria-describedby={count >= NOTE_COUNT_FROM ? `${id}-count` : undefined}
        className={`block w-full resize-none rounded-lg border px-3 py-2 font-sans text-[14px] leading-[22px] outline-none ${classes.field}`}
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="note-save"
          onClick={() => void save()}
          disabled={saving || over}
          className={`inline-flex h-9 items-center rounded-full px-4 text-[13px] font-semibold transition hover:brightness-105 disabled:opacity-50 ${classes.save}`}
        >
          {t`Save`}
        </button>
        <button
          type="button"
          data-testid="note-cancel"
          onClick={onCancel}
          className={`inline-flex h-9 items-center rounded-full px-3 text-[13px] transition ${classes.cancel}`}
        >
          {t`Cancel`}
        </button>
        {count >= NOTE_COUNT_FROM && (
          <p
            id={`${id}-count`}
            data-testid="note-count"
            className={`ml-auto text-[12px] ${over ? classes.over : classes.count}`}
          >
            {t`${typed} / ${limit}`}
          </p>
        )}
      </div>
    </div>
  )
}
