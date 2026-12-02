import { type Dispatch, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { deleteWord, saveWord } from '~/client/features/vocabulary/vocabulary-client'
import { getAskSetup } from '~/server/account-functions'
import type { PagePosition } from '~/shared/content/position'
import { defaultTarget } from '~/shared/lookup/languages'
import { definitionText, entryLemma } from '~/shared/vocabulary/definition'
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

export type { Loaded, LookupTab, LookupTarget } from './lookup-answers'

export type Setup = Awaited<ReturnType<typeof getAskSetup>>

/** The word the open card saved to the reader's words, and Remove for it. */
export interface SavedWord {
  /** The term the card opened on, which the save is for. */
  term: string
  state: 'saved' | 'removing' | 'removed'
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

/** Saving the open card's word: one save per card opened, whatever the reader looks up in it next. */
type WordSave =
  | { target: LookupTarget; state: 'saving' | 'failed' }
  | { target: LookupTarget; state: SavedWord['state']; id: string }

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
  const opened = store.word('dictionary', lang, target?.term ?? null)
  useEffect(() => {
    const at = position.current
    if (!target || !at || !saveWords || save?.target === target) return
    if (opened?.status !== 'done' || !opened.ok) return
    const entry = opened.value
    if (entry.state !== 'found' || entry.source !== 'dictionary') return
    const lemma = entryLemma(entry)
    setSave({ target, state: 'saving' })
    void saveWord({
      book,
      term: entry.term,
      position: at,
      ...(target.context ? { sentence: target.context } : {}),
      ...(lemma ? { lemma } : {}),
      language: entry.language,
      definition: definitionText(entry),
    }).then((result) =>
      setSave((current) =>
        current?.target !== target
          ? current
          : result.ok
            ? { target, state: 'saved', id: result.value.word.id }
            : { target, state: 'failed' },
      ),
    )
  }, [book, target, saveWords, save, opened])

  const shown = save && save.target === target && 'id' in save ? save : null
  const saved: SavedWord | null = shown
    ? {
        term: shown.target.term ?? '',
        state: shown.state,
        remove: async () => {
          if (shown.state !== 'saved') return false
          const update = (state: SavedWord['state']) =>
            setSave((current) => (current?.target === shown.target ? { ...shown, state } : current))
          update('removing')
          const result = await deleteWord(shown.id)
          const removed = result.ok || result.problem === 'not_found'
          update(removed ? 'removed' : 'saved')
          return removed
        },
      }
    : null

  const open = (target: LookupTarget, at: PagePosition) => {
    position.current = at
    dispatch({ type: 'open', target, to: readTarget() ?? defaultTarget(navigator.languages ?? [], lang) })
  }
  return { ...card, dispatch, store, lang, setup, saved, open }
}
