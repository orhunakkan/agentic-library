import { afterAll, beforeEach, describe, expect } from 'vitest'
import { saveEndpoint } from '~/server/ai-endpoint/store'
import { saveKey } from '~/server/api-keys'
import { getConfig } from '~/server/config'
import { closeDb, getDb } from '~/server/db'
import { handleRepoAsk } from '~/server/github-repos/ask'
import { resetRendered } from '~/server/github-repos/files'
import { resetGitHub } from '~/server/github-repos/github'
import { addRepo, markGone } from '~/server/github-repos/store'
import { resetTrees } from '~/server/github-repos/trees'
import { EMPTY_COMMIT } from '~/server/github-repos/view'
import { ASK_LIMIT, REPO_VIEW_LIMIT } from '~/server/rate-limit'
import { setAiModel } from '~/server/users'
import { anthropicKey, anthropicStub } from '../../../stubs/anthropic-stub'
import { geminiKey, geminiStub } from '../../../stubs/gemini-stub'
import { MOVING_FIRST, SAMPLE_COMMIT } from '../../../stubs/github/fixture'
import { githubStubFetch, githubStubState, resetGitHubStub } from '../../../stubs/github-stub'
import { openAiKey, openAiStub } from '../../../stubs/openai-stub'
import { it, raw } from '../../../support/server/db-test'
import { fillPace } from '../../../support/server/pace'
import { spend } from '../../../support/server/quota'
import { newReader, sessionCookie } from '../../../support/server/users'

const db = () => getDb()

afterAll(async () => {
  await closeDb()
})
beforeEach(() => {
  resetGitHub()
  resetGitHubStub()
  resetTrees()
  resetRendered()
})

const origin = getConfig().appOrigin

/** A fetch for the AI providers that keeps each body sent, so a test can read what went out. */
function providers() {
  const sent: Record<string, unknown>[] = []
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === 'POST') sent.push(JSON.parse(await request.clone().text()))
    if (request.url.startsWith(getConfig().openAiApiBase)) return openAiStub(request)
    if (request.url.startsWith(getConfig().geminiApiBase)) return geminiStub(request)
    return anthropicStub(request)
  }) as typeof globalThis.fetch
  return { sent, fetch }
}

async function reader({ key = 'anthropic' as 'anthropic' | 'openai' | 'gemini' | null } = {}) {
  const user = await newReader(db())
  if (key === 'anthropic') await saveKey(db(), user.id, 'anthropic', anthropicKey())
  if (key === 'openai') {
    await saveKey(db(), user.id, 'openai', openAiKey())
    await setAiModel(db(), user.id, 'gpt-6-luna')
  }
  if (key === 'gemini') {
    await saveKey(db(), user.id, 'gemini', geminiKey())
    await setAiModel(db(), user.id, 'gemini-helium')
  }
  return { user, cookie: await sessionCookie(db(), user.id) }
}

/** Saves a fixture repository for `userId` at `commit`, as adding it would, without asking GitHub. */
async function saved(userId: number, name = 'sample', commit = SAMPLE_COMMIT) {
  const ids: Record<string, number> = { sample: 1001, moving: 1002, limited: 1006, huge: 1007 }
  const row = await addRepo(db(), userId, {
    githubId: ids[name] ?? 1,
    owner: 'folio-test',
    name,
    defaultBranch: 'main',
    description: null,
    commitSha: commit,
    ref: null,
    refKind: null,
  })
  if (typeof row !== 'object' || 'exists' in row) throw new Error('could not save the repository')
  return row.id
}

const QUESTION = 'What does add do?'
const body = (over: Record<string, unknown> = {}) => ({ path: 'src/index.ts', question: QUESTION, ...over })

function ask(id: string, cookie: string | null, payload: unknown = body(), fetch = providers().fetch) {
  return handleRepoAsk(
    new Request(`${origin}/account/repos/${id}/ask`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload),
    }),
    id,
    { fetch, github: { fetch: githubStubFetch } },
  )
}

type Event = { type: string; [field: string]: unknown }
const events = async (response: Response): Promise<Event[]> =>
  (await response.text())
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Event)

const refusal = async (response: Response) => [response.status, ((await response.json()) as { error: string }).error]

