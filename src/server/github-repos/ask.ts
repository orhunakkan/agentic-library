import '@tanstack/react-start/server-only'
import { providerOf } from '../../shared/lib/ai-models.ts'
import { canUse } from '../api-keys.ts'
import { answerResponse, modelRequest } from '../ask/ask.ts'
import { REPO_OPENAI_SYSTEM_PROMPT, REPO_SYSTEM_PROMPT } from '../ask/context.ts'
import { requestIp } from '../auth.ts'
import { take } from '../quota.ts'
import { type Gate, signedInEndpoints } from '../signed-in.ts'
import { getAiModel } from '../users.ts'
import { githubFailure } from './actions.ts'
import { fileReader, loadRepoAsk, repoAskMessages, repoContext } from './ask-context.ts'
import { parseRepoAskInput } from './ask-input.ts'
import { repoTools } from './ask-tools.ts'
import type { GitHubOptions } from './github.ts'
import { isRepoId } from './input.ts'
import { findRepo, type RepoRow } from './store.ts'
import { EMPTY_COMMIT } from './view.ts'

const MAX_BODY_BYTES = 64 * 1024

export type RepoAskRefusal =
  | 'signed_out'
  | 'not_found'
  | 'invalid'
  | 'no_key'
  | 'limit'
  | 'too_long'
  | 'failed'
  | 'busy'
  | 'unavailable'

const asks = signedInEndpoints<RepoAskRefusal>({ maxBytes: MAX_BODY_BYTES })
const { fail } = asks

const PROMPTS = { claude: REPO_SYSTEM_PROMPT, openai: REPO_OPENAI_SYSTEM_PROMPT }

export interface RepoAskOptions {
  /** The AI providers' fetch, for tests. */
  fetch?: typeof fetch
  github?: GitHubOptions
}

/** The reader's repository, if it has something to ask about: not gone from GitHub, and not empty. */
async function askedRepo({ session, db }: Gate, id: string): Promise<RepoRow | Response> {
  const row = isRepoId(id) ? await findRepo(db, session.userId, id) : null
  if (!row || row.goneAt || row.commitSha === EMPTY_COMMIT) return fail(404, 'not_found')
  return row
}

/**
 * Answers a question about a saved repository, read at its pinned commit: its tree as text, and its README and the
 * file (or folder's README) the reader has open as cited documents. It runs on the reader's own Anthropic or OpenAI
 * key, as book Ask does, and takes one unit of the Ask quota; each file fetched from GitHub takes a repository view.
 * The model may read other files with the read_file tool (`ask-tools.ts`), each a repository view too.
 * A reader whose chosen model is their own endpoint is refused as no_key: Ask about a repository needs Claude or GPT.
 */
export const handleRepoAsk = (request: Request, id: string, options: RepoAskOptions = {}) =>
  asks.post(
    request,
    { log: 'repo ask', before: (gate) => askedRepo(gate, id), parse: parseRepoAskInput },
    async ({ session, db, pre: row, input }) => {
      const { userId } = session
      const model = await getAiModel(db, userId)
      const provider = providerOf(model)
      if (model === 'compatible' || provider === 'compatible' || !(await canUse(db, userId, provider)))
        return fail(409, 'no_key')

      const loaded = await loadRepoAsk(row, userId, input.path, options.github)
      if (!loaded.ok) {
        if (loaded.problem === 'limited') return fail(429, 'limit', { retryAt: loaded.retryAt.toISOString() })
        if (loaded.problem === 'missing') return fail(400, 'invalid')
        if (loaded.problem === 'gone' || loaded.problem === 'not-found') return fail(404, 'not_found')
        return githubFailure(loaded)
      }
      const context = repoContext(row.id, loaded.sources)
      const messages = repoAskMessages({
        context,
        repo: { owner: row.owner, name: row.name, commit: row.commitSha },
        tree: loaded.listing,
        open: loaded.open,
        question: input.question,
        quote: input.quote,
        history: input.history,
      })

      const taken = await take(db, userId, 'ask', {
        ip: requestIp(request),
        detail: { repo: row.id, model, provider, path: input.path },
      })
      if (!taken.ok) return fail(429, 'limit', { retryAt: taken.retryAt.toISOString() })
      return answerResponse(request, {
        db,
        userId,
        settle: taken.settle,
        action: null,
        study: null,
        request: modelRequest(provider, model, messages, PROMPTS),
        context,
        fetch: options.fetch,
        tools: repoTools(fileReader(row, userId, loaded.tree, options.github)),
      })
    },
  )
