import { describe, expect, it } from 'vitest'
import {
  AI_MODELS,
  AI_PROVIDERS,
  aiModelName,
  DEFAULT_AI_MODEL,
  isAiChoice,
  isAiModel,
  providerName,
  providerOf,
  resolveAiChoice,
} from '~/shared/lib/ai-models'

describe('ai models', () => {
  it('offers Opus 5.5 (the default), Sonnet 5.5 and Haiku 5.5, then three GPT and three Gemini models', () => {
    expect(AI_MODELS.map((m) => m.id)).toEqual([
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'gpt-6.2-astra',
      'gpt-6.1-terra',
      'gpt-6-luna',
      'gemini-4-carbon',
      'gemini-4-neon',
      'gemini-helium',
    ])
    expect(DEFAULT_AI_MODEL).toBe('claude-opus-5-5')
  })

  it('says which provider serves each model, and so which key it needs', () => {
    expect(providerOf('claude-sonnet-5-5')).toBe('anthropic')
    expect(providerOf('gpt-6.1-terra')).toBe('openai')
    expect(providerOf('gemini-4-neon')).toBe('gemini')
    expect(AI_MODELS.filter((m) => m.provider === 'openai').every((m) => m.id.startsWith('gpt-'))).toBe(true)
    expect(AI_MODELS.filter((m) => m.provider === 'gemini').every((m) => m.id.startsWith('gemini-'))).toBe(true)
    expect(providerName('openai')).toBe('OpenAI')
    expect(providerName('anthropic')).toBe('Anthropic')
    expect(providerName('gemini')).toBe('Gemini')
  })

  it('says which providers’ answers link to pages', () => {
    expect(AI_PROVIDERS.anthropic.citations).toBe(true)
    expect(AI_PROVIDERS.openai.citations).toBe(false)
    expect(AI_PROVIDERS.gemini.citations).toBe(false)
  })

  it('reads GPT and Gemini models as stored, like Claude ones', () => {
    expect(resolveAiChoice('gpt-6-luna')).toBe('gpt-6-luna')
    expect(aiModelName('gpt-6.2-astra')).toBe('GPT-6.2 Astra')
    expect(resolveAiChoice('gemini-helium')).toBe('gemini-helium')
    expect(aiModelName('gemini-4-carbon')).toBe('Gemini 4 Carbon')
  })

  it('reads null and unknown stored values as the default', () => {
    expect(resolveAiChoice(null)).toBe('claude-opus-5-5')
    expect(resolveAiChoice(undefined)).toBe('claude-opus-5-5')
    expect(resolveAiChoice('claude-retired-1')).toBe('claude-opus-5-5')
    expect(resolveAiChoice('claude-haiku-5-5')).toBe('claude-haiku-5-5')
  })

  it('accepts only listed ids', () => {
    expect(isAiModel('claude-sonnet-5-5')).toBe(true)
    expect(isAiModel('CLAUDE-SONNET-5-5')).toBe(false)
    expect(isAiModel(42)).toBe(false)
  })

  it('names a model for display', () => {
    expect(aiModelName('claude-sonnet-5-5')).toBe('Claude Sonnet 5.5')
  })
})

describe('the reader’s own endpoint as a choice', () => {
  it('is a provider of its own, named for the reader, whose answers cite no pages', () => {
    expect(AI_PROVIDERS.compatible).toEqual({ name: 'Your endpoint', family: 'Your model', citations: false })
    expect(providerName('compatible')).toBe('Your endpoint')
    expect(providerOf('compatible')).toBe('compatible')
    expect(aiModelName('compatible')).toBe('Your endpoint')
  })

  it('is a choice beside the listed models, but not a listed model', () => {
    expect(isAiChoice('compatible')).toBe(true)
    expect(isAiChoice('gpt-6-luna')).toBe(true)
    expect(isAiChoice('Compatible')).toBe(false)
    expect(isAiChoice(null)).toBe(false)
    expect(isAiModel('compatible')).toBe(false)
    expect(AI_MODELS.map((m): string => m.id)).not.toContain('compatible')
  })

  it('is read back as stored, and anything unknown as the default', () => {
    expect(resolveAiChoice('compatible')).toBe('compatible')
    expect(resolveAiChoice('claude-haiku-5-5')).toBe('claude-haiku-5-5')
    expect(resolveAiChoice('llama3')).toBe('claude-opus-5-5')
  })
})
