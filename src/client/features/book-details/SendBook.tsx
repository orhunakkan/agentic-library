import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Share2 } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { cn } from '~/client/lib/cn'
import {
  browserNavigator,
  canShareEpub,
  EPUB_TYPE,
  type FetchProblem,
  fetchFile,
  openShareSheet,
  type ShareNavigator,
} from '~/client/lib/share-file'
import { useMounted } from '~/client/lib/use-mounted'
import { BOOK_DOWNLOADS_PER_HOUR } from '~/shared/import/limits'
import { chooserButton } from './CoverChooser'

/** Where each reader takes a file, as their own help pages say. */
export const SEND_TO_KINDLE_URL = 'https://www.amazon.com/sendtokindle'
export const KOBO_DROPBOX_URL =
  'https://help.kobo.com/hc/en-us/articles/360033830114-Add-books-to-your-eReader-using-Dropbox'
export const KOBO_DRIVE_URL =
  'https://help.kobo.com/hc/en-us/articles/15335985512983-Add-books-to-your-eReader-using-Google-Drive'
export const KOBO_USB_URL =
  'https://help.kobo.com/hc/en-us/articles/360024775093-Add-non-protected-PDF-and-ePub-files-to-your-Kobo-eReader-using-your-computer'

const downloads = BOOK_DOWNLOADS_PER_HOUR

const FETCH_PROBLEMS: Record<FetchProblem, MessageDescriptor> = {
  limited: msg`You’ve downloaded ${downloads} books in the last hour. Try again later.`,
  'signed-out': msg`You’ve been signed out. Sign in and try again.`,
  failed: msg`Couldn’t prepare the EPUB. Try again.`,
}
const SHARE_FAILED = msg`Couldn’t share the EPUB. Try again.`
const READY = msg`The EPUB is ready. Press Share now.`
const UNSUPPORTED = msg`This browser can’t share an EPUB. Follow the steps for your reader.`

/**
 * `idle` has no file; `preparing` is fetching it, or has the share sheet open; `ready` keeps the file for the next
 * press; `unsupported` is a browser that refused the EPUB on a fresh tap, so it won't share one.
 */
export type EpubShareState = 'idle' | 'preparing' | 'ready' | 'unsupported'

export interface EpubShare {
  state: EpubShareState
  /** What the status line says: the file is ready, or what went wrong. */
  message: MessageDescriptor | null
  /** Whether the message is a problem rather than a step. */
  problem: boolean
  press: () => void
}

/**
 * Shares a book's EPUB through the device's share sheet. The file is fetched on the press, not before, as each fetch
 * spends one of the hour's downloads. Safari lets a tap open the sheet for 5 seconds; a build that takes longer
 * keeps the file and asks for one more press, which shares it without a second fetch. Only the file is shared, with
 * no title or address: an app given both may take the text and drop the file.
 */
export function useEpubShare(href: string, nav: ShareNavigator | undefined): EpubShare {
  const [state, setState] = useState<EpubShareState>('idle')
  const [message, setMessage] = useState<MessageDescriptor | null>(null)
  const current = useRef<EpubShareState>('idle')
  const file = useRef<File | null>(null)
  const live = useRef(true)

  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      file.current = null
    }
  }, [])

  const move = (next: EpubShareState, said: MessageDescriptor | null) => {
    current.current = next
    setState(next)
    setMessage(said)
  }

  /** `fresh` says the tap was known to be fresh, so a refusal is of the file, not of a tap too long past. */
  const share = async (kept: File, device: ShareNavigator, fresh: boolean) => {
    current.current = 'preparing'
    const result = await openShareSheet(kept, device)
    if (!live.current) return
    switch (result) {
      case 'shared':
        file.current = null
        return move('idle', null)
      case 'cancelled':
        return move('ready', null)
      case 'refused':
        if (!fresh) return move('ready', READY)
        file.current = null
        return move('unsupported', UNSUPPORTED)
      case 'failed':
        return move('ready', SHARE_FAILED)
    }
  }

  const press = () => {
    if (!nav || current.current === 'preparing' || current.current === 'unsupported') return
    const kept = file.current
    if (current.current === 'ready' && kept) {
      void share(kept, nav, true)
      return
    }
    move('preparing', null)
    void (async () => {
      const fetched = await fetchFile(href, EPUB_TYPE, 'book.epub')
      if (!live.current) return
      if (!fetched.ok) return move('idle', FETCH_PROBLEMS[fetched.problem])
      file.current = fetched.file
      const active = nav.userActivation?.isActive
      if (active === false) return move('ready', READY)
      await share(fetched.file, nav, active === true)
    })()
  }

  return { state, message, problem: message !== null && message !== READY, press }
}

const BUTTON_TEXT = {
  idle: msg`Share EPUB`,
  preparing: msg`Preparing the EPUB…`,
  ready: msg`Share now`,
  unsupported: msg`Share EPUB`,
} as const

