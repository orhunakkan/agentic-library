import '@tanstack/react-start/server-only'
import type { AskPromptChoice } from '~/shared/ask-prompts/prompts'
import { type AiChoice, type AiProvider, providerOf } from '~/shared/lib/ai-models'
import { getEndpoint } from '../ai-endpoint/store.ts'
import { getKeyStatuses } from '../api-keys.ts'
import { listPrompts } from '../ask-prompts/store.ts'
import { toPromptChoice } from '../ask-prompts/view.ts'
import { getKeepAskHistory } from '../ask-threads/store.ts'
import { sessionForRequest } from '../auth.ts'
import { getDb, isDatabaseConfigured } from '../db.ts'
import { logError } from '../redact.ts'
import { getAiModel } from '../users.ts'
import { getSaveWords } from '../vocabulary/store.ts'

export type AskSetup =
  | { signedIn: false }
  | {
      signedIn: true
      /** Whether the chosen model can be used: a key is saved for its provider, or the reader's endpoint is saved. */
      hasKey: boolean
      keys: Record<AiProvider, boolean>
      model: AiChoice
      /** The model's name on the reader's own endpoint, when they saved one. */
      endpointModel: string | null
      provider: AiProvider
      prompts: AskPromptChoice[]
      /** Whether the lookup card saves the words the reader looks up in the dictionary. */
      saveWords: boolean
      /** Whether the reader keeps their Ask conversations in their account: off until they turn it on. */
      keepAskHistory: boolean
    }

export async function askSetup(request: Request): Promise<AskSetup> {
  if (!isDatabaseConfigured()) return { signedIn: false }
  try {
    const session = await sessionForRequest(request)
    if (!session) return { signedIn: false }
    const db = getDb()
    const [saved, endpoint, model, prompts, saveWords, keepAskHistory] = await Promise.all([
      getKeyStatuses(db, session.userId),
      getEndpoint(db, session.userId),
      getAiModel(db, session.userId),
      listPrompts(db, session.userId),
      getSaveWords(db, session.userId),
      getKeepAskHistory(db, session.userId),
    ])
    const keys = {
      anthropic: saved.some((k) => k.provider === 'anthropic'),
      openai: saved.some((k) => k.provider === 'openai'),
      gemini: saved.some((k) => k.provider === 'gemini'),
      compatible: endpoint !== null,
    }
    const provider = providerOf(model)
    return {
      signedIn: true,
      hasKey: keys[provider],
      keys,
      model,
      endpointModel: endpoint?.model ?? null,
      provider,
      prompts: prompts.map(toPromptChoice),
      saveWords,
      keepAskHistory,
    }
  } catch (error) {
    logError('ask setup', error)
    return { signedIn: false }
  }
}
