import { describe, expect, it } from 'vitest'
import { HISTORY_CHARS_MAX, HISTORY_TURNS_MAX, QUESTION_MAX, QUOTE_MAX } from '~/server/ask/input'
import { parseRepoAskInput } from '~/server/github-repos/ask-input'

const body = (over: Record<string, unknown> = {}) => ({
  path: 'src/index.ts',
  question: 'What does add do?',
  quote: null,
  history: [],
  ...over,
})

describe('parseRepoAskInput', () => {
  it('reads the open path, the question, the quote and the history', () => {
    expect(
      parseRepoAskInput(
        body({
          quote: '  export function add  ',
          history: [
            { role: 'user', text: 'Hi' },
            { role: 'assistant', text: 'Hello' },
          ],
        }),
      ),
    ).toEqual({
      path: 'src/index.ts',
      question: 'What does add do?',
      quote: 'export function add',
      history: [
        { role: 'user', text: 'Hi' },
        { role: 'assistant', text: 'Hello' },
      ],
    })
  })

  it('takes a null or missing path as the root, and a missing quote and history as none', () => {
    expect(parseRepoAskInput({ path: null, question: 'Q' })).toEqual({
      path: null,
      question: 'Q',
      quote: null,
      history: [],
    })
    expect(parseRepoAskInput({ question: 'Q' })?.path).toBeNull()
  })

  it('refuses a path that isn’t one: empty, absolute, with dot segments, or not text', () => {
    for (const path of ['', '/src', 'src/../etc', './a', 'a//b', 'a\\b', 7, 'a\u0000b'])
      expect(parseRepoAskInput(body({ path })), String(path)).toBeNull()
  })

  it('refuses an empty or too long question, and a too long quote', () => {
    expect(parseRepoAskInput(body({ question: '   ' }))).toBeNull()
    expect(parseRepoAskInput(body({ question: 'q'.repeat(QUESTION_MAX + 1) }))).toBeNull()
    expect(parseRepoAskInput(body({ question: 'q'.repeat(QUESTION_MAX) }))).not.toBeNull()
    expect(parseRepoAskInput(body({ quote: 'q'.repeat(QUOTE_MAX + 1) }))).toBeNull()
    expect(parseRepoAskInput(body({ quote: 4 }))).toBeNull()
  })

  it('checks the history as book Ask does', () => {
    const turns = (n: number) => Array.from({ length: n }, () => ({ role: 'user', text: 'x' }))
    expect(parseRepoAskInput(body({ history: turns(HISTORY_TURNS_MAX + 1) }))).toBeNull()
    expect(parseRepoAskInput(body({ history: [{ role: 'system', text: 'x' }] }))).toBeNull()
    expect(parseRepoAskInput(body({ history: [{ role: 'user', text: 'x'.repeat(HISTORY_CHARS_MAX + 1) }] }))).toBeNull()
    expect(parseRepoAskInput(body({ history: 'none' }))).toBeNull()
  })

  it('refuses another shape: not an object, or with fields book Ask takes', () => {
    expect(parseRepoAskInput(null)).toBeNull()
    expect(parseRepoAskInput('question')).toBeNull()
    expect(parseRepoAskInput(body({ wholeBook: true }))).toBeNull()
    expect(parseRepoAskInput(body({ position: { chapter: 'a', page: 1 } }))).toBeNull()
  })
})
