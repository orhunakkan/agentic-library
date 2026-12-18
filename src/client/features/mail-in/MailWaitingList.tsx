import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg, plural } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { articleFailureText } from '~/client/features/articles/article-messages'
import { loadSaver } from '~/client/features/articles/article-saver'
import type { ArticleFailure } from '~/client/features/articles/articles-client'
import { useMounted } from '~/client/lib/use-mounted'
import type { InstanceLimits } from '~/shared/limits/limits'
import type { MailItemView } from '~/shared/mail-in/contract'
import { discardMailItem, openMailItem } from './mail-client'
import { type MailSaveOutcome, saveMailItems } from './use-mail-saver'

/**
 * Where each waiting newsletter is: held for the reader to choose (one whose sender wasn't verified, until Save), being
 * saved, failed (and why), or gone from the list.
 */
type ItemState =
  | { kind: 'held'; discardFailed?: boolean }
  | { kind: 'saving' }
  | { kind: 'failed'; failure: ArticleFailure; discardFailed?: boolean }
  | { kind: 'gone' }

type ShownItemState = Extract<ItemState, { kind: 'held' | 'failed' }>

const textButton =
  'font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent'

export const savingText = (count: number) =>
  msg`Saving ${plural(count, { one: '# newsletter', other: '# newsletters' })} from your email…`

/** Records a failed discard on a held or failed newsletter without disturbing one that is saving or already gone. */
function markDiscardFailed(now: Record<string, ItemState>, id: string): Record<string, ItemState> {
  const state = now[id]
  if (state?.kind === 'failed') return { ...now, [id]: { ...state, discardFailed: true } }
  if (state === undefined || state.kind === 'held') return { ...now, [id]: { kind: 'held', discardFailed: true } }
  return now
}

/** The alert message for a newsletter whose save or discard failed, or null when it is simply held. */
function alertMessage(state: ShownItemState, i18n: I18n): MessageDescriptor | null {
  if (state.discardFailed) return msg`Couldn’t discard it. Try again.`
  if (state.kind === 'failed') return articleFailureText(state.failure, i18n)
  return null
}

function MailWaitingItem({
  item,
  state,
  onSave,
  onDiscard,
}: {
  item: MailItemView
  state: ShownItemState
  onSave: () => void
  onDiscard: () => void
}) {
  const { t, i18n } = useLingui()
  const subject = item.subject || t`No subject`
  const sender = item.sender.name || item.sender.address
  const alert = alertMessage(state, i18n)
  const held = state.kind === 'held'
  return (
    <li
      className="rounded-xl border border-line bg-surface px-4 py-3 text-[14.5px]"
      data-testid="mail-item"
      data-key={item.id}
    >
      <p className="font-semibold text-ink [overflow-wrap:anywhere]">
        <Trans>
          {subject}
          <span className="font-normal text-muted"> · from {sender}</span>
        </Trans>
      </p>
      {!item.senderVerified && (
        <p className="mt-1 font-semibold text-ink" data-testid="mail-unverified">
          {t`Sender not verified`}
        </p>
      )}
      {alert ? (
        <p className="mt-1 text-body" role="alert">
          {t(alert)}
        </p>
      ) : (
        <p className="mt-1 text-body">
          {t`Folio couldn’t confirm who sent it, so it wasn’t saved. Save it only if you expected it.`}
        </p>
      )}
      <div className="mt-2 flex gap-5">
        <button
          type="button"
          className={textButton}
          aria-label={held ? t`Save ${subject}` : t`Retry ${subject}`}
          onClick={onSave}
          data-testid={held ? 'mail-item-save' : 'mail-item-retry'}
        >
          {held ? t`Save` : t`Retry`}
        </button>
        <button
          type="button"
          className={textButton}
          aria-label={t`Discard ${subject}`}
          onClick={onDiscard}
          data-testid="mail-item-discard"
        >
          {t`Discard`}
        </button>
      </div>
    </li>
  )
}

/**
 * The newsletters emailed to the reader, which the Articles page saves as articles once it is hydrated, one at a time,
 * through the same article saver as a web page. It shows how many are left while it works, then each that failed, with
 * Retry and Discard. A saved one refreshes the page's list, where it appears as an article. A newsletter whose sender
 * wasn't verified may come from anyone, so it isn't saved by itself: it waits, marked, with Save and Discard.
 */
export function MailWaitingList({
  items,
  imageBytesUsed,
  limits,
}: {
  items: readonly MailItemView[]
  imageBytesUsed: number
  limits: InstanceLimits
}) {
  const { t } = useLingui()
  const router = useRouter()
  /** Save and Discard need JavaScript, so a held newsletter shows only once the page is running. */
  const mounted = useMounted()
  const [states, setStates] = useState<Record<string, ItemState>>({})
  const started = useRef(false)

  const settle = (id: string, outcome: MailSaveOutcome) => {
    setStates((now) => ({
      ...now,
      [id]: outcome.kind === 'failed' ? { kind: 'failed', failure: outcome.failure } : { kind: 'gone' },
    }))
    if (outcome.kind === 'saved') void router.invalidate()
  }

  const save = async (ids: readonly string[]) => {
    setStates((now) => ({ ...now, ...Object.fromEntries(ids.map((id) => [id, { kind: 'saving' }])) }))
    try {
      const saver = await loadSaver()
      const budget = { imageBytesUsed, userPictureBytes: limits.userPictureBytes }
      await saveMailItems(ids, { saver, open: openMailItem, discard: discardMailItem, budget }, settle)
    } catch {
      for (const id of ids) settle(id, { kind: 'failed', failure: { problem: 'failed' } })
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the newsletters waiting when the page opens are saved once; a refreshed list adds none.
  useEffect(() => {
    const verified = items.filter((item) => item.senderVerified)
    if (started.current || verified.length === 0) return
    started.current = true
    void save(verified.map((item) => item.id))
  }, [])

  const discard = async (id: string) => {
    if (await discardMailItem(id)) setStates((now) => ({ ...now, [id]: { kind: 'gone' } }))
    else setStates((now) => markDiscardFailed(now, id))
  }

  const saving = items.filter((item) => states[item.id]?.kind === 'saving').length
  /** The failures, and the unverified newsletters the reader hasn't chosen for yet, in the order they came. */
  const shown = items.flatMap((item) => {
    const state = states[item.id] ?? (item.senderVerified || !mounted ? undefined : { kind: 'held' as const })
    return state?.kind === 'failed' || state?.kind === 'held' ? [{ item, state }] : []
  })
  if (!saving && !shown.length) return null
  return (
    <div className="mt-6" data-testid="mail-waiting">
      {saving > 0 && (
        <p className="text-[14.5px] text-muted" aria-live="polite" data-testid="mail-saving">
          {t(savingText(saving))}
        </p>
      )}
      {shown.length > 0 && (
        <ul className="mt-3 flex flex-col gap-3">
          {shown.map(({ item, state }) => (
            <MailWaitingItem
              key={item.id}
              item={item}
              state={state}
              onSave={() => void save([item.id])}
              onDiscard={() => void discard(item.id)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
