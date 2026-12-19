import { Trans, useLingui } from '@lingui/react/macro'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { placeLabel } from '~/client/features/highlights/highlight-text'
import type { FlashcardView } from '~/shared/flashcards/contract'
import { CardEditor } from './CardEditor'
import { dueLabel } from './dates'
import { DELETE_PROBLEM } from './flashcard-problems'
import { deleteCard, editCard } from './flashcards-client'

export function CardList({
  cards,
  onDeleted,
  onEdited,
}: {
  cards: FlashcardView[]
  onDeleted: (id: string) => void
  onEdited: (card: FlashcardView) => void
}) {
  if (!cards.length)
    return (
      <p className="text-[14.5px] text-muted" data-testid="flashcards-cards-empty">
        <Trans>No cards left in this book.</Trans>
      </p>
    )
  return (
    <ul className="divide-y divide-line">
      {cards.map((card) => (
        <CardItem key={card.id} card={card} onDeleted={() => onDeleted(card.id)} onEdited={onEdited} />
      ))}
    </ul>
  )
}

const small =
  'inline-flex min-h-9 items-center rounded-full px-3 text-[13px] font-medium transition disabled:opacity-50'
const danger = `${small} text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40`

function CardDeleteControl({
  cardId,
  confirming,
  deleting,
  onStart,
  onConfirm,
  onCancel,
}: {
  cardId: string
  confirming: boolean
  deleting: boolean
  onStart: () => void
  onConfirm: () => void
  onCancel: () => void
}) {
  if (!confirming) {
    return (
      <button type="button" onClick={onStart} className={danger} data-testid="flashcards-card-delete" data-key={cardId}>
        <Trans>
          Delete<span className="sr-only"> this card</span>
        </Trans>
      </button>
    )
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="text-ink">
        <Trans>Delete this card?</Trans>
      </span>
      <button
        type="button"
        onClick={onConfirm}
        disabled={deleting}
        className={danger}
        data-testid="flashcards-card-delete-confirm"
        data-key={cardId}
      >
        <Trans>Delete</Trans>
      </button>
      <button
        type="button"
        onClick={onCancel}
        className={`${small} text-ink hover:bg-panel/60`}
        data-testid="flashcards-card-delete-cancel"
        data-key={cardId}
      >
        <Trans>Cancel</Trans>
      </button>
    </span>
  )
}

function CardViewItem({
  card,
  editButton,
  onEdit,
  onDeleted,
}: {
  card: FlashcardView
  editButton: RefObject<HTMLButtonElement | null>
  onEdit: () => void
  onDeleted: () => void
}) {
  const { t, i18n } = useLingui()
  const [confirming, setConfirming] = useState(false)
  const [state, setState] = useState<'idle' | 'deleting' | 'failed'>('idle')
  const place = card.source ? placeLabel(i18n, card.source.label) : ''

  const remove = async () => {
    setState('deleting')
    const result = await deleteCard(card.id)
    if (result.ok || result.problem === 'not_found') onDeleted()
    else setState('failed')
  }

  return (
    <li className="py-4 text-[14.5px] first:pt-0 last:pb-0" data-testid="flashcards-card" data-key={card.id}>
      <p className="font-semibold text-ink [overflow-wrap:anywhere]">{card.front}</p>
      <p className="mt-1 leading-relaxed whitespace-pre-line text-muted [overflow-wrap:anywhere]">{card.back}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
        {card.source && (
          <AppLink
            href={card.source.pageHref}
            preload={false}
            data-testid="flashcards-card-source"
            data-key={card.id}
            className="text-accent underline-offset-2 hover:underline"
          >
            {t`From ${place}`}
          </AppLink>
        )}
        <span suppressHydrationWarning data-testid="flashcards-card-due" data-key={card.id}>
          {t(dueLabel(card.dueAt, new Date(), i18n.locale))}
        </span>
        <button
          ref={editButton}
          type="button"
          onClick={onEdit}
          className={`${small} text-ink hover:bg-panel/60`}
          data-testid="flashcards-card-edit"
          data-key={card.id}
        >
          <Trans>
            Edit<span className="sr-only"> this card</span>
          </Trans>
        </button>
        <CardDeleteControl
          cardId={card.id}
          confirming={confirming}
          deleting={state === 'deleting'}
          onStart={() => setConfirming(true)}
          onConfirm={() => void remove()}
          onCancel={() => {
            setConfirming(false)
            setState('idle')
          }}
        />
      </div>
      {state === 'failed' && (
        <p
          role="alert"
          className="mt-1 text-[13px] text-ink"
          data-testid="flashcards-card-delete-error"
          data-key={card.id}
        >
          {t(DELETE_PROBLEM)}
        </p>
      )}
    </li>
  )
}

function CardItem({
  card,
  onDeleted,
  onEdited,
}: {
  card: FlashcardView
  onDeleted: () => void
  onEdited: (card: FlashcardView) => void
}) {
  const [editing, setEditing] = useState(false)
  const editButton = useRef<HTMLButtonElement>(null)
  /** Set when the editor closes, so focus goes back to Edit once the card is shown again. */
  const refocus = useRef(false)

  useEffect(() => {
    if (editing || !refocus.current) return
    refocus.current = false
    editButton.current?.focus()
  }, [editing])

  const close = () => {
    refocus.current = true
    setEditing(false)
  }

  if (editing) {
    return (
      <li className="py-4 text-[14.5px] first:pt-0 last:pb-0" data-testid="flashcards-card" data-key={card.id}>
        <CardEditor
          initial={{ front: card.front, back: card.back }}
          look="page"
          onCancel={close}
          onSave={async (text) => {
            const result = await editCard(card.id, text)
            if (!result.ok) return result.problem
            onEdited(result.value)
            close()
            return null
          }}
        />
      </li>
    )
  }

  return <CardViewItem card={card} editButton={editButton} onEdit={() => setEditing(true)} onDeleted={onDeleted} />
}
