import { Menu } from '@base-ui/react/menu'
import { Trans, useLingui } from '@lingui/react/macro'
import { ArrowDown, ArrowUp, Ellipsis, ExternalLink, PanelTop, Pointer, Trash2 } from 'lucide-react'
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react'
import { menuItem, narrowMenuPopup } from '~/client/components/menu-styles'
import { Button, Notice } from '~/client/features/account/ui'
import { blockAt, textBlocks } from '~/client/features/reader/text-blocks'
import { newSessionId } from '~/client/features/reading-stats/tracker'
import { browserStorage, readItem, writeItem } from '~/client/lib/storage-keys'
import { openingAt } from '~/shared/bookmarks/bookmarks'
import { positionOf, type ReaderView } from '~/shared/content/reader-view'
import { intlLocale } from '~/shared/i18n/intl-locale'
import type { NoteLinkRequest, NoteLinkView } from '~/shared/notes/contract'
import type { NotePage } from '~/shared/notes/format'
import { readPage } from '../highlights/dom-text'
import { DeleteNoteDialog } from './DeleteNote'
import { NoteEditor, type NoteEditorHandle } from './NoteEditor'
import { excerpt } from './NoteLinkLine'
import { noteName } from './note-dates'
import { attachNote } from './notes-client'
import { ToolButton } from './Toolbar'
import { useOpenNote } from './use-open-note'

/** A place in a book's text for a note: a page on screen, and where one of its blocks starts in the page's text. */
export interface TextPlace {
  path: string
  start: number
}

/** The note being written in the text, below the block at its place. */
export interface OpenStrip extends TextPlace {
  /** The strip's own name, the same from when it opens to when its note has been made and its link has arrived. */
  key: string
  /** The note's id, or null until a new one is stored. */
  noteId: string | null
  /** Where the note is, or is to be, attached. */
  link: NoteLinkRequest
  /** The first words of its paragraph. */
  opening: string
}

/** What attaches a note below the block at `start` of a page's text, or null when there is no text there any more. */
export function paragraphLink(view: ReaderView, root: HTMLElement, start: number) {
  const opening = openingAt(readPage(root).text, start)
  return (
    opening && {
      book: view.book.slug,
      position: positionOf(view),
      from: { offset: opening.start, opening: opening.exact },
    }
  )
}

/** Closes the open strip if its page unmounts or its note stops showing in the text. */
function useCloseStaleStrip({
  pageGone,
  openKey,
  listed,
  shows,
  onPageGone,
  onUnlisted,
}: {
  pageGone: boolean
  openKey: string | null
  listed: boolean
  shows: boolean
  onPageGone: () => void
  onUnlisted: (returns: boolean) => void
}) {
  useEffect(() => {
    if (pageGone) onPageGone()
  }, [pageGone, onPageGone])

  /**
   * Its note no longer shows in the text: it was attached to a page from the panel, or, in another tab, detached or
   * deleted, which leaves it out of the book's notes. A new note isn't in them until they load after it is stored.
   */
  const listedKey = useRef<string | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked when the note's link changes, not at every render
  useEffect(() => {
    const wasListed = openKey !== null && listedKey.current === openKey
    if (listed) listedKey.current = openKey
    if (openKey === null || shows || !(listed || wasListed)) return
    /** Focus goes back to the page only from the strip: it may be in the panel that took the note off. */
    const returns = document.activeElement?.closest('[data-ink-strip="open"]') != null
    onUnlisted(returns)
  }, [openKey, listed, shows])
}

/** The block `by` blocks from the open strip's on its page, or null past either end. */
function adjacentBlock(roots: ReadonlyMap<string, HTMLElement>, open: OpenStrip | null, by: -1 | 1): TextPlace | null {
  const root = open && roots.get(open.path)
  const here = root && blockAt(root, open.start)
  if (!here) return null
  const blocks = textBlocks(root)
  const beside = blocks[blocks.findIndex((block) => block.element === here.element) + by]
  return beside ? { path: open.path, start: beside.start } : null
}

