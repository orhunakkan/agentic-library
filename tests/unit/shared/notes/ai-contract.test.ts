import { describe, expect, it } from 'vitest'
import { noteAi, parseNoteAiBody } from '~/shared/notes/ai-contract'
import { NOTE_AI_MAX_BYTES } from '~/shared/notes/limits'

const PAGE = '6f1c0000-0000-4000-8000-000000000001'

const TURN = { question: 'Who?', answer: 'Keynes.' }
const ASK = { action: 'ask', question: 'Why?', turns: [TURN] }
const CORRECT = { action: 'correct', pageId: PAGE, text: 'Supply', basedOn: 'Suply', revision: 2 }

describe('parseNoteAiBody', () => {
  it('reads a page read, a summary and cards', () => {
    expect(parseNoteAiBody({ action: 'read', pageId: PAGE })).toEqual({ action: 'read', pageId: PAGE })
    expect(parseNoteAiBody({ action: 'summary' })).toEqual({ action: 'summary' })
    expect(parseNoteAiBody({ action: 'cards' })).toEqual({ action: 'cards' })
  })

  it('reads a correction, its text cleaned but what it is based on as it came, and a drop', () => {
    expect(parseNoteAiBody(CORRECT)).toEqual(CORRECT)
    expect(parseNoteAiBody({ ...CORRECT, text: ' a\r\nb\u0000\tc \n', basedOn: ' as it was ' })).toEqual({
      ...CORRECT,
      text: 'a\nb\tc',
      basedOn: ' as it was ',
    })
    expect(parseNoteAiBody({ ...CORRECT, text: '  \n', basedOn: null })).toEqual({
      ...CORRECT,
      text: '',
      basedOn: null,
    })
    expect(parseNoteAiBody({ action: 'drop-own', pageId: PAGE })).toEqual({ action: 'drop-own', pageId: PAGE })
  })

  it('reads a question, trimmed, with up to six earlier turns', () => {
    expect(parseNoteAiBody({ ...ASK, question: ' Why?\n' })).toEqual(ASK)
    const longest = {
      action: 'ask',
      question: '😀'.repeat(1_000),
      turns: Array(6).fill({ question: '😀'.repeat(1_000), answer: '😀'.repeat(8_000) }),
    }
    expect(parseNoteAiBody(longest)).toEqual(longest)
    expect(new TextEncoder().encode(JSON.stringify(longest)).length).toBeLessThan(NOTE_AI_MAX_BYTES)
  })

  it('counts a correction’s characters as the database does, once it is cleaned', () => {
    const longest = '😀'.repeat(5_000)
    expect(parseNoteAiBody({ ...CORRECT, text: `  ${longest}\n` })).toEqual({ ...CORRECT, text: longest })
    expect(parseNoteAiBody({ ...CORRECT, text: `${longest}x` })).toBeNull()
  })

  it.each([
    ['nothing', null],
    ['an array', []],
    ['an unknown action', { action: 'translate' }],
    ['a question without its turns', { action: 'ask', question: 'Why?' }],
    ['an empty question', { ...ASK, question: ' \n' }],
    ['a question past 1,000 characters', { ...ASK, question: 'x'.repeat(1_001) }],
    ['more than six turns', { ...ASK, turns: Array(7).fill(TURN) }],
    ['a turn with no answer', { ...ASK, turns: [{ question: 'Who?' }] }],
    ['a turn with another key', { ...ASK, turns: [{ ...TURN, pages: [1] }] }],
    ['a turn whose answer is past 8,000 characters', { ...ASK, turns: [{ ...TURN, answer: 'x'.repeat(8_001) }] }],
    ['a turn whose question is past 1,000 characters', { ...ASK, turns: [{ ...TURN, question: 'x'.repeat(1_001) }] }],
    ['turns that aren’t a list', { ...ASK, turns: 'none' }],
    ['a question with another key', { ...ASK, pageId: PAGE }],
    ['a read without a page', { action: 'read' }],
    ['a read of a page that isn’t an id', { action: 'read', pageId: 'page-1' }],
    ['a summary with a page', { action: 'summary', pageId: PAGE }],
    ['cards with a page', { action: 'cards', pageId: PAGE }],
    ['a correction without what it is based on', { action: 'correct', pageId: PAGE, text: 'x', revision: 1 }],
    ['a correction of a page that isn’t an id', { ...CORRECT, pageId: 'page-1' }],
    ['a correction that isn’t text', { ...CORRECT, text: 3 }],
    ['a correction based on something that isn’t text', { ...CORRECT, basedOn: 3 }],
    ['a correction on no revision', { ...CORRECT, revision: 0 }],
    ['a correction past 5,000 characters', { ...CORRECT, text: 'x'.repeat(5_001) }],
    ['a correction based on more than a text holds', { ...CORRECT, basedOn: 'x'.repeat(5_001) }],
    ['a correction with another key', { ...CORRECT, model: 'm' }],
    ['a drop without a page', { action: 'drop-own' }],
    ['a drop with a text', { action: 'drop-own', pageId: PAGE, text: 'x' }],
    ['another key', { action: 'summary', model: 'claude-opus-5-5' }],
  ])('refuses %s', (_, value) => {
    expect(parseNoteAiBody(value)).toBeNull()
  })
})

describe('noteAi', () => {
  it('is posted to the note’s ai path, with its id encoded', () => {
    expect(noteAi('abc').path).toBe('/account/notes/abc/ai')
    expect(noteAi('a/b').path).toBe('/account/notes/a%2Fb/ai')
  })
})
