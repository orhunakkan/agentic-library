import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useRef, useState } from 'react'
import { tagsFromText } from '~/shared/highlights/tags'

/**
 * A highlight's tags in one field, separated by spaces or commas, with the tags already used in the book offered as
 * the reader types. Text that isn't tags is refused here, with the reason under the field, and nothing is sent.
 */
export function TagEditor({
  initial,
  suggestions,
  autoFocus,
  onSave,
  onCancel,
}: {
  initial: readonly string[]
  suggestions: readonly string[]
  autoFocus: boolean
  onSave: (tags: string[]) => Promise<boolean>
  onCancel: () => void
}) {
  const { t } = useLingui()
  const id = useId()
  const box = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(initial.join(' '))
  const [refused, setRefused] = useState(false)
  const [saving, setSaving] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: focus once, when it opens
  useEffect(() => {
    if (!autoFocus) return
    const frame = requestAnimationFrame(() => {
      box.current?.focus()
      box.current?.setSelectionRange(text.length, text.length)
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  const save = async () => {
    if (saving) return
    const tags = tagsFromText(text)
    if (!tags) {
      setRefused(true)
      box.current?.focus()
      return
    }
    setSaving(true)
    const ok = await onSave(tags)
    setSaving(false)
    if (!ok) box.current?.focus()
  }

  return (
    <form
      data-tag-editor
      className="mt-2 space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <label htmlFor={id} className="sr-only">
        {t`Tags`}
      </label>
      <input
        ref={box}
        id={id}
        type="text"
        data-testid="tags-input"
        value={text}
        list={`${id}-used`}
        placeholder={t`One-word tags`}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-invalid={refused || undefined}
        aria-describedby={refused ? `${id}-error` : undefined}
        onChange={(event) => {
          setText(event.target.value)
          setRefused(false)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          onCancel()
        }}
        className="block h-10 w-full rounded-lg border border-r-line bg-r-paper px-3 font-sans text-[14px] text-r-ink outline-none placeholder:text-r-muted focus:border-r-accent/70 aria-invalid:border-r-emph"
      />
      <datalist id={`${id}-used`}>
        {suggestions.map((tag) => (
          <option key={tag} value={tag} />
        ))}
      </datalist>
      {refused && (
        <p id={`${id}-error`} role="alert" data-testid="tags-error" className="text-[12.5px] leading-snug text-r-emph">
          {t`Tags are single words of up to 32 letters, numbers, hyphens or underscores, ten at most.`}
        </p>
      )}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          data-testid="tags-save"
          disabled={saving}
          className="inline-flex h-9 items-center rounded-full bg-r-accent px-4 text-[13px] font-semibold text-r-paper transition hover:brightness-105 disabled:opacity-50"
        >
          {t`Save`}
        </button>
        <button
          type="button"
          data-testid="tags-cancel"
          onClick={onCancel}
          className="inline-flex h-9 items-center rounded-full px-3 text-[13px] text-r-muted transition hover:bg-r-line/60 hover:text-r-ink"
        >
          {t`Cancel`}
        </button>
      </div>
    </form>
  )
}