/**
 * Resolves the open strip's current link and place: what its link says once the server finds it, falling back to where
 * it was opened until then.
 */
function resolveOpenPlace(
  opened: OpenStrip | null,
  links: readonly NoteLinkView[],
): { link: NoteLinkView | undefined; open: OpenStrip | null } {
  const link = opened?.noteId ? links.find((one) => one.noteId === opened.noteId) : undefined
  const place = link?.strip && link.place ? { path: link.place.pageHref, start: link.strip.start } : opened
  const open = opened && place ? { ...opened, path: place.path, start: place.start } : null
  return { link, open }
}

/**
 * Keeps strip keys, post-close page drafts, and locally deleted note ids across open/close transitions so a closed
 * strip holds its slot and latest ink until the book's notes reload.
 */
function useStripCache() {
  /** Each note's strip's own name, kept once it closes, so the closed strip takes the place of the open one. */
  const [keys] = useState(() => new Map<string, string>())
  /** Each note's first page as its strip closed, and the revision it was saved as, shown until that one's ink arrives. */
  const [drafts] = useState(() => new Map<string, { page: NotePage; revision: number }>())
  /** The notes deleted here, whose strips go at once, before the book's notes load again. */
  const [deletedIds, setDeletedIds] = useState<ReadonlySet<string>>(new Set())

  return {
    keyOf: (noteId: string) => keys.get(noteId) ?? noteId,
    rememberKey: (noteId: string, key: string) => {
      keys.set(noteId, key)
    },
    draftOf: (noteId: string) => drafts.get(noteId)?.page ?? null,
    rememberDraft: (noteId: string, page: NotePage, revision: number) => {
      drafts.set(noteId, { page, revision })
    },
    /** Whether a revision's ink is to show: not one from before the draft, as when the notes couldn't load after it. */
    takesInk: (noteId: string, revision: number) => {
      const draft = drafts.get(noteId)
      if (draft && revision < draft.revision) return false
      drafts.delete(noteId)
      return true
    },
    isDeleted: (noteId: string) => deletedIds.has(noteId),
    markDeleted: (noteId: string) => {
      setDeletedIds((ids) => new Set([...ids, noteId]))
    },
  }
}

/**
 * The one strip open to write in, and everything that opens, moves or closes it. Opening another, or closing it, first
 * saves what is left and loads the book's notes again; when saving fails it asks, as leaving the page does. It closes by
 * itself when its page goes, and when its note is found not to show in the text any more.
 */
