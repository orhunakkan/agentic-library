import { Trans, useLingui } from '@lingui/react/macro'
import { ListFilter, Pencil, Trash2 } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { Button } from '~/client/features/account/ui'
import { QueueShelf } from '~/client/features/listen-queue/QueueShelf'
import { isSmartShelf } from '~/shared/shelves/contract'
import { cleanShelfName, SHELF_NAME_MAX } from '~/shared/shelves/shelves'
import { SmartShelfDialog } from './SmartShelfDialog'
import { findByName, problemMessage } from './shelf-list'
import type { ShelfItem } from './shelf-store'
import type { ShelfProblem } from './shelves-client'
import type { ShelvesApi } from './use-shelves'

const textButton =
  'inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-[13.5px] font-semibold text-subtle transition hover:bg-panel hover:text-ink'

export interface ShelfActionsParts {
  heading: ReactNode
  actions: ReactNode
  notice: ReactNode
}

interface RenameDraft {
  id: number
  initial: string
  error: string | null
}

function ShelfRenameForm({
  shelf,
  shelves,
  titleId,
  initial,
  initialError,
  onSubmit,
  onCancel,
}: {
  shelf: ShelfItem
  shelves: readonly ShelfItem[]
  titleId: string
  initial: string
  initialError: string | null
  onSubmit: (attempted: string, cleaned: string) => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const errorId = `${useId()}-rename-error`
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState<string | null>(initialError)
  const input = useRef<HTMLInputElement>(null)
  const cleaned = cleanShelfName(draft)

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  function save(event: FormEvent) {
    event.preventDefault()
    if (!cleaned) return
    if (cleaned === shelf.name) return onCancel()
    const clash = findByName(shelves, cleaned)
    if (clash && clash.id !== shelf.id) {
      setError(t(problemMessage('duplicate', { name: clash.name })))
      return
    }
    onSubmit(draft, cleaned)
  }

  return (
    <form onSubmit={save} className="flex min-w-0 flex-wrap items-center gap-2">
      <label htmlFor={titleId} className="sr-only">
        <Trans>Shelf name</Trans>
      </label>
      <input
        ref={input}
        id={titleId}
        data-testid="shelf-rename-input"
        value={draft}
        maxLength={SHELF_NAME_MAX}
        onChange={(event) => {
          setDraft(event.target.value)
          setError(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onCancel()
          }
        }}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="h-11 w-[min(320px,100%)] rounded-xl border border-line bg-surface px-3 font-display text-[20px] font-bold text-ink outline-none focus:border-accent focus:ring-4 focus:ring-accent/15"
      />
      <Button
        type="submit"
        disabled={!cleaned}
        data-testid="shelf-rename-save"
        className="h-11 px-4 text-[14px] disabled:opacity-50"
      >
        <Trans>Save</Trans>
      </Button>
      <Button
        type="button"
        variant="secondary"
        onClick={onCancel}
        data-testid="shelf-rename-cancel"
        className="h-11 px-4 text-[14px]"
      >
        <Trans>Cancel</Trans>
      </Button>
      {error && (
        <p
          id={errorId}
          role="alert"
          data-testid="shelf-rename-error"
          className="basis-full text-[14px] text-red-700 dark:text-red-300"
        >
          {error}
        </p>
      )}
    </form>
  )
}

function DeleteShelfDialog({
  open,
  shelfName,
  onRemove,
  onDone,
  onCancel,
}: {
  open: boolean
  shelfName: string
  onRemove: () => Promise<ShelfProblem | null>
  onDone: (problem: ShelfProblem | null) => void
  onCancel: () => void
}) {
  const id = useId()
  const [deleting, setDeleting] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) {
      element.showModal()
      element.querySelector<HTMLButtonElement>('[data-cancel]')?.focus()
    }
    if (!open && element.open) element.close()
  }, [open])

  async function confirm() {
    setDeleting(true)
    const problem = await onRemove()
    setDeleting(false)
    onDone(problem)
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-delete-title`}
      aria-describedby={`${id}-delete-text`}
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
      className="m-auto max-w-[min(420px,calc(100vw-32px))] rounded-[22px] border border-line bg-surface p-6 text-ink backdrop:bg-black/40"
    >
      <h2 id={`${id}-delete-title`} className="font-display text-[20px] font-bold">
        <Trans>Delete “{shelfName}”?</Trans>
      </h2>
      <p id={`${id}-delete-text`} className="mt-2 text-[15px] leading-relaxed text-body">
        <Trans>The books stay in your library.</Trans>
      </p>
      <div className="mt-5 flex flex-wrap gap-3">
        <Button type="button" variant="danger" disabled={deleting} onClick={confirm} data-testid="shelf-delete-confirm">
          <Trans>Delete shelf</Trans>
        </Button>
        <Button data-cancel type="button" variant="secondary" onClick={onCancel} data-testid="shelf-delete-cancel">
          <Trans>Cancel</Trans>
        </Button>
      </div>
    </dialog>
  )
}

export function ShelfActions({
  shelf,
  titleId,
  api,
  onDeleted,
  children,
}: {
  shelf: ShelfItem
  titleId: string
  api: Pick<ShelvesApi, 'shelves' | 'rename' | 'remove' | 'setRules'>
  onDeleted: () => void
  children: (parts: ShelfActionsParts) => ReactNode
}) {
  const { t } = useLingui()
  const [rename, setRename] = useState<RenameDraft | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [editingRules, setEditingRules] = useState(false)
  const renameButton = useRef<HTMLButtonElement>(null)
  const deleteButton = useRef<HTMLButtonElement>(null)
  const renameAttempt = useRef(0)

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset only when the row shows another shelf
  useEffect(() => {
    setRename(null)
    setDeleteError(null)
    setConfirming(false)
    setEditingRules(false)
  }, [shelf.id])

  const closeRename = () => {
    setRename(null)
    requestAnimationFrame(() => renameButton.current?.focus())
  }

  async function submitRename(attempted: string, cleaned: string) {
    closeRename()
    const problem = await api.rename(shelf.key, cleaned)
    if (problem && problem !== 'not_found') {
      renameAttempt.current += 1
      setRename({ id: renameAttempt.current, initial: attempted, error: t(problemMessage(problem, { name: cleaned })) })
    }
  }

  const cancelDelete = () => {
    setConfirming(false)
    deleteButton.current?.focus()
  }

  function finishDelete(problem: ShelfProblem | null) {
    setConfirming(false)
    if (problem) {
      setDeleteError(t`Couldn’t delete the shelf. Try again.`)
      deleteButton.current?.focus()
      return
    }
    onDeleted()
  }

  const heading = rename ? (
    <ShelfRenameForm
      key={rename.id}
      shelf={shelf}
      shelves={api.shelves}
      titleId={titleId}
      initial={rename.initial}
      initialError={rename.error}
      onSubmit={(attempted, cleaned) => void submitRename(attempted, cleaned)}
      onCancel={closeRename}
    />
  ) : (
    <h2
      id={titleId}
      data-testid="shelf-name"
      className="font-display text-[26px] leading-tight font-bold tracking-[-0.02em] text-ink"
    >
      {shelf.name}
    </h2>
  )

  const actions = (
    <span className="flex flex-wrap items-center gap-1 sm:ml-auto">
      {isSmartShelf(shelf) && (
        <button
          type="button"
          data-testid="smart-shelf-edit"
          onClick={() => {
            setDeleteError(null)
            setEditingRules(true)
          }}
          className={textButton}
        >
          <ListFilter className="size-3.5" aria-hidden />
          <Trans>Edit rules</Trans>
        </button>
      )}
      {editingRules && isSmartShelf(shelf) && (
        <SmartShelfDialog
          shelves={api.shelves}
          initial={shelf.rules}
          editing={shelf.name}
          onSave={(_, rules) => api.setRules(shelf.key, rules)}
          onClose={() => setEditingRules(false)}
        />
      )}
      {/** A smart shelf's books are picked by the library page, so the server can't queue them (#102). */}
      {!isSmartShelf(shelf) && !shelf.pending && <QueueShelf shelf={shelf.id} className={textButton} />}
      {!rename && (
        <button
          ref={renameButton}
          type="button"
          data-testid="shelf-rename"
          onClick={() => {
            setDeleteError(null)
            renameAttempt.current += 1
            setRename({ id: renameAttempt.current, initial: shelf.name, error: null })
          }}
          className={textButton}
        >
          <Pencil className="size-3.5" aria-hidden />
          <Trans>Rename</Trans>
        </button>
      )}
      <button
        ref={deleteButton}
        type="button"
        data-testid="shelf-delete"
        onClick={() => {
          setDeleteError(null)
          setConfirming(true)
        }}
        className={textButton}
      >
        <Trash2 className="size-3.5" aria-hidden />
        <Trans>Delete</Trans>
      </button>
      <DeleteShelfDialog
        open={confirming}
        shelfName={shelf.name}
        onRemove={() => api.remove(shelf.key)}
        onDone={finishDelete}
        onCancel={cancelDelete}
      />
    </span>
  )

  const notice = deleteError && (
    <p role="alert" data-testid="shelf-delete-error" className="mt-2 text-[14px] text-red-700 dark:text-red-300">
      {deleteError}
    </p>
  )

  return children({ heading, actions, notice })
}
