import { Switch } from '@base-ui/react/switch'
import { Trans, useLingui } from '@lingui/react/macro'
import { ArrowLeft, Trash2 } from 'lucide-react'
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { useToast } from '~/client/components/Toast'
import type { AskThreadSummary } from '~/shared/ask/thread-contract'
import { switchRoot, switchThumb } from '../ask-voice/MicButton'
import type { AskState } from './AskPanel'
import { threadMeta } from './history'

const textButton =
  'inline-flex min-h-9 items-center rounded-full px-3 text-[13px] font-medium transition hover:bg-r-line/60 eink:hover:bg-transparent disabled:opacity-50'

/** The switch that keeps Ask conversations in the account, as History and the one-time offer both show it. */
export function KeepSwitch({
  checked,
  disabled = false,
  onChange,
  testId,
}: {
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
  testId: string
}) {
  const { t } = useLingui()
  const label = t`Keep conversations in your account`
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: Switch.Root renders the switch button this label wraps
    <label className="flex cursor-pointer items-center justify-between gap-3 text-[13.5px] text-r-ink">
      <span>{label}</span>
      <Switch.Root
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next)}
        aria-label={label}
        data-testid={testId}
        className={switchRoot}
      >
        <Switch.Thumb className={switchThumb} />
      </Switch.Root>
    </label>
  )
}

/**
 * This book's Ask conversations kept in the account, in place of the conversation: open one, delete one after a
 * confirm step, or turn keeping on or off. With keeping off it shows only the switch. Escape or Back returns to the
 * conversation.
 */
