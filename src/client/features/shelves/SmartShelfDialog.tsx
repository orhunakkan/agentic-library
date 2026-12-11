import { Trans, useLingui } from '@lingui/react/macro'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { SignInAgain } from '~/client/components/SignInAgain'
import { Button } from '~/client/features/account/ui'
import type { ShelfView } from '~/shared/shelves/contract'
import { cleanShelfName, SHELF_NAME_MAX } from '~/shared/shelves/shelves'
import { SMART_AUTHOR_MAX, type SmartRules } from '~/shared/shelves/smart-rules'
import { findByName, problemMessage } from './shelf-list'
import type { ShelfProblem } from './shelves-client'
import { formOf, KIND_OPTIONS, RATING_OPTIONS, rulesOf, type SmartForm, STATUS_OPTIONS } from './smart-form'

const FIELD =
  'h-11 w-full rounded-xl border border-line bg-surface px-3 text-[15px] text-ink outline-none focus:border-accent focus:ring-4 focus:ring-accent/15'
const LABEL = 'text-[13.5px] font-semibold text-body'
const CHECK = 'size-5 shrink-0 accent-[var(--color-accent-fill)]'

/**
 * Makes a smart shelf, or edits one's rules (`editing` is then its name, and Rename changes the name). Shown while
 * mounted, as a modal; focus goes back to what opened it when it closes. `onSave` answers why the server refused, or
 * null once the shelf is kept.
 */
export function SmartShelfDialog({
  shelves,
  initial,
  editing,
  onSave,
  onClose,
}: {
  shelves: readonly ShelfView[]
  initial: SmartRules
  editing: string | null
  onSave: (name: string | null, rules: SmartRules) => Promise<ShelfProblem | null>
  onClose: () => void
}) {
  const { t } = useLingui()
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState('')
  const [form, setForm] = useState<SmartForm>(() => formOf(initial))
  /** What stopped the save; `aboutName` marks the Name field invalid, described by the message. */
  const [problem, setProblem] = useState<{ text: string; signIn: boolean; aboutName: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  const set = (change: Partial<SmartForm>) => setForm((current) => ({ ...current, ...change }))

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.current?.showModal()
    return () => opener?.focus()
  }, [])

  function say(text: string, { signIn = false, aboutName = false } = {}) {
    setProblem({ text, signIn, aboutName })
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const cleaned = editing === null ? cleanShelfName(name) : null
    if (editing === null) {
      if (!cleaned) return say(t`Give the shelf a name.`, { aboutName: true })
      const clash = findByName(shelves, cleaned)
      if (clash) return say(t(problemMessage('duplicate', { name: clash.name })), { aboutName: true })
    }
    const rules = rulesOf(form)
    if (!rules) return say(t`Choose at least one rule.`)
    setProblem(null)
    setSaving(true)
    const refused = await onSave(cleaned, rules)
    setSaving(false)
    if (!refused) return onClose()
    say(t(problemMessage(refused, { name: cleaned ?? editing ?? undefined })), {
      signIn: refused === 'signed_out',
      aboutName: refused === 'duplicate' && editing === null,
    })
  }

  return (
    <dialog
      ref={dialog}
      data-testid="smart-shelf-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-about`}
      onCancel={(e) => {
        e.preventDefault()
        /** Closing mid-save would leave the server's answer, kept or refused, with nowhere to show. */
        if (!saving) onClose()
      }}
      className="m-auto w-[min(460px,calc(100vw-32px))] rounded-[22px] border border-line bg-surface p-6 text-ink backdrop:bg-black/40"
    >
      <h2 id={`${id}-title`} className="font-display text-[20px] font-bold">
        {editing === null ? t`New smart shelf` : t`Edit rules for “${editing}”`}
      </h2>
      <p id={`${id}-about`} className="mt-1 text-[14px] text-muted">
        <Trans>It lists every book that meets all the rules you choose.</Trans>
      </p>
      <form onSubmit={submit} className="mt-4 flex flex-col gap-4" noValidate>
        {editing === null && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-name`} className={LABEL}>
              <Trans>Name</Trans>
            </label>
            <input
              id={`${id}-name`}
              data-testid="smart-shelf-name"
              value={name}
              maxLength={SHELF_NAME_MAX}
              autoComplete="off"
              onChange={(e) => setName(e.target.value)}
              aria-invalid={problem?.aboutName || undefined}
              aria-describedby={problem?.aboutName ? `${id}-error` : undefined}
              className={FIELD}
            />
          </div>
        )}
        <fieldset className="min-w-0">
          <legend className={LABEL}>
            <Trans>Status</Trans>
          </legend>
          <div className="mt-1 grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {STATUS_OPTIONS.map((option) => (
              <label key={option.value} className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px]">
                <input
                  type="checkbox"
                  data-testid="smart-shelf-status"
                  data-key={option.value}
                  checked={form.statuses.includes(option.value)}
                  onChange={(e) =>
                    set({
                      statuses: e.target.checked
                        ? [...form.statuses, option.value]
                        : form.statuses.filter((s) => s !== option.value),
                    })
                  }
                  className={CHECK}
                />
                {t(option.label)}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-kind`} className={LABEL}>
              <Trans>Kind</Trans>
            </label>
            <select
              id={`${id}-kind`}
              data-testid="smart-shelf-kind"
              value={form.kind}
              onChange={(e) => set({ kind: KIND_OPTIONS.find((o) => o.value === e.target.value)?.value ?? '' })}
              className={FIELD}
            >
              {KIND_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.label)}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-rating`} className={LABEL}>
              <Trans>Rating</Trans>
            </label>
            <select
              id={`${id}-rating`}
              data-testid="smart-shelf-rating"
              value={form.rating}
              onChange={(e) => set({ rating: RATING_OPTIONS.find((o) => o.value === e.target.value)?.value ?? '' })}
              className={FIELD}
            >
              {RATING_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {t(option.label)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-author`} className={LABEL}>
            <Trans>Author</Trans>
          </label>
          <input
            id={`${id}-author`}
            data-testid="smart-shelf-author"
            value={form.author}
            maxLength={SMART_AUTHOR_MAX}
            autoComplete="off"
            onChange={(e) => set({ author: e.target.value })}
            className={FIELD}
          />
        </div>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px]">
          <input
            type="checkbox"
            data-testid="smart-shelf-audio"
            checked={form.audio}
            onChange={(e) => set({ audio: e.target.checked })}
            className={CHECK}
          />
          <Trans>Has audiobook</Trans>
        </label>
        {problem && (
          <p
            id={`${id}-error`}
            role="alert"
            data-testid="smart-shelf-error"
            className="text-[14px] text-red-700 dark:text-red-300"
          >
            {problem.text}
            {problem.signIn && <SignInAgain testId="smart-shelf-sign-in" />}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={saving} data-testid="smart-shelf-save">
            {saving ? t`Saving…` : t`Save`}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={saving}
            onClick={onClose}
            data-testid="smart-shelf-cancel"
          >
            <Trans>Cancel</Trans>
          </Button>
        </div>
      </form>
    </dialog>
  )
}
