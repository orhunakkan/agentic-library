import type OpenAI from 'openai'
import { describe, expect, it } from 'vitest'
import { compatibleEventMapper, compatibleMessages } from '~/server/ask/compatible-stream'
import { OPENAI_SYSTEM_PROMPT } from '~/server/ask/context'
import { openAiInput } from '~/server/ask/openai-stream'

type Chunk = OpenAI.Chat.Completions.ChatCompletionChunk

const chunk = (
  delta: Chunk['choices'][number]['delta'],
  finish: Chunk['choices'][number]['finish_reason'] = null,
): Chunk => ({
  id: 'chatcmpl-1',
  object: 'chat.completion.chunk',
  created: 1,
  model: 'llama3.3:70b',
  choices: [{ index: 0, delta, finish_reason: finish }],
})

const usageChunk = (usage: Chunk['usage']): Chunk => ({ ...chunk({}), choices: [], usage })

describe('compatibleEventMapper', () => {
  it('sends each piece of text as it arrives, and nothing for a role or an empty piece', () => {
    const mapper = compatibleEventMapper()
    expect(mapper.map(chunk({ role: 'assistant', content: '' }))).toEqual([])
    expect(mapper.map(chunk({ content: 'Darcy is ' }))).toEqual([{ type: 'text', text: 'Darcy is ' }])
    expect(mapper.map(chunk({ content: null }))).toEqual([])
    expect(mapper.map(chunk({ content: 'proud.' }, 'stop'))).toEqual([{ type: 'text', text: 'proud.' }])
    expect(mapper.servedBy).toBe('llama3.3:70b')
  })

  it('says why the answer stopped in Claude’s words, and null until it has', () => {
    const cases: [Chunk['choices'][number]['finish_reason'], string][] = [
      ['stop', 'end_turn'],
      ['length', 'max_tokens'],
      ['content_filter', 'refusal'],
      ['tool_calls', 'end_turn'],
    ]
    for (const [finish, stop] of cases) {
      const mapper = compatibleEventMapper()
      mapper.map(chunk({ content: 'x' }))
      expect(mapper.stop()).toBeNull()
      mapper.map(chunk({}, finish))
      expect(mapper.stop(), String(finish)).toBe(stop)
    }
  })

  it('reads the usage from the last chunk, counting cached tokens apart, or zeros when the server leaves it out', () => {
    const mapper = compatibleEventMapper()
    expect(mapper.usage()).toEqual({ inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 })
    mapper.map(chunk({ content: 'x' }, 'stop'))
    expect(
      mapper.map(
        usageChunk({
          prompt_tokens: 1_200,
          completion_tokens: 64,
          total_tokens: 1_264,
          prompt_tokens_details: { cached_tokens: 1_000 },
        }),
      ),
    ).toEqual([])
    expect(mapper.usage()).toEqual({ inputTokens: 200, cacheReadTokens: 1_000, cacheWriteTokens: 0, outputTokens: 64 })
    const plain = compatibleEventMapper()
    plain.map(usageChunk({ prompt_tokens: 90, completion_tokens: 12, total_tokens: 102 }))
    expect(plain.usage()).toEqual({ inputTokens: 90, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 12 })
  })
})

describe('compatibleMessages', () => {
  it('sends the system prompt, then the same messages GPT gets', () => {
    const messages = [
      {
        role: 'user' as const,
        content: [
          {
            type: 'document' as const,
            source: { type: 'content' as const, content: [{ type: 'text' as const, text: 'Page 1\n\nIt is a truth' }] },
            title: 'Pride: pages 1–1',
          },
          { type: 'text' as const, text: 'Why is he proud?' },
        ],
      },
      { role: 'assistant' as const, content: 'Because.' },
      { role: 'user' as const, content: 'And then?' },
    ]
    expect(compatibleMessages(messages)).toEqual([
      { role: 'system', content: OPENAI_SYSTEM_PROMPT },
      ...openAiInput(messages),
    ])
    expect(compatibleMessages(messages)[1]).toEqual({
      role: 'user',
      content: '<document title="Pride: pages 1–1">\nPage 1\n\nIt is a truth\n</document>\n\nWhy is he proud?',
    })
  })
})