/** The text of the first message sent: its documents' titles and blocks, and the tree. */
function firstMessage(sent: Record<string, unknown>) {
  const messages = sent.messages as { content: { type: string; title?: string; text?: string; source?: unknown }[] }[]
  return messages[0]?.content ?? []
}

/** The last message sent to Claude: what the reader has open, the passage and the question. */
const lastMessage = (sent: Record<string, unknown> | undefined) =>
  (sent?.messages as { content: unknown }[] | undefined)?.at(-1)?.content

/** Waits until the latest question's reservation is settled, and answers its detail. */
async function askedDetail(userId: number) {
  for (let i = 0; i < 50; i++) {
    const [row] = await raw<{ detail: Record<string, unknown> }[]>`
      select detail from audit_events where event = 'book.asked' and user_id = ${userId} order by id desc limit 1`
    if (row && 'servedBy' in row.detail) return row.detail
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('the question was never settled')
}

describe('refusals', () => {
  it('refuses a visitor who isn’t signed in', async () => {
    const { user } = await reader()
    const id = await saved(user.id)
    expect(await refusal(await ask(id, null))).toEqual([401, 'signed_out'])
  })

  it('refuses another reader’s repository, an unknown one, a gone one and an empty one as not found', async () => {
    const owner = await reader()
    const other = await reader()
    const id = await saved(owner.user.id)
    expect(await refusal(await ask(id, other.cookie))).toEqual([404, 'not_found'])
    expect(await refusal(await ask('6f1c0000-0000-4000-8000-000000000000', owner.cookie))).toEqual([404, 'not_found'])
    expect(await refusal(await ask('nope', owner.cookie))).toEqual([404, 'not_found'])
    const empty = await saved(owner.user.id, 'moving', EMPTY_COMMIT)
    expect(await refusal(await ask(empty, owner.cookie, body({ path: null })))).toEqual([404, 'not_found'])
    await markGone(db(), owner.user.id, id)
    expect(await refusal(await ask(id, owner.cookie))).toEqual([404, 'not_found'])
  })

  it('refuses a reader with no key, or whose chosen model is their own endpoint, before asking GitHub', async () => {
    const { user, cookie } = await reader({ key: null })
    const id = await saved(user.id)
    expect(await refusal(await ask(id, cookie))).toEqual([409, 'no_key'])
    await saveEndpoint(db(), user.id, { baseUrl: 'https://models.example/v1', model: 'local', contextTokens: 32_000 })
    await setAiModel(db(), user.id, 'compatible')
    expect(await refusal(await ask(id, cookie))).toEqual([409, 'no_key'])
    expect(githubStubState.requests).toEqual([])
  })

  it('refuses a path that isn’t in the tree at the pinned commit, and a malformed question', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    expect(await refusal(await ask(id, cookie, body({ path: 'src/missing.ts' })))).toEqual([400, 'invalid'])
    expect(await refusal(await ask(id, cookie, body({ path: '../etc' })))).toEqual([400, 'invalid'])
    expect(await refusal(await ask(id, cookie, body({ question: '' })))).toEqual([400, 'invalid'])
    expect(await refusal(await ask(id, cookie, '{'))).toEqual([400, 'invalid'])
  })

  it('refuses a question over the Ask quota, saying when to try again', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    await spend(db(), user.id, 'ask', ASK_LIMIT.max)
    const response = await ask(id, cookie)
    expect(response.status).toBe(429)
    const answer = (await response.json()) as { error: string; retryAt: string }
    expect(answer.error).toBe('limit')
    expect(Date.parse(answer.retryAt)).toBeGreaterThan(Date.now())
  })

  it('refuses a question over the view pacing, saying when to try again, and spends no Ask', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    await fillPace('repo-view', String(user.id), REPO_VIEW_LIMIT.max)
    const response = await ask(id, cookie)
    expect(response.status).toBe(429)
    const answer = (await response.json()) as { error: string; retryAt: string }
    expect(answer.error).toBe('limit')
    expect(Date.parse(answer.retryAt)).toBeGreaterThan(Date.now())
    const [asked] =
      await raw`select count(*)::int as n from audit_events where user_id = ${user.id} and event = 'book.asked'`
    expect(asked?.n).toBe(0)
  })

  it('refuses when the pacing runs out between the tree and the README, saying when to try again', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    await fillPace('repo-view', String(user.id), REPO_VIEW_LIMIT.max - 1)
    const response = await ask(id, cookie)
    expect(await refusal(response.clone())).toEqual([429, 'limit'])
    expect(((await response.json()) as { retryAt?: string }).retryAt).toEqual(expect.any(String))
  })

  it('refuses a repository GitHub no longer has as not found', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id, 'moving', MOVING_FIRST)
    githubStubState.movingGone = true
    expect(await refusal(await ask(id, cookie, body({ path: null })))).toEqual([404, 'not_found'])
  })

  it('answers busy when GitHub is rate limited', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id, 'limited', '7'.repeat(40))
    const response = await ask(id, cookie, body({ path: null }))
    expect(response.status).toBe(503)
    expect(((await response.json()) as { error: string }).error).toBe('busy')
  })
})

