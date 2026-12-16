import { describe, expect, it } from 'vitest'
import { snippetText } from '~/server/mcp/search'

describe('snippetText', () => {
  it('joins a snippet’s marked and unmarked parts, and answers nothing for no parts', () => {
    const snippet = [
      { text: 'The ', hit: false },
      { text: 'whale', hit: true },
      { text: ' is large.', hit: false },
    ]
    expect(snippetText(snippet)).toBe('The whale is large.')
    expect(snippetText([])).toBe('')
  })
})