const link = 'font-semibold text-ink underline decoration-line underline-offset-4 transition hover:decoration-accent'

/** A link to another site, opened in a new tab, as the page's Open Library link is. */
function Outside({ href, testId, children }: { href: string; testId: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={link} data-testid={testId}>
      {children}
    </a>
  )
}

/**
 * Ways to get a book's EPUB onto a Kindle or Kobo: a Share EPUB button where the browser is known to share one, and
 * the two steps for each reader, which are plain HTML and work without JavaScript. Folio's server sends nothing to
 * Amazon, Kobo, Dropbox or Google: the reader's device does. `nav` is the browser's own unless a test passes one.
 */
export function SendBook({
  href,
  article,
  opened = false,
  nav,
}: {
  href: string
  article: boolean
  /** Whether the steps open once mounted, as for an address that ends in #send, which the server can't see. */
  opened?: boolean
  nav?: ShareNavigator
}) {
  const { t } = useLingui()
  const device = nav ?? browserNavigator()
  const mounted = useMounted()
  const { state, message, problem, press } = useEpubShare(href, device)
  const steps = useRef<HTMLDetailsElement>(null)
  const summary = useRef<HTMLElement>(null)
  const hintId = useId()
  const showButton = mounted && state !== 'unsupported' && canShareEpub(device)

  /** Opened after mount, as from an article's card; the reader may close it again. */
  useEffect(() => {
    if (opened && steps.current) steps.current.open = true
  }, [opened])

  /** The button has gone, so focus goes to the steps it points to. */
  useEffect(() => {
    if (state !== 'unsupported' || !steps.current) return
    steps.current.open = true
    summary.current?.focus()
  }, [state])

  return (
    <>
      {showButton && (
        <div className="mt-3">
          <button
            type="button"
            className={chooserButton}
            aria-disabled={state === 'preparing' || undefined}
            aria-describedby={hintId}
            onClick={press}
            data-testid="private-book-share"
          >
            <Share2 className="size-4" aria-hidden />
            {t(BUTTON_TEXT[state])}
          </button>
          <p id={hintId} className="mt-2 text-[13.5px] text-muted">
            <Trans>Choose Kindle, Dropbox, Google Drive or Save to Files.</Trans>
          </p>
        </div>
      )}
      <p
        role="status"
        className={cn('mt-2 text-[14.5px] empty:hidden', problem ? 'text-red-700 dark:text-red-300' : 'text-body')}
        data-testid="private-book-share-status"
      >
        {message ? t(message) : ''}
      </p>
      <details
        ref={steps}
        id="send"
        className="mt-4 max-w-[68ch] scroll-mt-[calc(var(--site-nav-h)+24px)] text-[14.5px] text-body"
        data-testid="private-book-send"
      >
        <summary ref={summary} className="w-fit cursor-pointer font-semibold text-ink">
          <Trans>Send to Kindle or Kobo</Trans>
        </summary>
        <h3 className="mt-4 font-semibold text-ink">
          <Trans>Kindle</Trans>
        </h3>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            <a href={href} className={link}>
              <Trans>Download the EPUB</Trans>
            </a>
            .
          </li>
          <li>
            <Trans>
              <Outside href={SEND_TO_KINDLE_URL} testId="private-book-send-kindle">
                Open Send to Kindle
              </Outside>{' '}
              and choose the file there.
            </Trans>
          </li>
        </ol>
        <p className="mt-2 text-muted">
          <Trans>
            On a phone with the Kindle app, you can open the downloaded file and share it to Kindle instead.
          </Trans>
        </p>
        <h3 className="mt-4 font-semibold text-ink">
          <Trans>Kobo</Trans>
        </h3>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>
            <a href={href} className={link}>
              <Trans>Download the EPUB</Trans>
            </a>
            .
          </li>
          <li>
            <Trans>
              Put it in the Rakuten Kobo folder of the{' '}
              <Outside href={KOBO_DROPBOX_URL} testId="private-book-send-kobo-dropbox">
                Dropbox
              </Outside>{' '}
              (under Apps) or{' '}
              <Outside href={KOBO_DRIVE_URL} testId="private-book-send-kobo-drive">
                Google Drive
              </Outside>{' '}
              linked to the reader, then sync. Kobo’s page for each says which readers can.
            </Trans>
          </li>
        </ol>
        <p className="mt-2 text-muted">
          <Trans>
            <Outside href={KOBO_USB_URL} testId="private-book-send-kobo-usb">
              Other Kobo readers take the file over USB
            </Outside>
            .
          </Trans>
        </p>
        {!article && (
          <p className="mt-4">
            <Trans>
              For several books, select them in the{' '}
              <a href="/library" className={link}>
                Library
              </a>
              , choose Download EPUBs and unzip the file.
            </Trans>
          </p>
        )}
      </details>
    </>
  )
}
