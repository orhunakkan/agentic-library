import { type Dispatch, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { deleteWord, saveWord } from '~/client/features/vocabulary/vocabulary-client'
import { getAskSetup } from '~/server/account-functions'
import type { PagePosition } from '~/shared/content/position'
import { defaultTarget } from '~/shared/lookup/languages'
import {
  AnswerStore,
  type CardAction,
  type CardState,
  CLOSED,
  cardReducer,
  type LookupTarget,
  nextRequest,
} from './lookup-answers'
import { readTarget } from './lookup-prefs'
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
  open: (target: LookupTarget, position: PagePosition) => void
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

  const canTranslate = setup?.signedIn === true && setup.hasKey
  const next = nextRequest({ book, lang, signedIn, canTranslate, ...card })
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
    dispatch({ type: 'open', target, to: readTarget() ?? defaultTarget(navigator.languages ?? [], lang) })
  }
  return { ...card, dispatch, store, lang, setup, saved, open }
}
