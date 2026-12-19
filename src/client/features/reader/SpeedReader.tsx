import { useLingui } from '@lingui/react/macro'
import { ChevronsLeft, ChevronsRight, Minus, Pause, Play, Plus, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { readPage } from '~/client/features/highlights/dom-text'
import { browserStorage, readItem, writeItem } from '~/client/lib/storage-keys'
import type { TextDirection } from '~/shared/content/direction'
import {
  MAX_SPEED_PACE,
  MIN_SPEED_PACE,
  type RsvpWord,
  rsvpPage,
  SPEED_READING_KEY,
  sentenceWord,
  speedReadingPace,
  stepSpeedPace,
  wordIndexAt,
  wordMs,
} from './speed-reading'

/** The page speed reading reads: its text's root, its address, and the page-text offset it starts from. */
export interface SpeedSource {
  root: HTMLElement
  href: string
  from: number
}

/** The last word speed reading showed, by its page's root and its page-text offsets. */
export interface ShownWord {
  root: HTMLElement
  start: number
  end: number
}

/** The elements whose text is a block of its own, so a paragraph's end is a sentence's end. */
const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, figcaption, td, th, dt, dd, div, section'

/** Raised or lowered text, as a footnote's marker, which is a word apart from the one it touches. */
const RAISED = 'sup, sub'

/** Whether a line break lies between two text nodes, as between the lines of a verse. */
function brokenBetween(before: Text, after: Text): boolean {
  const between = document.createRange()
  between.setStartAfter(before)
  between.setEndBefore(after)
  return between.cloneContents().querySelector('br') !== null
}

/**
 * The page's words and sentences, each block and each line after a line break read apart, as the page's text runs
 * them together, and the words of a footnote's marker apart from the word it touches.
 */
function readWords(root: HTMLElement, lang: string) {
  const page = readPage(root)
  const breaks: number[] = []
  const wordBreaks: number[] = []
  let offset = 0
  for (const [i, node] of page.nodes.entries()) {
    const before = page.nodes[i - 1]
    if (before) {
      const block = node.parentElement?.closest(BLOCK) ?? null
      if (block !== (before.parentElement?.closest(BLOCK) ?? null) || brokenBetween(before, node)) breaks.push(offset)
      else if (node.parentElement?.closest(RAISED) !== before.parentElement?.closest(RAISED)) wordBreaks.push(offset)
    }
    offset += page.lengths[i] ?? 0
  }
  return rsvpPage(page.text, lang, breaks, wordBreaks)
}

const ROUND_BUTTON =
  'grid size-11 shrink-0 place-items-center rounded-full text-r-ink transition hover:bg-r-line/60 eink:hover:bg-transparent aria-disabled:cursor-default aria-disabled:opacity-35 eink:size-12 forced-colors:border forced-colors:border-[ButtonText]'

function useSpeedPlayback({
  open,
  words,
  sentences,
  from,
  toggleButton,
}: {
  open: boolean
  words: RsvpWord[]
  sentences: [number, number][]
  from: number
  toggleButton: React.RefObject<HTMLButtonElement | null>
}) {
  const [pace, setPace] = useState(() => speedReadingPace(readItem(browserStorage(), SPEED_READING_KEY)))
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(true)
  /** Whether the page's last word has had its time, so the page's end shows. */
  const [ended, setEnded] = useState(false)

  /**
   * A new page, or the same page opened again, starts playing from where it was opened, with focus on Pause: the Next
   * page button that turned to it is gone, and the keys work only with focus in the dialog.
   */
  useEffect(() => {
    setIndex(Math.max(0, wordIndexAt(words, from)))
    setPlaying(true)
    setEnded(false)
    toggleButton.current?.focus({ preventScroll: true })
  }, [words, from, toggleButton])

  const word = words[index]
  const atPageEnd = words.length === 0 || ended
  useEffect(() => {
    if (!open || !playing || !word) return
    const timer = window.setTimeout(
      () => {
        if (index < words.length - 1) setIndex(index + 1)
        else {
          setPlaying(false)
          setEnded(true)
        }
      },
      wordMs(word, pace),
    )
    return () => window.clearTimeout(timer)
  }, [open, playing, word, index, words.length, pace])

  const changePace = (direction: 1 | -1) => {
    const next = stepSpeedPace(pace, direction)
    setPace(next)
    writeItem(browserStorage(), SPEED_READING_KEY, String(next))
  }
  const toSentence = (direction: 1 | -1) => {
    setIndex(sentenceWord(words, index, direction, sentences))
    setEnded(false)
  }
  /** Play after the page's end reads the page again from its start. */
  const toggle = () => {
    if (ended) {
      setIndex(0)
      setEnded(false)
    }
    setPlaying(!playing)
  }

  return { pace, index, playing, word, atPageEnd, changePace, toSentence, toggle }
}

function SpeedControls({
  dir,
  playing,
  pace,
  toggleButton,
  onSentence,
  onToggle,
  onPace,
}: {
  dir: TextDirection
  playing: boolean
  pace: number
  toggleButton: React.RefObject<HTMLButtonElement | null>
  onSentence: (direction: 1 | -1) => void
  onToggle: () => void
  onPace: (direction: 1 | -1) => void
}) {
  const { t } = useLingui()
  return (
    <div dir={dir} className="flex flex-wrap items-center justify-center gap-1">
      <button
        type="button"
        data-testid="reader-speed-back"
        aria-label={t`Back a sentence`}
        onClick={() => onSentence(-1)}
        className={ROUND_BUTTON}
      >
        <ChevronsLeft className="size-5 rtl:-scale-x-100" aria-hidden />
      </button>
      <button
        ref={toggleButton}
        type="button"
        data-testid="reader-speed-toggle"
        aria-label={t({ message: 'Pause', comment: 'Pauses speed reading; pressed while it is paused' })}
        aria-pressed={!playing}
        onClick={onToggle}
        className={ROUND_BUTTON}
      >
        {playing ? <Pause className="size-5" aria-hidden /> : <Play className="size-5" aria-hidden />}
      </button>
      <button
        type="button"
        data-testid="reader-speed-forward"
        aria-label={t`Forward a sentence`}
        onClick={() => onSentence(1)}
        className={ROUND_BUTTON}
      >
        <ChevronsRight className="size-5 rtl:-scale-x-100" aria-hidden />
      </button>
      <button
        type="button"
        data-testid="reader-speed-slower"
        aria-label={t({ message: 'Slower', comment: 'Shows the words of speed reading more slowly' })}
        aria-disabled={pace <= MIN_SPEED_PACE}
        onClick={() => onPace(-1)}
        className={ROUND_BUTTON}
      >
        <Minus className="size-5" aria-hidden />
      </button>
      <span
        data-testid="reader-speed-pace"
        aria-live="polite"
        className="min-w-[7.5rem] px-1 text-center text-[13px] tabular-nums"
      >
        {t`${pace} words a minute`}
      </span>
      <button
        type="button"
        data-testid="reader-speed-faster"
        aria-label={t({ message: 'Faster', comment: 'Shows the words of speed reading more quickly' })}
        aria-disabled={pace >= MAX_SPEED_PACE}
        onClick={() => onPace(1)}
        className={ROUND_BUTTON}
      >
        <Plus className="size-5" aria-hidden />
      </button>
    </div>
  )
}

function SpeedStage({
  source,
  word,
  lang,
  dir,
  atPageEnd,
  atBookEnd,
  wordCount,
  index,
  onNextPage,
}: {
  source: SpeedSource | null
  word: RsvpWord | undefined
  lang: string
  dir: TextDirection
  atPageEnd: boolean
  atBookEnd: boolean
  wordCount: number
  index: number
  onNextPage: () => void
}) {
  const { t } = useLingui()
  return (
    <div className="flex w-full max-w-[40rem] flex-1 flex-col items-center justify-center gap-6">
      {atPageEnd && source ? (
        <div dir={dir} className="flex flex-col items-center gap-4 text-center">
          <p role="status" className="text-[17px] text-r-muted">
            {atBookEnd ? t`End of the book.` : t`End of page`}
          </p>
          {!atBookEnd && (
            <button
              type="button"
              data-testid="reader-speed-next-page"
              onClick={onNextPage}
              className="inline-flex h-11 items-center gap-2 rounded-full border border-r-line px-5 text-[14px] transition hover:border-r-accent/50 eink:h-12"
            >
              {t`Next page`}
              <ChevronsRight className="size-4 rtl:-scale-x-100" aria-hidden />
            </button>
          )}
        </div>
      ) : (
        <p
          data-testid="reader-speed-word"
          lang={lang}
          dir={dir}
          className="min-h-[1.3em] text-center font-reader text-[clamp(2rem,8vw,3.5rem)] leading-tight break-words"
        >
          {source ? word?.text : t`Loading the next page…`}
        </p>
      )}
      <progress
        data-testid="reader-speed-progress"
        aria-label={t`Progress through the page`}
        value={wordCount === 0 ? 0 : index + 1}
        max={Math.max(1, wordCount)}
        className="h-1 w-full max-w-[24rem] accent-r-accent"
      />
    </div>
  )
}

/**
 * Speed reading: the page one word at a time, large and centred in the book's type, in a modal dialog over the reader.
 * It opens playing, from `source.from`, each word shown for its `wordMs`, with a bar of progress through the page.
 * Space pauses and plays, the arrows move a sentence back or forward the way the book reads, ArrowUp and ArrowDown
 * change the pace in steps of 25, and Escape closes. At the page's end it offers the next page, which `onNextPage`
 * turns to: the next `source` then reads from its start. `onClose` is told the last word shown. The pace is kept on
 * this device.
 */
export function SpeedReader({
  open,
  source,
  lang,
  dir,
  atBookEnd,
  onNextPage,
  onClose,
}: {
  open: boolean
  /** The page read; null while the next page loads. */
  source: SpeedSource | null
  lang: string
  dir: TextDirection
  /** Whether the page read is the book's last. */
  atBookEnd: boolean
  onNextPage: () => void
  onClose: (last: ShownWord | null) => void
}) {
  const { t } = useLingui()
  const dialog = useRef<HTMLDialogElement>(null)
  const toggleButton = useRef<HTMLButtonElement>(null)
  const root = source?.root ?? null
  const from = source?.from ?? 0
  const { words, sentences } = useMemo<{ words: RsvpWord[]; sentences: [number, number][] }>(
    () => (root ? readWords(root, lang) : { words: [], sentences: [] }),
    [root, lang],
  )
  const { pace, index, playing, word, atPageEnd, changePace, toSentence, toggle } = useSpeedPlayback({
    open,
    words,
    sentences,
    from,
    toggleButton,
  })

  useEffect(() => {
    const el = dialog.current
    if (!el || !open) return
    if (!el.open) el.showModal()
    toggleButton.current?.focus({ preventScroll: true })
    return () => {
      if (el.open) el.close()
    }
  }, [open])

  const close = () => onClose(root && word ? { root, start: word.start, end: word.end } : null)

  const onKeyDown = (event: React.KeyboardEvent) => {
    /** The page's own keys stay off while speed reading is open. */
    event.stopPropagation()
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const key = event.key
    /** Space presses a focused button, as it always does, unless that button is Pause itself. */
    const button = (event.target as Element).closest?.('button')
    if (key === ' ' && button && button !== toggleButton.current) return
    const forwardKey = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
    const backKey = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft'
    if (key === ' ') toggle()
    else if (key === forwardKey) toSentence(1)
    else if (key === backKey) toSentence(-1)
    else if (key === 'ArrowUp') changePace(1)
    else if (key === 'ArrowDown') changePace(-1)
    else return
    event.preventDefault()
  }

  return (
    <dialog
      ref={dialog}
      data-testid="reader-speed-reading"
      aria-label={t`Speed reading`}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onKeyDown={onKeyDown}
      className="picture-viewer fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none bg-r-page p-0 font-sans text-r-ink backdrop:bg-transparent"
    >
      {open && (
        <div className="flex h-full flex-col items-center justify-between gap-6 px-4 pt-4 pb-6">
          <div className="flex w-full justify-end">
            <button
              type="button"
              data-testid="reader-speed-close"
              aria-label={t`Close speed reading`}
              onClick={close}
              className={ROUND_BUTTON}
            >
              <X className="size-5" aria-hidden />
            </button>
          </div>

          <SpeedStage
            source={source}
            word={word}
            lang={lang}
            dir={dir}
            atPageEnd={atPageEnd}
            atBookEnd={atBookEnd}
            wordCount={words.length}
            index={index}
            onNextPage={onNextPage}
          />

          <SpeedControls
            dir={dir}
            playing={playing}
            pace={pace}
            toggleButton={toggleButton}
            onSentence={toSentence}
            onToggle={toggle}
            onPace={changePace}
          />
        </div>
      )}
    </dialog>
  )
}
