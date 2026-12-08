import { describe, expect, it } from 'vitest'
import { noteAi, parseNoteAiBody } from '~/shared/notes/ai-contract'

const PAGE = '6f1c0000-0000-4000-8000-000000000001'

describe('parseNoteAiBody', () => {
  it('reads a page read, a summary and cards', () => {
    expect(parseNoteAiBody({ action: 'read', pageId: PAGE })).toEqual({ action: 'read', pageId: PAGE })
    expect(parseNoteAiBody({ action: 'summary' })).toEqual({ action: 'summary' })
    expect(parseNoteAiBody({ action: 'cards' })).toEqual({ action: 'cards' })
  })

  it.each([
    ['nothing', null],
    ['an array', []],
    ['an unknown action', { action: 'ask' }],
    ['a read without a page', { action: 'read' }],
    ['a read of a page that isn’t an id', { action: 'read', pageId: 'page-1' }],
    ['a summary with a page', { action: 'summary', pageId: PAGE }],
    ['cards with a page', { action: 'cards', pageId: PAGE }],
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