describe('an answer', () => {
  it('sends the tree, the README and the open file at the pinned commit, and cites the file', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    const response = await ask(id, cookie, body(), fetch)
    expect(response.status).toBe(200)
    const streamed = await events(response)
    expect(streamed.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(streamed).toContainEqual({
      type: 'citation',
      pageHref: `/account/repos/${id}?path=src%2Findex.ts`,
      label: 'src/index.ts, lines 1–6',
      citedText: expect.stringContaining('export function add'),
    })

    const [request] = sent
    expect(request?.system).toMatch(/^You answer a reader's questions about one public GitHub repository/)
    const parts = firstMessage(request ?? {})
    expect(parts.map((p) => p.title ?? p.type)).toEqual([
      'README.md, the repository’s README',
      'src/index.ts, the file the reader has open',
      'text',
    ])
    const tree = parts.at(-1)?.text ?? ''
    expect(tree).toContain(`folio-test/sample, at commit ${SAMPLE_COMMIT}`)
    expect(tree).toContain('\ndocs/\ndocs/guide.md\n')
    expect(JSON.stringify(parts[1]?.source)).toContain('export const answer = add(40, 2)')
    expect(githubStubState.requests.filter((r) => r.includes('/src/index.ts'))).toEqual([
      expect.stringContaining(SAMPLE_COMMIT),
    ])
    expect(lastMessage(request)).toBe(`The reader has the file src/index.ts open.\n\nTheir question:\n${QUESTION}`)

    expect(await askedDetail(user.id)).toMatchObject({ repo: id, model: 'claude-opus-5-5', provider: 'anthropic' })
  })

  it('reads at the pinned commit after the branch moves on', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id, 'moving', MOVING_FIRST)
    githubStubState.movingCommit = 1
    const { sent, fetch } = providers()
    await events(await ask(id, cookie, body({ path: null }), fetch))
    const parts = firstMessage(sent[0] ?? {})
    expect(JSON.stringify(parts[0]?.source)).toContain('The first commit.')
    expect(parts.at(-1)?.text).not.toContain('CHANGELOG.md')
  })

  it('says when the open file isn’t text, and sends the README alone', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    await events(await ask(id, cookie, body({ path: 'src/data.bin' }), fetch))
    expect(firstMessage(sent[0] ?? {}).map((p) => p.title ?? p.type)).toEqual([
      'README.md, the repository’s README',
      'text',
    ])
    expect(lastMessage(sent[0])).toMatch(/^The reader has the file src\/data.bin \(not text, so it isn’t sent\) open\./)
  })

  it('takes no view for a file it can’t send: one over 1 MB, or a picture', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    await events(await ask(id, cookie, body({ path: 'assets/huge.bin' }), fetch))
    await events(await ask(id, cookie, body({ path: 'docs/img/logo.png' }), fetch))
    expect(lastMessage(sent[0])).toMatch(
      /^The reader has the file assets\/huge.bin \(over 1 MB, so it isn’t sent\) open\./,
    )
    expect(lastMessage(sent[1])).toMatch(
      /^The reader has the file docs\/img\/logo.png \(a picture, so it isn’t sent\) open\./,
    )
    expect(githubStubState.requests.filter((r) => /huge\.bin|logo\.png/.test(r))).toEqual([])
  })

  it('opens the folders down to a file in a tree GitHub truncated, and says the tree is partial', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id, 'huge', '8'.repeat(40))
    const { sent, fetch } = providers()
    await events(await ask(id, cookie, body({ path: 'deep/a/b.md' }), fetch))
    const parts = firstMessage(sent[0] ?? {})
    expect(parts.map((p) => p.title ?? p.type)).toEqual([
      'README.md, the repository’s README',
      'deep/a/b.md, the file the reader has open',
      'text',
    ])
    expect(parts.at(-1)?.text).toContain('deep/a/b.md\n')
    expect(parts.at(-1)?.text).toContain('GitHub sent only part of this tree')
  })

  it('sends the README once when it is the open file', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    await events(await ask(id, cookie, body({ path: 'README.md', quote: 'Sample repository' }), fetch))
    expect(firstMessage(sent[0] ?? {}).map((p) => p.title ?? p.type)).toEqual([
      'README.md, the repository’s README',
      'text',
    ])
    expect(lastMessage(sent[0])).toContain('<passage>\nSample repository\n</passage>')
  })

  it('answers with GPT, with the documents as text and the repository’s instructions', async () => {
    const { user, cookie } = await reader({ key: 'openai' })
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    const streamed = await events(await ask(id, cookie, body({ path: 'docs' }), fetch))
    expect(streamed.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(streamed.some((e) => e.type === 'text')).toBe(true)
    const [request] = sent
    expect(String(request?.instructions)).toContain('name the files you draw on by their paths')
    expect((request?.input as { content: string }[] | undefined)?.[0]?.content).toMatch(
      /^<document title="README.md, the repository’s README">/,
    )
    expect(await askedDetail(user.id)).toMatchObject({ repo: id, provider: 'openai', model: 'gpt-6-luna' })
  })
})

