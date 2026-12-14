import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useId, useState } from 'react'
import { useToast } from '~/client/components/Toast'
import { browserStorage } from '~/client/lib/storage-keys'
import { KeepSwitch } from './AskHistory'
import type { AskState } from './AskPanel'
import { dismissOffer, offerDismissed, offersHistory } from './history'

/** How long the note that keeping is on stays in place of the offer. */
const DONE_MS = 5_000

/**
 * The one-time offer, at the top of the conversation, to keep Ask conversations in the account. It shows once the
 * conversation has an answer, to a signed-in reader with keeping off, until this browser is told yes or no. Nothing
 * is stored before the reader turns the switch on.
 */
export function HistoryOffer({
  ask,
  signedIn,
  onSettled,
}: {
  ask: AskState
  signedIn: boolean
  /** Once the reader has answered: the offer's controls are gone, so focus goes back to the question box. */
  onSettled: () => void
}) {
  const { t } = useLingui()
  const toast = useToast()
  const headingId = useId()
  const [dismissed, setDismissed] = useState(() => offerDismissed(browserStorage()))
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => setDone(false), DONE_MS)
    return () => clearTimeout(timer)
  }, [done])

  /** Always on the page, so the note that keeping is on is announced when it appears. */
  const said = (
    <div aria-live="polite">
      {done && (
        <p
          data-testid="ask-history-offer-done"
          className="mb-4 rounded-xl border border-r-line px-3.5 py-2.5 text-[13.5px]"
        >
          <Trans>Your conversations are now kept in your account.</Trans>
        </p>
      )}
    </div>
  )
  const keep = ask.setup?.signedIn ? ask.setup.keepAskHistory : null
  if (done || !offersHistory({ signedIn, keep, thread: ask.thread, dismissed })) return said

  const dismiss = () => {
    dismissOffer(browserStorage())
    setDismissed(true)
    onSettled()
  }

  const turnOn = async () => {
    setBusy(true)
    const changed = await ask.setKeep(true)
    setBusy(false)
    if (!changed) {
      toast(t`Couldn’t turn this on. Try again.`)
      return
    }
    dismiss()
    setDone(true)
  }

  return (
    <>
      {said}
      <section
        aria-labelledby={headingId}
        data-testid="ask-history-offer"
        className="mb-4 space-y-2.5 rounded-xl border border-r-line px-3.5 py-3 text-[13.5px] leading-relaxed"
      >
        <h3 id={headingId} className="text-[14px] font-semibold">
          <Trans>Keep your conversations in your account?</Trans>
        </h3>
        <p className="text-r-muted">
          <Trans>
            Folio can keep your Ask conversations, the questions and the answers, in your account, so they follow you to
            your other devices and you can come back to them. Only you can see them, and you can delete them or turn
            this off at any time. Until then, they stay in this browser.
          </Trans>
        </p>
        <KeepSwitch
          checked={false}
          disabled={busy}
          onChange={(on) => on && void turnOn()}
          testId="ask-history-offer-keep"
        />
        <button
          type="button"
          onClick={dismiss}
          data-testid="ask-history-offer-dismiss"
          className="-ml-3 inline-flex min-h-9 items-center rounded-full px-3 text-[13px] font-medium transition hover:bg-r-line/60 eink:hover:bg-transparent"
        >
          {t`Not now`}
        </button>
      </section>
    </>
  )
}