export function AskHistory({ ask, onClose }: { ask: AskState; onClose: () => void }) {
  const { t } = useLingui()
  const toast = useToast()
  const headingId = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const keeping = ask.keptIn === 'account'
  /** Until the setup says, it isn't known whether keeping is on, so neither state is shown. */
  const known = ask.setup !== null
  const [threads, setThreads] = useState<AskThreadSummary[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [version, setVersion] = useState(0)
  const [turningOff, setTurningOff] = useState(false)
  const [busy, setBusy] = useState(false)
  const { listThreads } = ask

  useEffect(() => heading.current?.focus(), [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is how Try again asks again
  useEffect(() => {
    if (!keeping) return
    let live = true
    setFailed(false)
    void listThreads().then((listed) => {
      if (!live) return
      if (listed?.ok) setThreads(listed.value.threads)
      else setFailed(true)
    })
    return () => {
      live = false
    }
  }, [keeping, listThreads, version])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    event.preventDefault()
    onClose()
  }

  const setKeep = async (keep: boolean, deleteKept = false) => {
    setBusy(true)
    const changed = await ask.setKeep(keep, deleteKept)
    setBusy(false)
    if (!changed) {
      toast(t`Couldn’t change this setting. Try again.`)
      return
    }
    setTurningOff(false)
    /** The button pressed is gone, so focus stays in History, where Escape still leads back. */
    heading.current?.focus()
  }

  const open = async (id: string) => {
    if (await ask.openThread(id)) onClose()
    else toast(t`Couldn’t open this conversation.`)
  }

  const remove = async (id: string) => {
    if (await ask.removeThread(id)) {
      setThreads((list) => list?.filter((t) => t.id !== id) ?? null)
      heading.current?.focus()
    } else toast(t`Couldn’t delete this conversation.`)
  }

  return (
    <section
      aria-labelledby={headingId}
      onKeyDown={onKeyDown}
      className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4"
      data-testid="ask-history-view"
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onClose}
          aria-label={t`Back to the conversation`}
          data-testid="ask-history-back"
          className="-ml-2 grid size-9 shrink-0 place-items-center rounded-full transition hover:bg-r-line/60 eink:hover:bg-transparent"
        >
          <ArrowLeft className="size-4.5" aria-hidden />
        </button>
        <h3 id={headingId} ref={heading} tabIndex={-1} className="text-[15px] font-semibold outline-none">
          {t`Your conversations`}
        </h3>
      </div>

      {keeping && (
        <ThreadList
          threads={threads}
          failed={failed}
          openId={ask.threadId}
          onOpen={open}
          onDelete={remove}
          onRetry={() => setVersion((v) => v + 1)}
        />
      )}
      {keeping && (
        <p className="text-[12.5px] text-r-muted">
          <Trans>Folio keeps your latest 50 conversations for each book.</Trans>
        </p>
      )}

      <div className="space-y-2 border-t border-r-line pt-4">
        {!known && (
          <p className="animate-pulse text-[13.5px] text-r-muted">
            <Trans>Loading your conversations…</Trans>
          </p>
        )}
        <KeepSwitch
          checked={keeping && !turningOff}
          disabled={busy || !known}
          onChange={(on) => (on ? void setKeep(true) : setTurningOff(true))}
          testId="ask-history-keep"
        />
        {known && !keeping && (
          <p className="text-[12.5px] text-r-muted" data-testid="ask-history-browser-only">
            <Trans>Your conversations are kept in this browser only.</Trans>
          </p>
        )}
        {keeping && turningOff && (
          <TurnOff
            busy={busy}
            onChoose={(deleteKept) => void setKeep(false, deleteKept)}
            onCancel={() => setTurningOff(false)}
          />
        )}
      </div>
    </section>
  )
}

function ThreadList({
  threads,
  failed,
  openId,
  onOpen,
  onDelete,
  onRetry,
}: {
  threads: AskThreadSummary[] | null
  failed: boolean
  openId: string | null
  onOpen: (id: string) => void
  onDelete: (id: string) => Promise<void>
  onRetry: () => void
}) {
  const { t } = useLingui()
  if (failed) {
    return (
      <div className="text-[13.5px]" role="alert">
        <p>
          <Trans>Couldn’t load your conversations.</Trans>
        </p>
        <button type="button" onClick={onRetry} className={`${textButton} -ml-3 text-r-accent`}>
          {t`Try again`}
        </button>
      </div>
    )
  }
  if (!threads)
    return (
      <p className="animate-pulse text-[13.5px] text-r-muted">
        <Trans>Loading your conversations…</Trans>
      </p>
    )
  if (threads.length === 0) {
    return (
      <p className="text-[13.5px] text-r-muted">
        <Trans>Your conversations about this book will appear here.</Trans>
      </p>
    )
  }
  return (
    <ol aria-label={t`Conversations about this book`} data-testid="ask-history-list" className="space-y-1">
      {threads.map((summary) => (
        <ThreadRow
          key={summary.id}
          summary={summary}
          open={summary.id === openId}
          onOpen={() => onOpen(summary.id)}
          onDelete={() => onDelete(summary.id)}
        />
      ))}
    </ol>
  )
}

function ThreadRow({
  summary,
  open,
  onOpen,
  onDelete,
}: {
  summary: AskThreadSummary
  open: boolean
  onOpen: () => void
  onDelete: () => Promise<void>
}) {
  const { t, i18n } = useLingui()
  const { title } = summary
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const deleteButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const asked = useRef(false)

  useEffect(() => {
    if (confirming) cancelButton.current?.focus()
    else if (asked.current) deleteButton.current?.focus()
  }, [confirming])

  const confirm = async () => {
    setDeleting(true)
    await onDelete()
    setDeleting(false)
    setConfirming(false)
  }

  return (
    <li data-testid="ask-history-thread" data-key={summary.id} className="rounded-xl border border-r-line">
      {confirming ? (
        <fieldset className="space-y-2 px-3.5 py-2.5 text-[13.5px]">
          <legend className="float-left mb-2 w-full">
            <Trans>Delete this conversation? This can’t be undone.</Trans>
          </legend>
          <div className="clear-both flex gap-2">
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={deleting}
              data-testid="ask-history-delete-confirm"
              className="inline-flex min-h-9 items-center rounded-full bg-r-accent px-3.5 text-[13px] font-semibold text-r-paper transition hover:brightness-105 disabled:opacity-50"
            >
              {t`Delete`}
            </button>
            <button
              type="button"
              ref={cancelButton}
              onClick={() => setConfirming(false)}
              data-testid="ask-history-delete-cancel"
              className={textButton}
            >
              {t`Cancel`}
            </button>
          </div>
        </fieldset>
      ) : (
        <div className="flex items-start gap-1">
          <button
            type="button"
            onClick={onOpen}
            aria-current={open || undefined}
            data-testid="ask-history-open"
            className="min-w-0 flex-1 rounded-xl px-3.5 py-2.5 text-left transition hover:bg-r-line/40 eink:hover:bg-transparent"
          >
            <span className="block text-[14px] leading-snug [overflow-wrap:anywhere]">{summary.title}</span>
            <span className="mt-0.5 block text-[12px] text-r-muted">
              {t(threadMeta(summary, i18n.locale))}
              {open && <span className="ml-2 font-medium text-r-accent">{t`Open now`}</span>}
            </span>
          </button>
          <button
            type="button"
            ref={deleteButton}
            onClick={() => {
              asked.current = true
              setConfirming(true)
            }}
            aria-label={t`Delete “${title}”`}
            data-testid="ask-history-delete"
            className="m-1 grid size-9 shrink-0 place-items-center rounded-full text-r-muted transition hover:bg-r-line/60 eink:hover:bg-transparent hover:text-r-ink"
          >
            <Trash2 className="size-4" aria-hidden />
          </button>
        </div>
      )}
    </li>
  )
}

function TurnOff({
  busy,
  onChoose,
  onCancel,
}: {
  busy: boolean
  onChoose: (deleteKept: boolean) => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  /** Cancel, the choice that changes nothing, has focus first. */
  const cancel = useRef<HTMLButtonElement>(null)
  useEffect(() => cancel.current?.focus(), [])
  return (
    <fieldset
      className="space-y-2 rounded-xl border border-r-line px-3.5 py-3 text-[13.5px]"
      data-testid="ask-history-off"
    >
      <legend className="float-left mb-2 w-full">
        <Trans>Stop keeping conversations in your account? You can also delete the ones already kept.</Trans>
      </legend>
      <div className="clear-both flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onChoose(true)}
          disabled={busy}
          data-testid="ask-history-off-delete"
          className={`${textButton} border border-r-line`}
        >
          {t`Turn off and delete them`}
        </button>
        <button
          type="button"
          onClick={() => onChoose(false)}
          disabled={busy}
          data-testid="ask-history-off-keep"
          className={`${textButton} border border-r-line`}
        >
          {t`Turn off and keep them`}
        </button>
        <button
          type="button"
          ref={cancel}
          onClick={onCancel}
          data-testid="ask-history-off-cancel"
          className={textButton}
        >
          {t`Cancel`}
        </button>
      </div>
    </fieldset>
  )
}
