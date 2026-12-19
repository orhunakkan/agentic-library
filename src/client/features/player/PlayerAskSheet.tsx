import { Drawer } from '@base-ui/react/drawer'
import { msg } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useRouterState } from '@tanstack/react-router'
import { X } from 'lucide-react'
import { type MouseEvent, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { AppLink, isPlainClick } from '~/client/components/AppLink'
import { AskPanel } from '~/client/features/ask/AskPanel'
import { sendListeningQuestion } from '~/client/features/ask/ask-client'
import { PROBLEM_MESSAGES } from '~/client/features/ask/ask-problems'
import { claimThread, type ThreadClaim } from '~/client/features/ask/thread-claims'
import { useAsk } from '~/client/features/ask/use-ask'
import { useAskVoice } from '~/client/features/ask-voice/use-ask-voice'
import { getListeningAsk } from '~/server/account-functions'
import { type ListeningAskState, parseListenHref, placeClock } from '~/shared/audiobooks/listening-place'
import { usePlayer } from './player-context'

export interface PlayerAskSheetProps {
  open: boolean
  audiobookId: string
  /** The button that opened it, which focus goes back to. */
  opener: RefObject<HTMLButtonElement | null>
  onClose: () => void
}

type Ready = Extract<ListeningAskState, { state: 'ready' }>

/**
 * Ask over the player, from the bottom of the screen. Above the expanded player and below the menus, whose `z-[100]`
 * the panel's own use.
 */
export function PlayerAskSheet({ open, opener, ...body }: PlayerAskSheetProps) {
  return (
    <Drawer.Root open={open} onOpenChange={(next) => !next && body.onClose()}>
      <Drawer.Portal>
        <Drawer.Backdrop className="fixed inset-0 z-[96] bg-black/25 transition-opacity duration-300 data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <Drawer.Viewport className="fixed inset-x-0 bottom-0 z-[96] flex justify-center">
          <Drawer.Popup
            data-tone="default"
            data-testid="player-ask-sheet"
            finalFocus={opener}
            className="flex h-[85dvh] w-full max-w-[640px] flex-col overflow-hidden rounded-t-2xl border border-b-0 border-r-line bg-r-page text-r-ink shadow-[0_-20px_60px_-20px_rgba(9,13,27,.4)] outline-none [transform:translateY(var(--drawer-swipe-movement-y))] transition-transform duration-300 ease-[cubic-bezier(.32,.72,0,1)] data-ending-style:[transform:translateY(100%)] data-starting-style:[transform:translateY(100%)]"
          >
            <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-r-line" aria-hidden />
            <div className="min-h-0 flex-1">
              <Body open={open} {...body} />
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

/** Whether Ask can answer at the place, asked when the drawer opens and again when the audio chapter changes. */
function useListeningAsk(audiobookId: string) {
  const player = usePlayer()
  const episode = player.current?.id
  const place = useRef(player.positionMs)
  place.current = player.positionMs
  const [state, setState] = useState<ListeningAskState | null>(null)
  const [version, setVersion] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is how Try again asks again
  useEffect(() => {
    if (episode === undefined) return
    let live = true
    const positionMs = Math.max(0, Math.floor(place.current))
    getListeningAsk({ data: { id: audiobookId, episode, positionMs } })
      .catch((): ListeningAskState => ({ state: 'unavailable' }))
      .then((next) => live && setState(next))
    return () => {
      live = false
    }
  }, [audiobookId, episode, version])
  const again = useCallback(() => {
    setState(null)
    setVersion((n) => n + 1)
  }, [])
  return { state, again }
}

/** Takes a conversation from a reader of the book open behind, while mounted; null until it has let go. */
function useClaimed(conversation: string | null): ThreadClaim | null {
  const [claimed, setClaimed] = useState<{ conversation: string; claim: ThreadClaim } | null>(null)
  useEffect(() => {
    if (conversation === null) return
    let live = true
    const claim = claimThread(conversation)
    void claim.then((claim) => live && setClaimed({ conversation, claim }))
    return () => {
      live = false
      setClaimed(null)
      void claim.then(({ release }) => release())
    }
  }, [conversation])
  return claimed !== null && claimed.conversation === conversation ? claimed.claim : null
}

function Body({ open, audiobookId, onClose }: Omit<PlayerAskSheetProps, 'opener'>) {
  const { state, again } = useListeningAsk(audiobookId)
  const claimed = useClaimed(state?.state === 'ready' ? state.conversation : null)
  if (state?.state === 'ready' && claimed)
    return <ListeningPanel open={open} audiobookId={audiobookId} ready={state} openId={claimed.id} onClose={onClose} />
  return (
    <Frame onClose={onClose}>
      <NotReady state={state?.state === 'ready' ? null : state} onAgain={again} onClose={onClose} />
    </Frame>
  )
}

const Title = () => {
  const { t } = useLingui()
  return <Drawer.Title className="font-display text-[16px] font-semibold">{t`Ask this book`}</Drawer.Title>
}

/** The drawer without a conversation: its title, a way to close it, and what to say instead. */
function Frame({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const { t } = useLingui()
  return (
    <div className="flex h-full min-h-0 flex-col font-sans text-r-ink">
      <div className="flex items-center gap-1 border-b border-r-line py-2 pr-2 pl-5">
        <div className="min-w-0 flex-1">
          <Title />
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t`Close Ask this book`}
          data-testid="ask-close"
          className="grid size-11 shrink-0 place-items-center rounded-full transition hover:bg-r-line/60 eink:hover:bg-transparent"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 space-y-4 overflow-y-auto px-5 py-6 text-[14.5px] leading-relaxed" role="status">
        {children}
      </div>
    </div>
  )
}

const action =
  'inline-flex min-h-11 items-center rounded-xl bg-r-accent px-5 text-[14.5px] font-semibold text-r-paper transition hover:brightness-105'

function NoTextNotice({
  paired,
  bookHref,
  onLeave,
}: {
  paired: boolean
  bookHref: string | undefined
  onLeave: (event: MouseEvent) => void
}) {
  const { t } = useLingui()
  return (
    <>
      <p data-testid="player-ask-no-text">
        {paired ? (
          <Trans>
            Folio can’t tell where you are in the paired ebook, as none of its chapters is matched to this audiobook.
            Match them, or transcribe the audiobook.
          </Trans>
        ) : (
          <Trans>
            Folio needs this audiobook’s words to answer. Pair it with your ebook of the same book, or transcribe it.
          </Trans>
        )}
      </p>
      <p className="flex flex-wrap gap-3">
        <AppLink
          href={`${bookHref}${paired ? '?edit=chapters#chapter-map-edit' : '#pair-title'}`}
          onClick={onLeave}
          data-testid="player-ask-pair"
          className={action}
        >
          {paired ? t`Match chapters` : t`Pair an ebook`}
        </AppLink>
        <AppLink
          href={`${bookHref}#transcript`}
          onClick={onLeave}
          data-testid="player-ask-transcribe"
          className={action}
        >
          {t`Transcribe it`}
        </AppLink>
      </p>
    </>
  )
}

/** Why there is nothing to answer from at the place, and what gets some; null while that is being found out. */
function NotReady({
  state,
  onAgain,
  onClose,
}: {
  state: Exclude<ListeningAskState, Ready> | null
  onAgain: () => void
  onClose: () => void
}) {
  const { t } = useLingui()
  const { book, setExpanded } = usePlayer()
  const href = useRouterState({ select: (router) => router.location.href })
  /** The links may lead to the page already open behind, which changes no path, so they close the player themselves. */
  const leave = (event: MouseEvent) => {
    if (!isPlainClick(event)) return
    onClose()
    setExpanded(false)
  }
  if (!state)
    return (
      <p className="animate-pulse text-r-muted" data-testid="player-ask-loading">
        <Trans>Finding your place in the book…</Trans>
      </p>
    )
  switch (state.state) {
    case 'no_text':
      return <NoTextNotice paired={state.paired} bookHref={book?.href} onLeave={leave} />
    case 'transcribing': {
      const { done, pieces } = state
      return (
        <p data-testid="player-ask-transcribing">
          <Trans>
            Folio is transcribing this audiobook and hasn’t reached this moment yet. So far it has done {done} of{' '}
            <Plural value={pieces} one="# part" other="# parts" />.
          </Trans>
        </p>
      )
    }
    case 'too_early':
      return <p data-testid="player-ask-too-early">{t(PROBLEM_MESSAGES.too_early)}</p>
    case 'signed_out':
      return (
        <>
          <p>
            <Trans>You’re signed out. Sign in again to ask about this book.</Trans>
          </p>
          <AppLink
            href={`/login?next=${encodeURIComponent(href)}`}
            onClick={leave}
            data-testid="player-ask-sign-in"
            className={action}
          >
            {t`Sign in`}
          </AppLink>
        </>
      )
    case 'unavailable':
      return (
        <>
          <p data-testid="player-ask-unavailable">
            <Trans>Couldn’t find your place in the book.</Trans>
          </p>
          <button type="button" onClick={onAgain} data-testid="player-ask-again" className={action}>
            {t`Try again`}
          </button>
        </>
      )
  }
}

/** How far the answers draw on the book, about or to the sentence, and in tutor mode how Ask answers. */
function scopeMessage({
  time,
  chapter,
  basis,
  tutor,
}: {
  time: string
  chapter: number
  basis: Ready['basis']
  tutor: boolean
}) {
  if (basis === 'chapter') {
    return tutor
      ? msg`Using the book up to about ${time} in chapter ${chapter}. Tutor mode: Ask answers with questions.`
      : msg`Using the book up to ${time} in chapter ${chapter} (about)`
  }
  return tutor
    ? msg`Using the book up to ${time} in chapter ${chapter}. Tutor mode: Ask answers with questions.`
    : msg`Using the book up to ${time} in chapter ${chapter}`
}

/** Ask's panel at the moment being heard, in the conversation the reader of the paired ebook has too. */
function ListeningPanel({
  open,
  audiobookId,
  ready: { basis, conversation, language },
  openId,
  onClose,
}: {
  open: boolean
  audiobookId: string
  ready: Ready
  /** The kept conversation the reader had open. */
  openId: string | null
  onClose: () => void
}) {
  const { t } = useLingui()
  const { current, positionMs, book, episodes, playAt, setExpanded } = usePlayer()
  const href = useRouterState({ select: (router) => router.location.href })
  const ask = useAsk(conversation, null, {
    signedIn: true,
    active: true,
    openId,
    send: (request, signal) =>
      sendListeningQuestion(audiobookId, { episode: current?.id ?? '', positionMs }, request, signal),
  })
  const voice = useAskVoice({
    ask,
    lang: language,
    privateBook: true,
    active: open,
    send: (text, conversation) => void ask.ask(text, null, { spoken: true, conversation }),
  })
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    /** A frame later, once the drawer has dealt with the focus of what the panel took the place of. */
    const frame = requestAnimationFrame(() => box.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [])

  /** A citation of this audiobook's transcript plays from its time; one of the ebook opens its page. */
  const playCited = (cited: string) => {
    const place = parseListenHref(cited)
    const episode = episodes.find(({ id }) => id === String(place?.at.episode))
    if (place?.bookId !== audiobookId || !book || !episode) return false
    playAt(book, episodes, episode.id, place.at.ms)
    onClose()
    return true
  }
  const chapter = current?.number ?? 0
  const scope = t(scopeMessage({ time: placeClock(positionMs), chapter, basis, tutor: ask.thread.tutor === true }))
  return (
    <AskPanel
      place={{
        kind: 'listening',
        book: conversation,
        chapterIndex: chapter - 1,
        page: 0,
        position: null,
        scope,
        hasCode: false,
      }}
      signedIn
      ask={ask}
      voice={voice}
      heading={<Title />}
      onClose={onClose}
      onNavigate={() => {
        onClose()
        setExpanded(false)
      }}
      onCite={playCited}
      textareaRef={box}
      currentHref={href}
    />
  )
}
