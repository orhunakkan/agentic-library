import { type Dispatch, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { deleteWord, saveWord } from '~/client/features/vocabulary/vocabulary-client'
import { getAskSetup } from '~/server/account-functions'
import type { PagePosition } from '~/shared/content/position'
import { defaultTarget, primaryLanguage, type TranslateLanguage } from '~/shared/lookup/languages'
import { type DeviceAvailability, deviceAvailability, deviceTranslatorSupported } from './device-translator'
import {
  AnswerStore,
  type CardAction,
  type CardState,
  type CardView,
  CLOSED,
  cardReducer,
  deviceRequest,
  engineFor,
  type LookupTab,
  type LookupTarget,
  nextRequest,
} from './lookup-answers'
import { readEngine, readTarget, type TranslateEngine, writeEngine } from './lookup-prefs'
import { isRemoved, type SavedState, saveAnswered, saveDue, savedFor, type WordSave, withState } from './word-save'

export type { Loaded, LookupTab, LookupTarget } from './lookup-answers'

export type Setup = Awaited<ReturnType<typeof getAskSetup>>

/** The word the open card saved to the reader's words, and Remove for it. */
export interface SavedWord {
  /** The term the card opened on, which the save is for. */
  term: string
  state: SavedState
  /** Deletes the word; false when that failed and it is still saved. */
  remove: () => Promise<boolean>
}

export interface LookupState extends CardState {
  dispatch: Dispatch<CardAction>
  store: AnswerStore
  lang: string
  setup: Setup | null
  /** Null until the card's word is saved, and when it isn't saved at all. */
  saved: SavedWord | null
  /** What the browser's own translator can do for the book's language and the target, or null while it is asked. */
  device: DeviceAvailability | null
  /** The way the card translates now, from the reader's key, their choice and the device. */
  translateWith: TranslateEngine | 'checking' | null
  open: (target: LookupTarget, position: PagePosition) => void
  /** Remembers the way to translate in this browser and translates that way. */
  chooseEngine: (engine: TranslateEngine) => void
  /** Downloads the device's model and translates; called from a tap, as the browser downloads only from one. */
  download: () => void
}

interface DeviceAnswer {
  target: LookupTarget
  pair: string
  availability: DeviceAvailability
}

/** The device is asked afresh each time the card opens on Translate, and when the target language changes. */
function useDeviceAvailability(
  lang: string,
  target: LookupTarget | null,
  tab: LookupTab,
  to: TranslateLanguage | null,
  signedIn: boolean,
): DeviceAvailability | null {
  const [deviceAnswer, setDeviceAnswer] = useState<DeviceAnswer | null>(null)
  const supported = deviceTranslatorSupported()
  const from = primaryLanguage(lang)
  const pair = to && `${from}|${to}`
  const askDevice = supported && signedIn && tab === 'translate' ? target : null

  useEffect(() => {
    if (!askDevice || !to || !pair) return
    let current = true
    void deviceAvailability(from, to).then((availability) => {
      if (current) setDeviceAnswer({ target: askDevice, pair, availability })
    })
    return () => {
      current = false
    }
  }, [askDevice, from, to, pair])

  if (!supported) return 'unavailable'
  if (deviceAnswer?.target === target && deviceAnswer?.pair === pair) return deviceAnswer.availability
  return null
}

export function useLookup({ book, lang, signedIn }: { book: string; lang: string; signedIn: boolean }): LookupState {
  const [card, dispatch] = useReducer(cardReducer, CLOSED)
  const [setup, setSetup] = useState<Setup | null>(null)
  const [asked, setAsked] = useState(false)
  const [, setVersion] = useState(0)
  const store = useMemo(() => new AnswerStore(() => setVersion((v) => v + 1)), [])
  const position = useRef<PagePosition | null>(null)
  const [save, setSave] = useState<WordSave | null>(null)

  useEffect(() => {
    if (!card.target || !signedIn || asked) return
    setAsked(true)
    getAskSetup()
      .then(setSetup)
      .catch(() => setSetup({ signedIn: false }))
  }, [card.target, signedIn, asked])

  const device = useDeviceAvailability(lang, card.target, card.tab, card.to, signedIn)

  /** Unknown until the setup comes, so neither way starts before it says whether the reader has a key. */
  const canTranslate = setup?.signedIn ? setup.hasKey : null
  const view: CardView = { book, lang, signedIn, canTranslate, device, ...card }
  const next = nextRequest(view)
  useEffect(() => store.send(next))

  const { target } = card
  const saveWords = signedIn && setup?.signedIn === true && setup.saveWords
  const answer = store.word('dictionary', lang, target?.term ?? null)
  useEffect(() => {
    const due = saveDue(save, { book, target, position: position.current, saveWords, answer })
    if (!due) return
    setSave({ target: due.target, state: 'saving' })
    void saveWord(due.word).then((result) => setSave((current) => saveAnswered(current, due.target, result)))
  }, [book, target, saveWords, save, answer])

  const shown = savedFor(save, target)
  const saved: SavedWord | null = shown && {
    term: shown.target.term ?? '',
    state: shown.state,
    remove: async () => {
      if (shown.state !== 'saved') return false
      setSave((current) => withState(current, shown, 'removing'))
      const removed = isRemoved(await deleteWord(shown.id))
      setSave((current) => withState(current, shown, removed ? 'removed' : 'saved'))
      return removed
    },
  }

  const open = (target: LookupTarget, at: PagePosition) => {
    position.current = at
    dispatch({
      type: 'open',
      target,
      to: readTarget() ?? defaultTarget(navigator.languages ?? [], lang),
      engine: readEngine(),
    })
  }
  const chooseEngine = (engine: TranslateEngine) => {
    writeEngine(engine)
    dispatch({ type: 'engine', engine })
  }
  const download = () => store.send(deviceRequest(view))
  const translateWith = engineFor(view)
  return { ...card, dispatch, store, lang, setup, saved, device, translateWith, open, chooseEngine, download }
}
