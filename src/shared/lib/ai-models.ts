/** Whose model answers: Anthropic's, OpenAI's, Google's Gemini, or the reader's own OpenAI-compatible endpoint's. */
export type AiProvider = 'anthropic' | 'openai' | 'gemini' | 'compatible'

interface ProviderTraits {
  name: string
  /** The family name its models go by in messages, such as "Claude couldn’t answer that". */
  family: string
  /**
   * Whether answers link to the pages they use, through citations: Claude's do. Quizzes and flashcards work either
   * way; without citations their items link to the page their quote is on.
   */
  citations: boolean
}

export const AI_PROVIDERS: Record<AiProvider, ProviderTraits> = {
  anthropic: { name: 'Anthropic', family: 'Claude', citations: true },
  openai: { name: 'OpenAI', family: 'GPT', citations: false },
  gemini: { name: 'Gemini', family: 'Gemini', citations: false },
  compatible: { name: 'Your endpoint', family: 'Your model', citations: false },
}

/**
 * GPT costs assume OpenAI's standard rates for a first question that sends 200–400K tokens of a long book, the same
 * book the Claude lines describe; follow-ups reuse OpenAI's prompt cache.
 */
export const AI_MODELS = [
  {
    id: 'claude-opus-5-5',
    provider: 'anthropic',
    name: 'Claude Opus 5.5',
    description: 'The most capable. A first question on a long book costs about $1–2, follow-ups a few cents.',
  },
  {
    id: 'claude-sonnet-5-5',
    provider: 'anthropic',
    name: 'Claude Sonnet 5.5',
    description: 'Quick and capable, about half the cost of Opus: $0.60–1 for a first question on a long book.',
  },
  {
    id: 'claude-haiku-5-5',
    provider: 'anthropic',
    name: 'Claude Haiku 5.5',
    description: 'The fastest and cheapest: about $0.25 for a first question on a long book, a cent after that.',
  },
  {
    id: 'gpt-6.2-astra',
    provider: 'openai',
    name: 'GPT-6.2 Astra',
    description: 'OpenAI’s most capable. A first question on a long book costs about $2–6, follow-ups about 10 cents.',
  },
  {
    id: 'gpt-6.1-terra',
    provider: 'openai',
    name: 'GPT-6.1 Terra',
    description: 'Fast and efficient: about $0.20–0.80 for a first question on a long book, a cent or two after that.',
  },
  {
    id: 'gpt-6-luna',
    provider: 'openai',
    name: 'GPT-6 Luna',
    description: 'OpenAI’s fastest and cheapest: a few cents for a first question on a long book.',
  },
  {
    id: 'gemini-4-carbon',
    provider: 'gemini',
    name: 'Gemini 4 Carbon',
    description:
      'Google’s most capable. A first question on a long book costs about $0.60–1.50, follow-ups a few cents.',
  },
  {
    id: 'gemini-4-neon',
    provider: 'gemini',
    name: 'Gemini 4 Neon',
    description: 'Fast frontier intelligence: about $0.30–0.80 for a first question on a long book.',
  },
  {
    id: 'gemini-helium',
    provider: 'gemini',
    name: 'Gemini Helium',
    description: 'Google’s fastest and cheapest everyday model: a few cents for a first question on a long book.',
  },
] as const satisfies readonly { id: string; provider: AiProvider; name: string; description: string }[]

export type AiModelId = (typeof AI_MODELS)[number]['id']

export const DEFAULT_AI_MODEL: AiModelId = 'claude-opus-5-5'

/**
 * The model X-Ray indexes a book with for each provider, whichever model the reader chose for Ask: each provider's
 * cheapest, since extraction is simple work, or the reader's endpoint's own model.
 */
export const XRAY_MODEL: Record<AiProvider, AiChoice> = {
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-6-luna',
  gemini: 'gemini-helium',
  compatible: 'compatible',
}

export function isAiModel(value: unknown): value is AiModelId {
  return AI_MODELS.some((m) => m.id === value)
}

/** What a reader can choose: a listed model, or the model on their own endpoint, whose name they saved with it. */
export type AiChoice = AiModelId | 'compatible'

export function isAiChoice(value: unknown): value is AiChoice {
  return value === 'compatible' || isAiModel(value)
}

/** The stored choice, or the default for none or one this release doesn't know. */
export function resolveAiChoice(stored: string | null | undefined): AiChoice {
  return isAiChoice(stored) ? stored : DEFAULT_AI_MODEL
}

/** A choice's name for display; the endpoint's own model is named where its saved name is known. */
export function aiModelName(id: AiChoice): string {
  if (id === 'compatible') return AI_PROVIDERS.compatible.name
  return AI_MODELS.find((m) => m.id === id)?.name ?? id
}

export const providerOf = (id: AiChoice): AiProvider =>
  id === 'compatible' ? 'compatible' : (AI_MODELS.find((m) => m.id === id)?.provider ?? 'anthropic')

export const providerName = (provider: AiProvider): string => AI_PROVIDERS[provider].name