describe('reading files when the answer needs them', () => {
  type Sent = { messages: { role: string; content: unknown }[]; tool_choice?: { type: string } }
  /** The text of each tool_result in the last message of a request to Claude. */
  const toolResults = (sent: Record<string, unknown> | undefined) => {
    const content = (sent as Sent | undefined)?.messages.at(-1)?.content
    return Array.isArray(content) ? content.map((b: { content: string }) => b.content) : []
  }
  const textOf = (streamed: Event[]) =>
    streamed
      .filter((e) => e.type === 'text')
      .map((e) => e.text)
      .join('')

  it('reads a file Claude asks for at the pinned commit, streams every round’s text, and counts the read', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    const streamed = await events(
      await ask(id, cookie, body({ path: null, question: 'What is add? read: src/index.ts' }), fetch),
    )
    expect(streamed.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(textOf(streamed)).toMatch(/^Reading src\/index\.ts\.\n\nI can see/)
    expect(sent).toHaveLength(2)
    expect((sent[0] as Sent).tool_choice).toEqual({ type: 'auto' })
    const [result] = toolResults(sent[1])
    expect(result).toMatch(/^<file path="src\/index.ts">\n\/\/ The entry point\.\nexport function add/)
    expect(githubStubState.requests.filter((r) => r.endsWith('/src/index.ts'))).toEqual([
      expect.stringContaining(SAMPLE_COMMIT),
    ])
    expect(streamed).toContainEqual(
      expect.objectContaining({
        type: 'citation',
        pageHref: `/account/repos/${id}?path=README.md`,
        label: 'README.md',
      }),
    )
    expect(await askedDetail(user.id)).toMatchObject({ repo: id, reads: 1 })
  })

  it('tells the model in words when a path isn’t a file, and answers', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    const streamed = await events(await ask(id, cookie, body({ question: 'Where? read: src/missing.ts docs' }), fetch))
    expect(streamed.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(toolResults(sent[1])).toEqual([
      'src/missing.ts isn’t a file in this repository at this commit.',
      'docs isn’t a file in this repository at this commit.',
    ])
    expect(await askedDetail(user.id)).toMatchObject({ reads: 2 })
  })

  it('reads at most 8 files, then answers the rest in words and lets Claude call no more tools', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    const question =
      'Everything. read: README.md docs/guide.md src/index.ts examples/hello.js notes.txt | src/data.bin models/weights.bin latest assets/huge.bin docs/img/logo.png'
    const streamed = await events(await ask(id, cookie, body({ path: null, question }), fetch))
    expect(streamed.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(sent.map((s) => (s as Sent).tool_choice?.type)).toEqual(['auto', 'auto', 'none'])
    expect(toolResults(sent[2])).toEqual([
      'src/data.bin can’t be read: it is not text.',
      'models/weights.bin can’t be read: it is not text.',
      'latest can’t be read: it is a symbolic link.',
      'No more files can be read for this question: the limit is 8. Answer with what you have.',
      'No more files can be read for this question: the limit is 8. Answer with what you have.',
    ])
    expect(await askedDetail(user.id)).toMatchObject({ reads: 8 })
  })

  it('makes at most 9 model calls, the last with no tools to call', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    const question = `Keep looking. read: ${Array.from({ length: 12 }, (_, i) => `nowhere${i}.ts`).join(' | ')}`
    const streamed = await events(await ask(id, cookie, body({ path: null, question }), fetch))
    expect(streamed.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(sent).toHaveLength(9)
    expect((sent[8] as Sent).tool_choice).toEqual({ type: 'none' })
  })

  it('tells the model when the view pacing refuses a read', async () => {
    const { user, cookie } = await reader()
    const id = await saved(user.id)
    await fillPace('repo-view', String(user.id), REPO_VIEW_LIMIT.max - 2)
    const { sent, fetch } = providers()
    await events(await ask(id, cookie, body({ path: null, question: 'Read it. read: src/index.ts' }), fetch))
    expect(toolResults(sent[1])).toEqual([
      'No more files can be read for now: the reader has opened as many repository files as Folio allows this hour. Answer with what you have.',
    ])
  })

  it('meters each GPT round once, when a later round is refused before it streams', async () => {
    const { user, cookie } = await reader({ key: 'openai' })
    const id = await saved(user.id)
    const { fetch } = providers()
    const question = 'Read it, then fail. read: src/index.ts'
    const streamed = await events(await ask(id, cookie, body({ path: null, question }), fetch))
    expect(streamed.at(-1)).toEqual({ type: 'error', code: 'busy' })
    expect(await askedDetail(user.id)).toMatchObject({
      inputTokens: 200,
      cacheReadTokens: 1_000,
      outputTokens: 20,
      error: 'busy',
    })
  })

  it('reads a file GPT asks for, sending back its encrypted reasoning and calls', async () => {
    const { user, cookie } = await reader({ key: 'openai' })
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    const streamed = await events(
      await ask(id, cookie, body({ path: null, question: 'What is add? read: src/index.ts' }), fetch),
    )
    expect(streamed.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(textOf(streamed)).toMatch(/^Reading src\/index\.ts\.\n\nGPT can see/)
    expect(sent).toHaveLength(2)
    const second = sent[1] as { store: boolean; tool_choice: string; input: { type?: string; output?: string }[] }
    expect(second.store).toBe(false)
    expect(second.input.map((i) => i.type ?? 'message')).toEqual([
      'message',
      'message',
      'reasoning',
      'message',
      'function_call',
      'function_call_output',
    ])
    expect(second.input.at(-1)?.output).toMatch(/^<file path="src\/index.ts">/)
    expect(await askedDetail(user.id)).toMatchObject({ provider: 'openai', reads: 1 })
  })

  it('reads a file Gemini asks for, sending back its thought signature, calls and function results', async () => {
    const { user, cookie } = await reader({ key: 'gemini' })
    const id = await saved(user.id)
    const { sent, fetch } = providers()
    const streamed = await events(
      await ask(id, cookie, body({ path: null, question: 'What is add? read: src/index.ts' }), fetch),
    )
    expect(streamed.at(-1)).toEqual({ type: 'done', stop: 'end_turn' })
    expect(textOf(streamed)).toMatch(/^Reading src\/index\.ts\.\n\nGemini can see/)
    expect(sent).toHaveLength(2)
    const second = sent[1] as { store: boolean; input: { type?: string; result?: string; signature?: string }[] }
    expect(second.store).toBe(false)
    expect(second.input.map((step) => step.type)).toEqual([
      'user_input',
      'user_input',
      'thought',
      'model_output',
      'function_call',
      'function_result',
    ])
    expect(second.input[2]?.signature).toBe('sig_stub_1')
    expect(second.input.at(-1)?.result).toMatch(/^<file path="src\/index.ts">/)
    expect(await askedDetail(user.id)).toMatchObject({ provider: 'gemini', reads: 1 })
  })
})
