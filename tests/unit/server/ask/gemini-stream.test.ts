import type Anthropic from '@anthropic-ai/sdk'
import type { Interactions } from '@google/genai'
import { describe, expect, it } from 'vitest'
import { geminiEventMapper, geminiInput, geminiUsage } from '~/server/ask/gemini-stream'
import { GeminiResponseError } from '~/server/gemini'

type StreamEvent = Interactions.InteractionSSEEvent

const created = (model = 'gemini-helium'): StreamEvent => ({
  event_type: 'interaction.created',
  interaction: { id: 'int_1', status: 'in_progress', model },
})

const completed = (
  status: 'completed' | 'incomplete' | 'budget_exceeded' | 'cancelled' | 'requires_action' | 'failed' = 'completed',
  usage?: Interactions.Usage,
  model = 'gemini-helium',
): StreamEvent => ({
  event_type: 'interaction.completed',
  interaction: { id: 'int_1', status, model, ...(usage ? { usage } : {}) },
})

const run = (events: StreamEvent[]) => {
  const mapper = geminiEventMapper()
  const out = events.flatMap((event) => mapper.map(event))
  return { out, mapper }
}

describe('geminiEventMapper', () => {
  it('passes text deltas on as text events, with no citation events', () => {
    const { out, mapper } = run([
      created(),
      { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'The book ' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: '' } },
      { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'says so.' } },
      { event_type: 'step.stop', index: 0 },
      completed(),
    ])
    expect(out).toEqual([
      { type: 'text', text: 'The book ' },
      { type: 'text', text: 'says so.' },
    ])
    expect(mapper.stop()).toBe('end_turn')
    expect(mapper.steps).toEqual([{ type: 'model_output', content: [{ type: 'text', text: 'The book says so.' }] }])
  })

  it('ignores thought summaries while preserving thought signatures for multi-round tool calls', () => {
    const { out, mapper } = run([
      created(),
      { event_type: 'step.start', index: 0, step: { type: 'thought' } },
      {
        event_type: 'step.delta',
        index: 0,
        delta: { type: 'thought_summary', content: { type: 'text', text: 'thinking...' } },
      },
      { event_type: 'step.delta', index: 0, delta: { type: 'thought_signature', signature: 'sig_abc' } },
      { event_type: 'step.stop', index: 0 },
      {
        event_type: 'step.start',
        index: 1,
        step: { type: 'function_call', id: 'call_1', name: 'read_file', arguments: {} },
      },
      { event_type: 'step.delta', index: 1, delta: { type: 'arguments_delta', arguments: '{"path":' } },
      { event_type: 'step.delta', index: 1, delta: { type: 'arguments_delta', arguments: '"README.md"}' } },
      { event_type: 'step.stop', index: 1 },
      completed('requires_action'),
    ])
    expect(out).toEqual([])
    expect(mapper.stop()).toBe('end_turn')
    expect(mapper.calls).toEqual([
      { type: 'function_call', id: 'call_1', name: 'read_file', arguments: { path: 'README.md' } },
    ])
    expect(mapper.steps).toEqual([
      { type: 'thought', signature: 'sig_abc' },
      { type: 'function_call', id: 'call_1', name: 'read_file', arguments: { path: 'README.md' } },
    ])
  })

  it('keeps function_call arguments delivered whole in step.start', () => {
    const { mapper } = run([
      created(),
      {
        event_type: 'step.start',
        index: 0,
        step: { type: 'function_call', id: 'call_2', name: 'read_file', arguments: { path: 'src/index.ts' } },
      },
      { event_type: 'step.stop', index: 0 },
      completed('requires_action'),
    ])
    expect(mapper.calls).toEqual([
      { type: 'function_call', id: 'call_2', name: 'read_file', arguments: { path: 'src/index.ts' } },
    ])
  })

  it('maps incomplete and budget_exceeded to max_tokens, cancelled to refusal, and unfinished to null', () => {
    expect(run([created(), completed('incomplete')]).mapper.stop()).toBe('max_tokens')
    expect(run([created(), completed('budget_exceeded')]).mapper.stop()).toBe('max_tokens')
    expect(run([created(), completed('cancelled')]).mapper.stop()).toBe('refusal')
    expect(run([created(), completed('failed')]).mapper.stop()).toBeNull()
    expect(run([created()]).mapper.stop()).toBeNull()
    expect(geminiEventMapper().stop()).toBeNull()
  })

  it('throws GeminiResponseError on an error event', () => {
    const mapper = geminiEventMapper()
    const failed: StreamEvent = {
      event_type: 'error',
      error: { code: 'resource_exhausted', message: 'rate limit' },
    }
    expect(() => mapper.map(failed)).toThrow(GeminiResponseError)
    try {
      mapper.map(failed)
    } catch (error) {
      expect((error as GeminiResponseError).code).toBe('resource_exhausted')
    }
  })

  it('keeps the last interaction metadata for its model and usage', () => {
    const usage: Interactions.Usage = {
      total_input_tokens: 1_000,
      total_cached_tokens: 800,
      total_output_tokens: 50,
    }
    const { mapper } = run([created('gemini-4-neon'), completed('completed', usage, 'gemini-4-neon')])
    expect(mapper.interaction?.model).toBe('gemini-4-neon')
    expect(mapper.interaction?.usage).toEqual(usage)
  })
})

describe('geminiUsage', () => {
  it('counts cached tokens apart from the other input tokens', () => {
    expect(
      geminiUsage({
        total_input_tokens: 1_000,
        total_cached_tokens: 800,
        total_output_tokens: 50,
      }),
    ).toEqual({ inputTokens: 200, cacheReadTokens: 800, cacheWriteTokens: 0, outputTokens: 50 })
  })

  it('reads no usage as zeros', () => {
    expect(geminiUsage(undefined)).toEqual({ inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 })
  })
})

describe('geminiInput', () => {
  const page = (text: string) => ({ type: 'text' as const, text })
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: 'user',
      content: [
        {
          type: 'document',
          source: { type: 'content', content: [page('Chapter 1: Start, page 1\n\nFirst.'), page('Second.')] },
          title: 'A "Book" <1>: chapter 1, up to the reader’s page',
          citations: { enabled: true },
        },
        { type: 'text', text: 'The documents above hold the book up to the reader’s page, and no further.' },
      ],
    },
    { role: 'assistant', content: 'An earlier answer.' },
    { role: 'user', content: 'The reader is on page 1.\n\nTheir question:\nWhat happens?' },
  ]

  it('converts Claude messages into Interactions API steps with document text preserved', () => {
    expect(geminiInput(messages)).toEqual([
      {
        type: 'user_input',
        content: [
          {
            type: 'text',
            text: '<document title="A &quot;Book&quot; &lt;1&gt;: chapter 1, up to the reader’s page">\nChapter 1: Start, page 1\n\nFirst.\n\nSecond.\n</document>\n\nThe documents above hold the book up to the reader’s page, and no further.',
          },
        ],
      },
      { type: 'model_output', content: [{ type: 'text', text: 'An earlier answer.' }] },
      {
        type: 'user_input',
        content: [{ type: 'text', text: 'The reader is on page 1.\n\nTheir question:\nWhat happens?' }],
      },
    ])
  })
})
