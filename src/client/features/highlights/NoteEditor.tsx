import { useLingui } from '@lingui/react/macro'
import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from 'react'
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

/** Whether focus can be moved without taking it from something else: it is inside `within`, or nowhere. */
export function focusIsFree(within: Element | null): boolean {
  const { activeElement, body } = document
  return activeElement === null || activeElement === body || within?.contains(activeElement) === true
}

/**
 * Returns focus to a trigger button once its inline editor closes. Only focuses when `arm` was called before closing,
 * so mounting with `open === false` leaves focus untouched.
 */
export function useReturnFocus(open: boolean) {
  const ref = useRef<HTMLButtonElement>(null)
  const armed = useRef(false)

  useEffect(() => {
    if (open || !armed.current) return
    armed.current = false
    ref.current?.focus()
  }, [open])

  const arm = () => {
    armed.current = true
  }

  return { ref, arm }
}

/** Grows `box` to fit `text`, capped at eight lines. */
function useAutoGrow(box: RefObject<HTMLTextAreaElement | null>, text: string) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when the text changes
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    const line = Number.parseFloat(getComputedStyle(el).lineHeight) || 22
    el.style.height = `${Math.min(el.scrollHeight, line * 8 + 18)}px`
  }, [text])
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
  const editor = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(initial)
  const [saving, setSaving] = useState(false)
  const count = codePointCount(text)
  const over = count > MAX_NOTE
  const numbers = new Intl.NumberFormat(intlLocale(i18n.locale))
  const typed = numbers.format(count)
  const limit = numbers.format(MAX_NOTE)

  useFocusOnOpen(box, autoFocus, text.length)
  useAutoGrow(box, text)

  const save = async () => {
    if (saving || over) return
    setSaving(true)
    const ok = await onSave(text)
    setSaving(false)
    if (!ok && focusIsFree(editor.current)) box.current?.focus()
  }

  /** Escape closes the editor from its buttons as from its text, and never what it is open in. */
  const cancelOnEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    onCancel()
  }

  return (
    <div ref={editor} data-note-editor className="mt-2 space-y-2">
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
          } else cancelOnEscape(event)
        }}
        aria-describedby={count >= NOTE_COUNT_FROM ? `${id}-count` : undefined}
        className={`block w-full resize-none rounded-lg border px-3 py-2 font-sans text-[14px] leading-[22px] outline-none ${classes.field}`}
      />
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-testid="note-save"
          onClick={() => void save()}
          onKeyDown={cancelOnEscape}
          disabled={saving || over}
          className={`inline-flex h-9 items-center rounded-full px-4 text-[13px] font-semibold transition hover:brightness-105 disabled:opacity-50 ${classes.save}`}
        >
          {t`Save`}
        </button>
        <button
          type="button"
          data-testid="note-cancel"
          onClick={onCancel}
          onKeyDown={cancelOnEscape}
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
