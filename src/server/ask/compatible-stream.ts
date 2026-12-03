import '@tanstack/react-start/server-only'
import type Anthropic from '@anthropic-ai/sdk'
import type OpenAI from 'openai'
import type { AskEvent } from '~/shared/ask/events'
import { OPENAI_SYSTEM_PROMPT } from './context.ts'
import { type OpenAiUsage, partText } from './openai-stream.ts'

type Chunk = OpenAI.Chat.Completions.ChatCompletionChunk
type FinishReason = Chunk['choices'][number]['finish_reason']

/** Claude's stop words for Chat Completions' finish reasons, so `done` reads the same whichever model answered. */
const STOPS: Record<NonNullable<FinishReason>, string> = {
  stop: 'end_turn',
  length: 'max_tokens',
  content_filter: 'refusal',
  tool_calls: 'end_turn',
  function_call: 'end_turn',
}

const NO_USAGE: OpenAiUsage = { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0 }

/**
 * Maps a Chat Completions stream to Ask's events: its text as it arrives, and nothing for citations, which the endpoint
 * doesn't give. The stop comes from the last finish reason, and the usage from the last chunk, which servers send when
 * asked with `stream_options: { include_usage: true }`; zeros when one leaves it out.
 */
export function compatibleEventMapper() {
  let stop: string | null = null
  let usage = NO_USAGE
  let servedBy: string | null = null
  return {
    map(chunk: Chunk): AskEvent[] {
      servedBy = chunk.model || servedBy
      if (chunk.usage) {
        const cached = chunk.usage.prompt_tokens_details?.cached_tokens ?? 0
        usage = {
          inputTokens: Math.max(0, chunk.usage.prompt_tokens - cached),
          cacheReadTokens: cached,
          cacheWriteTokens: 0,
          outputTokens: chunk.usage.completion_tokens,
        }
      }
      const events: AskEvent[] = []
      for (const choice of chunk.choices) {
        const text = choice.delta?.content
        if (text) events.push({ type: 'text', text })
        if (choice.finish_reason) stop = STOPS[choice.finish_reason] ?? 'end_turn'
      }
      return events
    },
    /** Why the answer stopped, in Claude's words; null until the stream has said. */
    stop: (): string | null => stop,
    usage: (): OpenAiUsage => usage,
    get servedBy(): string | null {
      return servedBy
    },
  }
}

/** The system prompt, then the same messages GPT gets, as Chat Completions messages. */
export function compatibleMessages(
  messages: readonly Anthropic.Beta.BetaMessageParam[],
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  return [
    { role: 'system', content: OPENAI_SYSTEM_PROMPT },
    ...messages.map((m) => ({
      role: m.role,
      content: typeof m.content === 'string' ? m.content : (m.content ?? []).map(partText).join('\n\n'),
    })),
  ]
}
