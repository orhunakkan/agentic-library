import { useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { visitOf } from '~/client/features/reader/continue-reading'
import { isEmbedded } from '~/client/lib/embed'
import { browserStorage } from '~/client/lib/storage-keys'
import { getAskSetup, getReadingPlace } from '~/server/account-functions'
import type { ReaderView } from '~/shared/content/reader-view'
import { type AiProvider, providerName } from '~/shared/lib/ai-models'
import {
  dismissedRecap,
  dismissRecap,
  lastReadAt,
  readEnough,
  recapDue,
  recapOffersOn,
  recapOfferText,
} from './recap-offer'

interface Shown {
  lastRead: number
  provider: AiProvider
  /** The page the offer was made on: it goes once the reader turns the page and reads on. */
  path: string
}

async function checkRecapOffer(book: string, getView: () => ReaderView, isLive: () => boolean): Promise<Shown | null> {
  /** The reader remembers the page in its own effect, which runs after this one, so read the visit a tick later. */
  await Promise.resolve()
  if (!isLive()) return null
  const visit = visitOf(book)
  const opened = getView()
  if (!visit || visit.viewedAt !== visit.openedAt) return null
  const storage = browserStorage()
  if (!recapOffersOn(storage) || !readEnough(opened)) return null
  const now = Date.now()
  const due = (lastRead: number | null, dismissedFor: number | null) =>
    recapDue({ lastRead, now, readEnough: true, enabled: true, dismissedFor })
  /** Another device's newer place can only shorten the gap, so a short gap here needs no request. */
  if (visit.before > 0 && !due(visit.before, null)) return null
  const answer = await getReadingPlace({ data: { book } })
  /** Only the account knows of reads on the reader's other devices, so without its answer there is no offer. */
  if (!isLive() || answer.state !== 'ready') return null
  const accountAt = answer.place?.at ?? null
  const lastRead = lastReadAt({ localBefore: visit.before, accountAt, openedAt: visit.openedAt })
  if (lastRead === null || !due(lastRead, dismissedRecap(storage, book))) return null
  const setup = await getAskSetup()
  /** A reader who has read on while the answers came has passed the first page of the visit. */
  if (!isLive() || !setup.signedIn || !setup.hasKey || getView().canonicalPath !== opened.canonicalPath) return null
  return { lastRead, provider: setup.provider, path: opened.canonicalPath }
}

/**
 * Offers a recap of the book so far to a reader back after a week or more, on the first page of their visit. It asks
 * the account only when this device's own gap is already long enough, and Ask's setup only when a recap is due, so
 * most book opens make no request. Nothing goes to the AI until the reader presses Recap.
 */
export function RecapOffer({
  view,
  signedIn,
  online,
  offline,
  embedded,
  onRecap,
}: {
  view: ReaderView
  signedIn: boolean
  /** The browser has a connection, from the reader's `useOnline`. */
  online: boolean
  /** The book is an offline copy. */
  offline: boolean
  embedded: boolean
  onRecap: () => void
}) {
  const { t } = useLingui()
  const [shown, setShown] = useState<Shown | null>(null)
  const latest = useRef(view)
  latest.current = view
  const book = view.book.slug

  useEffect(() => {
    if (!signedIn || offline || !online || embedded || isEmbedded()) {
      setShown(null)
      return
    }
    let live = true
    void checkRecapOffer(
      book,
      () => latest.current,
      () => live,
    )
      .then((offer) => {
        if (live && offer) setShown(offer)
      })
      .catch(() => {})
    return () => {
      live = false
      setShown(null)
    }
  }, [book, signedIn, offline, online, embedded])

  useEffect(() => {
    setShown((current) => (current && current.path !== view.canonicalPath ? null : current))
  }, [view.canonicalPath])

  const visible = shown !== null && shown.path === view.canonicalPath ? shown : null
  const provider = visible ? providerName(visible.provider) : ''
  const recap = () => {
    setShown(null)
    onRecap()
  }
  const dismiss = () => {
    if (visible) dismissRecap(browserStorage(), book, visible.lastRead)
    setShown(null)
  }

  /**
   * The status stays on the page when empty, so a screen reader announces the offer when its text arrives, with the
   * line on whose key it uses and what it sends.
   */
  return (
    <div className={visible ? 'px-5 pt-4 sm:px-10 md:px-6 md:pt-6 min-[900px]:clear-right' : undefined}>
      <div
        className={
          visible
            ? 'mx-auto flex max-w-(--reader-measure) flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-r-line bg-r-paper py-2 pr-2 pl-4 font-sans text-r-ink shadow-sm'
            : undefined
        }
      >
        <div role="status" className={visible ? 'min-w-[12rem] flex-1 py-1.5' : undefined}>
          <p data-testid="recap-offer" className={visible ? 'text-[14.5px] leading-snug' : 'sr-only'}>
            {visible ? t(recapOfferText(visible.lastRead, Date.now())) : ''}
          </p>
          {visible && (
            <p className="mt-0.5 text-[12.5px] leading-snug text-r-muted">
              {visible.provider === 'compatible'
                ? t`Uses your endpoint, with the pages up to here.`
                : t`Uses your ${provider} key, with the pages up to here.`}
            </p>
          )}
        </div>
        {visible && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={recap}
              data-testid="recap-offer-go"
              className="inline-flex h-11 items-center gap-1.5 rounded-full bg-r-accent px-4 text-[14.5px] font-semibold text-r-paper transition hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-r-accent"
            >
              {t`Recap`}
            </button>
            <button
              type="button"
              aria-label={t`Not now`}
              onClick={dismiss}
              data-testid="recap-offer-dismiss"
              className="grid size-11 place-items-center rounded-full text-r-muted transition hover:bg-r-line/50 eink:hover:bg-transparent hover:text-r-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-r-accent"
            >
              <X className="size-[18px]" aria-hidden />
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