export function useOpenStrip({
  links,
  reload,
  roots,
  viewFor,
  onOpenNote,
}: {
  links: readonly NoteLinkView[]
  reload: () => Promise<void>
  roots: ReadonlyMap<string, HTMLElement>
  viewFor: (path: string) => ReaderView | null
  /** Opens the note where the Reader opens notes, once the strip has closed. */
  onOpenNote: (id: string) => void
}) {
  const { t } = useLingui()
  const [opened, setOpenedState] = useState<OpenStrip | null>(null)
  /** The strip open now, for what runs after a save, when the note may have been made meanwhile. */
  const openedRef = useRef(opened)
  const setOpened = useCallback((next: OpenStrip | null) => {
    openedRef.current = next
    setOpenedState(next)
  }, [])
  const editor = useRef<NoteEditorHandle>(null)
  const cache = useStripCache()
  /** Where focus goes now the strip has closed: to its note's closed strip, or the page when it has none. */
  const [returnTo, setReturnTo] = useState<{ noteId: string | null } | null>(null)
  /** Whether a move or a removal was refused, until the next thing is asked. */
  const [refused, setRefused] = useState(false)
  const busy = useRef(false)

  const { link, open } = resolveOpenPlace(opened, links)

  /** Saves what is left and closes the strip, or answers false when the reader stays. */
  const close = async (next: OpenStrip | null, { reloads = false, returns = false } = {}): Promise<boolean> => {
    const handle = editor.current
    let shouldReload = reloads
    if (openedRef.current && handle) {
      const { saved, changed, revision } = await handle.settle()
      if (!saved && !window.confirm(t`This note has changes that aren’t saved yet. Leave anyway?`)) return false
      const noteId = openedRef.current?.noteId ?? null
      if (noteId && saved) cache.rememberDraft(noteId, handle.page(), revision)
      /** Changes that couldn't be saved are sent once more as the editor goes, which loads the notes after it. */
      shouldReload = reloads || (changed && saved)
    }
    if (shouldReload) await reload()
    setReturnTo(returns ? { noteId: openedRef.current?.noteId ?? null } : null)
    setOpened(next)
    return true
  }

  /** Runs one thing at a time: a press while another is under way does nothing. */
  const once = (action: () => Promise<unknown>) => {
    if (busy.current) return
    busy.current = true
    setRefused(false)
    void action().finally(() => {
      busy.current = false
    })
  }

  /** Attaches the open note somewhere else, or says that it couldn't be. */
  const relink = async (noteId: string, to: NoteLinkRequest): Promise<boolean> => {
    const attached = await attachNote(noteId, to)
    if (!attached.ok) setRefused(true)
    return attached.ok
  }

  /** What attaches a note below the block at a place on a page on screen, or nothing when there isn't one. */
  const linkAt = ({ path, start }: TextPlace) => {
    const root = roots.get(path)
    const view = viewFor(path)
    return root && view && paragraphLink(view, root, start)
  }

  const write = (noteId: string | null, { path, start }: TextPlace) => {
    const to = linkAt({ path, start })
    if (!to) return
    const key = noteId !== null ? cache.keyOf(noteId) : newSessionId()
    once(() => close({ key, noteId, path, start, link: to, opening: to.from.opening }))
  }

  const blockBeside = (by: -1 | 1): TextPlace | null => adjacentBlock(roots, open, by)

  const move = (by: -1 | 1) =>
    once(async () => {
      const to = blockBeside(by)
      const request = to && linkAt(to)
      const noteId = openedRef.current?.noteId
      if (!request || !noteId || !(await relink(noteId, request))) return
      const current = openedRef.current
      if (current) setOpened({ ...current, ...to, link: request, opening: request.from.opening })
      await reload()
    })

  const takeOff = () =>
    once(async () => {
      const current = openedRef.current
      if (!current?.noteId || !('position' in current.link)) return
      const { book, position } = current.link
      if (await relink(current.noteId, { book, position })) await close(null, { reloads: true, returns: true })
    })

  /**
   * The note of the strip named `key` was stored. Its editor may have closed since, with its last save under way, and
   * another strip may be open by now, which has nothing to do with it.
   */
  const created = (key: string, noteId: string) => {
    cache.rememberKey(noteId, key)
    const current = openedRef.current
    if (current?.key === key) setOpened({ ...current, noteId })
    void reload()
  }

  const deleted = () => {
    editor.current?.discard()
    const noteId = openedRef.current?.noteId
    if (noteId) cache.markDeleted(noteId)
    setReturnTo({ noteId: null })
    setOpened(null)
    void reload()
  }

  const openNote = () =>
    once(async () => {
      const noteId = openedRef.current?.noteId
      if (noteId && (await close(null))) onOpenNote(noteId)
    })

  const clearOpened = useCallback(() => setOpened(null), [setOpened])
  useCloseStaleStrip({
    pageGone: open !== null && !roots.has(open.path),
    openKey: opened?.key ?? null,
    listed: link !== undefined,
    shows: Boolean(link?.strip),
    onPageGone: clearOpened,
    onUnlisted: (returns) => once(() => close(null, { returns })),
  })

  return {
    open,
    /** The open strip's note as the book's notes list it, once it is listed. */
    link,
    editor,
    refused,
    returnTo,
    /** The closed strip has taken focus, or there is none to take it. */
    returned: () => setReturnTo(null),
    keyOf: cache.keyOf,
    draftOf: cache.draftOf,
    takesInk: cache.takesInk,
    isDeleted: cache.isDeleted,
    write,
    done: () => once(() => close(null, { returns: true })),
    blockBeside,
    move,
    takeOff,
    openNote,
    created,
    deleted,
    reload,
  }
}

