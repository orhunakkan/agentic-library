import { describe, expect, it } from 'vitest'
import {
  APPLIES_TO_CHOICES,
  appliesToText,
  counterText,
  countText,
  deleteQuestion,
  EMPTY_TEXT,
  moveLabel,
  PROMPTS_INTRO,
  type PromptProblem,
  type PromptStatus,
  promptProblemText,
  statusText,
} from '~/client/features/ask-prompts/prompt-messages'
import { STARTER_PROMPTS } from '~/shared/ask-prompts/starters'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

const SENTENCES: Record<PromptProblem, string> = {
  name_empty: 'Give the prompt a name.',
  name_too_long: 'Keep the name to 60 characters.',
  instruction_empty: 'Write what the prompt should ask.',
  instruction_too_long: 'Keep the prompt to 2,000 characters.',
  reserved: 'A prompt can’t contain the text “<reader-prompt”.',
  exists: 'You already have a prompt called “Recap”. Pick another name.',
  quota: 'You have 20 prompts, the most an account can keep. Delete one to add another.',
  not_found: 'That prompt isn’t there any more. It may have been deleted on another device.',
  signed_out: 'Sign in again to change your prompts.',
  failed: 'Couldn’t save the prompt. Try again.',
}
const STATUSES: PromptStatus[] = ['saved', 'deleted', 'moved-up', 'moved-down']

describe('promptProblemText', () => {
  it('has the sentence for every code', () => {
    for (const [code, sentence] of Object.entries(SENTENCES)) {
      expect(english._(promptProblemText(code as PromptProblem, 'Recap'))).toBe(sentence)
    }
  })
})

describe('the page’s lines', () => {
  it('counts, labels and reports', () => {
    expect(english._(countText(3))).toBe('3 of 20 prompts')
    expect(english._(counterText(1850, 'en'))).toBe('1,850 of 2,000')
    expect(english._(appliesToText('pages'))).toBe('On the pages you’ve read')
    expect(english._(appliesToText('passage'))).toBe('On a passage you select')
    expect(english._(statusText('saved', 'A'))).toBe('Saved “A”.')
    expect(english._(statusText('deleted', 'A'))).toBe('Deleted “A”.')
    expect(english._(statusText('moved-up', 'A'))).toBe('Moved “A” up.')
    expect(english._(statusText('moved-down', 'A'))).toBe('Moved “A” down.')
    expect(english._(deleteQuestion('A'))).toBe('Delete the prompt “A”? Nothing else changes.')
    expect(english._(moveLabel('A', 'up'))).toBe('Move “A” up')
    expect(english._(moveLabel('A', 'down'))).toBe('Move “A” down')
  })

  it('writes the counter’s numbers as the page’s locale writes them', () => {
    expect(english._(counterText(1850, 'de'))).toBe('1.850 of 2.000')
  })

  it('leaves no English in the pseudo-locale', () => {
    const texts = [
      ...Object.keys(SENTENCES).map((code) => pseudo._(promptProblemText(code as PromptProblem, 'Ŕēçāƥ'))),
      ...STATUSES.map((status) => pseudo._(statusText(status, 'Ŕēçāƥ'))),
      pseudo._(countText(3)),
      pseudo._(counterText(1850, 'en-XA')),
      pseudo._(appliesToText('pages')),
      pseudo._(appliesToText('passage')),
      pseudo._(deleteQuestion('Ŕēçāƥ')),
      pseudo._(moveLabel('Ŕēçāƥ', 'up')),
      pseudo._(moveLabel('Ŕēçāƥ', 'down')),
      pseudo._(PROMPTS_INTRO),
      pseudo._(EMPTY_TEXT),
      ...APPLIES_TO_CHOICES.flatMap((choice) => [pseudo._(choice.label), pseudo._(choice.hint)]),
      ...STARTER_PROMPTS.flatMap((starter) => [pseudo._(starter.name), pseudo._(starter.instruction)]),
    ]
    expect(untranslatedWords(texts, ['Anthropic', 'OpenAI'])).toEqual([])
  })
})
