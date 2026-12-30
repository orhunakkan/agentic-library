import '@tanstack/react-start/server-only'
import type Anthropic from '@anthropic-ai/sdk'
import type { Interactions } from '@google/genai'
import type { AskEvent } from '~/shared/ask/events'
import { isObject } from '~/shared/lib/json-shape'
import { GeminiResponseError } from '../gemini.ts'
import { messageText, type OpenAiUsage } from './openai-stream.ts'

type StreamEvent = Interactions.InteractionSSEEvent
type StreamInteraction = Interactions.InteractionCompletedEvent['interaction']

interface TrackedThought {
  kind: 'thought'
  signature?: string
}

interface TrackedOutput {
  kind: 'model_output'
  text: string
}

interface TrackedCall {
  kind: 'function_call'
  id: string
  name: string
  initialArgs: Record<string, unknown> | null
  argsText: string
}

type TrackedStep = TrackedThought | TrackedOutput | TrackedCall

function parseCallArguments(argsText: string, initialArgs: Record<string, unknown> | null): Record<string, unknown> {
  if (argsText) {
    try {
      const parsed: unknown = JSON.parse(argsText)
      if (isObject(parsed)) return parsed
    } catch {
      return {}
    }
  }
  return initialArgs ?? {}
}

function finalizeStep(tracked: TrackedStep): Interactions.Step | null {
  switch (tracked.kind) {
    case 'thought':
      return tracked.signature ? { type: 'thought', signature: tracked.signature } : null
    case 'model_output':
      return tracked.text ? { type: 'model_output', content: [{ type: 'text', text: tracked.text }] } : null
    case 'function_call':
      return {
        type: 'function_call',
        id: tracked.id,
        name: tracked.name,
        arguments: parseCallArguments(tracked.argsText, tracked.initialArgs),
      }
  }
}

/** The stop reasons Claude's stream gives, so `done` reads the same whichever provider answered. */
function stopOf(status: string): string | null {
  if (status === 'completed' || status === 'requires_action') return 'end_turn'
  if (status === 'incomplete' || status === 'budget_exceeded' || status === 'requires_continuation') return 'max_tokens'
  if (status === 'cancelled') return 'refusal'
  return null
}

/**
 * Maps a Gemini Interactions API stream to Ask's events: text as it arrives, nothing for citations, and collects
 * finalized thought, output and function_call steps for multi-round tool calls.
 */
export function geminiEventMapper() {
  let interaction: StreamInteraction | null = null
  const active = new Map<number, TrackedStep>()
  const finalized = new Map<number, Interactions.Step>()

  const startStep = (index: number, step: Interactions.Step) => {
    if (step.type === 'thought') {
      active.set(index, { kind: 'thought', signature: step.signature })
    } else if (step.type === 'model_output') {
      active.set(index, { kind: 'model_output', text: '' })
    } else if (step.type === 'function_call') {
      const initialArgs = isObject(step.arguments) && Object.keys(step.arguments).length > 0 ? step.arguments : null
      active.set(index, { kind: 'function_call', id: step.id, name: step.name, initialArgs, argsText: '' })
    }
  }

  const flush = (index: number) => {
    const tracked = active.get(index)
    if (!tracked) return
    active.delete(index)
    const built = finalizeStep(tracked)
    if (built) finalized.set(index, built)
  }

  const orderedSteps = (): Interactions.Step[] => {
    for (const index of [...active.keys()]) flush(index)
    return [...finalized.entries()].sort((a, b) => a[0] - b[0]).map(([, step]) => step)
  }

  return {
    map(event: StreamEvent): AskEvent[] {
      switch (event.event_type) {
        case 'interaction.created':
        case 'interaction.completed':
          interaction = event.interaction
          return []
        case 'interaction.status_update':
          if (interaction) interaction = { ...interaction, status: event.status }
          return []
        case 'step.start':
          startStep(event.index, event.step)
          return []
        case 'step.delta': {
          const tracked = active.get(event.index)
          if (event.delta.type === 'text') {
            const text = event.delta.text ?? ''
            if (tracked?.kind === 'model_output') tracked.text += text
            return text ? [{ type: 'text', text }] : []
          }
          if (event.delta.type === 'thought_signature' && tracked?.kind === 'thought') {
            tracked.signature = event.delta.signature
          }
          if (event.delta.type === 'arguments_delta' && tracked?.kind === 'function_call') {
            tracked.argsText += event.delta.arguments ?? ''
          }
          return []
        }
        case 'step.stop':
          flush(event.index)
          return []
        case 'error':
          throw new GeminiResponseError(event.error?.code ?? null, event.error?.message)
        default:
          return []
      }
    },
    /** Why the answer stopped, in Claude's words, once the stream has ended; null when it ended without finishing. */
    stop(): string | null {
      return interaction ? stopOf(interaction.status) : null
    },
    get interaction(): StreamInteraction | null {
      return interaction
    },
    get steps(): Interactions.Step[] {
      return orderedSteps()
    },
    get calls(): Interactions.FunctionCallStep[] {
      return orderedSteps().filter((step): step is Interactions.FunctionCallStep => step.type === 'function_call')
    },
  }
}

/** Gemini counts cached tokens inside total_input_tokens; Claude counts them apart, as the usage records do. */
export function geminiUsage(usage: Interactions.Usage | null | undefined): OpenAiUsage {
  const cached = usage?.total_cached_tokens ?? 0
  return {
    inputTokens: Math.max(0, (usage?.total_input_tokens ?? 0) - cached),
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
    outputTokens: usage?.total_output_tokens ?? 0,
  }
}

/**
 * The same messages Claude is sent, as Interactions API steps: each document becomes a <document> of its pages' text,
 * since Gemini answers don't link to book pages.
 */
export function geminiInput(messages: readonly Anthropic.Beta.BetaMessageParam[]): Interactions.Step[] {
  return messages.map((message) =>
    message.role === 'assistant'
      ? { type: 'model_output', content: [{ type: 'text', text: messageText(message) }] }
      : { type: 'user_input', content: [{ type: 'text', text: messageText(message) }] },
  )
}
