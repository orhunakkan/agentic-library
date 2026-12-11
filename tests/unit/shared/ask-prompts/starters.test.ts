import { describe, expect, it } from 'vitest'
import { checkPrompt } from '~/shared/ask-prompts/prompts.ts'
import { STARTER_PROMPTS, starterKey } from '~/shared/ask-prompts/starters.ts'
import { loadMessages, pageI18n } from '~/shared/i18n/catalogs'

await loadMessages('en')
const english = pageI18n({ locale: 'en' })

/** Each starter as the Prompts page shows it in English, and as it fills the form. */
const STARTERS = STARTER_PROMPTS.map((starter) => ({
  key: starter.key,
  name: english._(starter.name),
  appliesTo: starter.appliesTo,
  instruction: english._(starter.instruction),
}))

describe('STARTER_PROMPTS', () => {
  it('each passes checkPrompt unchanged', () => {
    for (const { key: _, ...starter } of STARTERS) {
      expect(checkPrompt(starter)).toEqual({ ok: true, prompt: starter })
    }
  })

  it('has names unique ignoring case', () => {
    expect(new Set(STARTERS.map((s) => s.name.toLowerCase())).size).toBe(STARTERS.length)
  })

  it('has two of each kind', () => {
    expect(STARTERS.filter((s) => s.appliesTo === 'pages')).toHaveLength(2)
    expect(STARTERS.filter((s) => s.appliesTo === 'passage')).toHaveLength(2)
  })

  it('keys each one by a slug of its English name', () => {
    for (const starter of STARTERS) expect(starter.key).toBe(starterKey(starter.name))
  })
})

describe('starterKey', () => {
  it('lower-cases, drops apostrophes and hyphenates the rest', () => {
    expect(starterKey("Who's who so far")).toBe('whos-who-so-far')
    expect(starterKey('  A / B ’c ')).toBe('a-b-c')
  })
})