export type StripWriter = ReturnType<typeof useOpenStrip>

/** Where this device keeps whether a finger draws in a strip: `on` or `off`. */
const FINGER_KEY = 'ink-strip-finger'

/** Whether a finger draws at first: as last left on this device, or else on a narrow screen, which is a phone's. */
function fingersAtFirst(): boolean {
  const kept = readItem(browserStorage(), FINGER_KEY)
  return kept === null ? !window.matchMedia('(min-width: 900px)').matches : kept === 'on'
}

/** Tracks whether finger drawing is active for this strip, yielding to a stylus once a pen touches the paper. */
function useFingersDraw() {
  const [fingers, setFingers] = useState(fingersAtFirst)
  /** A pen was used, so a touch is a palm until the reader says otherwise, or the strip closes. */
  const [penUsed, setPenUsed] = useState(false)
  const fingersDraw = fingers && !penUsed
  const toggleFingers = () => {
    const next = !fingersDraw
    setPenUsed(false)
    setFingers(next)
    writeItem(browserStorage(), FINGER_KEY, next ? 'on' : 'off')
  }
  return { fingersDraw, toggleFingers, markPenUsed: () => setPenUsed(true) }
}

function OpenStripWaiting({
  failed,
  waiting,
  done,
}: {
  failed: boolean
  waiting: React.ReactNode
  done: React.ReactNode
}) {
  return (
    <>
      {waiting}
      <div className="flex items-center gap-2 p-2">
        <p role="status" className="mr-auto px-1 text-[13.5px] text-muted" data-testid="ink-strip-loading">
          {failed ? (
            <Trans>This note couldn’t be opened here. Check your connection and try again.</Trans>
          ) : (
            <Trans>Opening the note…</Trans>
          )}
        </p>
        {done}
      </div>
    </>
  )
}

/**
 * The strip open to write in: the note's first page with the drawing tools, whether a finger draws, what can be done
 * with the note, and Done. Its closed drawing, `waiting`, shows until the note has loaded.
 */
export function OpenStripEditor({
  strip,
  writer,
  bookTitle,
  waiting,
  groupRef,
  staysOpen,
  onStayed,
  onLaidOut,
}: {
  strip: OpenStrip
  writer: StripWriter
  bookTitle: string
  waiting: React.ReactNode
  groupRef: RefObject<HTMLDivElement | null>
  staysOpen: (pathname: string) => boolean
  onStayed: () => void
  /** Called once the note's paper is laid out (`grown` false), and each time it has grown. */
  onLaidOut: (grown: boolean) => void
}) {
  const { t, i18n } = useLingui()
  const { loaded, attempt, created, reload } = useOpenNote(
    strip.noteId === null ? { kind: 'new', link: strip.link } : { kind: 'note', id: strip.noteId },
  )
  /** Where a new note is attached, kept from when it opened. */
  const [attach] = useState(() => (strip.noteId === null ? { link: strip.link, bookTitle } : null))
  const { fingersDraw, toggleFingers, markPenUsed } = useFingersDraw()
  const laidOut = useRef(false)
  const opening = excerpt(writer.link?.passage ?? strip.opening.replace(/\s+/g, ' ').trim(), 40)
  const done = (
    <Button type="button" className="h-11 px-5" onClick={writer.done} data-testid="ink-strip-done">
      {t`Done`}
    </Button>
  )
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is a form's, and this is a drawing with its tools
    <div
      ref={groupRef}
      role="group"
      tabIndex={-1}
      lang={i18n.locale}
      aria-label={t`Writing after “${opening}”`}
      className="rounded-md border border-line bg-surface text-ink outline-none"
      data-testid="ink-strip-writing"
      data-key={strip.noteId ?? undefined}
    >
      {writer.refused && (
        <div className="px-2">
          <Notice kind="error" data-testid="ink-strip-refused">
            <Trans>That couldn’t be done. Check your connection and try again.</Trans>
          </Notice>
        </div>
      )}
      {loaded.state === 'ready' ? (
        <NoteEditor
          key={attempt}
          layout="strip"
          note={loaded.note}
          attach={loaded.note === null ? attach : null}
          pageColor={loaded.pageColor}
          onCreated={(id) => {
            created(id)
            writer.created(strip.key, id)
          }}
          onReload={reload}
          onSettled={() => void writer.reload()}
          handle={writer.editor}
          strip={{
            fingers: fingersDraw,
            onPen: markPenUsed,
            onGrown: () => {
              onLaidOut(laidOut.current)
              laidOut.current = true
            },
            staysOpen,
            onOpenNote: writer.openNote,
            onStayed,
            controls: (
              <>
                <ToolButton
                  label={t`Draw with a finger`}
                  pressed={fingersDraw}
                  onClick={toggleFingers}
                  testId="ink-strip-finger"
                >
                  <Pointer className="size-[18px]" aria-hidden />
                </ToolButton>
                {strip.noteId !== null && <StripMenu noteId={strip.noteId} writer={writer} />}
                {done}
              </>
            ),
          }}
        />
      ) : (
        <OpenStripWaiting failed={loaded.state === 'failed'} waiting={waiting} done={done} />
      )}
    </div>
  )
}

/** What can be done with the note written in the text: move it, take it off the page, open it, or delete it. */
function StripMenu({ noteId, writer }: { noteId: string; writer: StripWriter }) {
  const { t, i18n } = useLingui()
  const [deleting, setDeleting] = useState(false)
  /** Whether there is a block to move to either way, looked for as the menu opens. */
  const [beside, setBeside] = useState({ up: false, down: false })
  const label = t`More for this note`
  const name = writer.link ? noteName(writer.link, intlLocale(i18n.locale)) : t`New note`
  const look = () => setBeside({ up: writer.blockBeside(-1) !== null, down: writer.blockBeside(1) !== null })
  return (
    <>
      <Menu.Root onOpenChange={(opens) => opens && look()}>
        <Menu.Trigger
          aria-label={label}
          title={label}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-panel hover:text-ink"
          data-testid="ink-strip-menu"
        >
          <Ellipsis className="size-[18px]" aria-hidden />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner side="bottom" align="end" sideOffset={4} collisionPadding={12} className="z-[100]">
            <Menu.Popup aria-label={label} className={narrowMenuPopup}>
              <Menu.Item
                className={`${menuItem} data-disabled:opacity-40`}
                disabled={!beside.up}
                onClick={() => writer.move(-1)}
                data-testid="ink-strip-up"
              >
                <ArrowUp className="size-[18px]" aria-hidden />
                {t`Move up`}
              </Menu.Item>
              <Menu.Item
                className={`${menuItem} data-disabled:opacity-40`}
                disabled={!beside.down}
                onClick={() => writer.move(1)}
                data-testid="ink-strip-down"
              >
                <ArrowDown className="size-[18px]" aria-hidden />
                {t`Move down`}
              </Menu.Item>
              <Menu.Item className={menuItem} onClick={writer.takeOff} data-testid="ink-strip-take-off">
                <PanelTop className="size-[18px]" aria-hidden />
                {t`Take it off the page`}
              </Menu.Item>
              <Menu.Item className={menuItem} onClick={writer.openNote} data-testid="ink-strip-open">
                <ExternalLink className="size-[18px]" aria-hidden />
                {t`Open the note`}
              </Menu.Item>
              <Menu.Item className={menuItem} onClick={() => setDeleting(true)} data-testid="ink-strip-delete">
                <Trash2 className="size-[18px]" aria-hidden />
                {t`Delete`}
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
      <DeleteNoteDialog
        id={noteId}
        name={name}
        open={deleting}
        onClose={() => setDeleting(false)}
        onDeleted={writer.deleted}
      />
    </>
  )
}
